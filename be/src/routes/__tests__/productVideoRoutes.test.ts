import express from 'express';
import request from 'supertest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { path as ffmpeg } from '@seankit/ffmpeg';
import { path as ffprobe } from '@seankit/ffprobe';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import type { VideoFiles } from '../../services/storefrontVideoStorage.js';
import { verifyProductVideo } from '../../services/productVideoAccess.js';
import { videoStorage } from '../../services/storefrontVideoStorage.js';
import { requireProductAccess, getAllowedProductTypeIds } from '../../services/productScopeService.js';
import { hasModuleActionPermission } from '../../middleware/authorizationMiddleware.js';
import { productVideoUploads, VIDEO_CHUNK_BYTES } from '../../services/storefrontVideoUploads.js';
import productRoutes from '../productRoutes.js';

jest.mock('../../controllers/productController.js', () => new Proxy({}, { get: () => jest.fn() }));
jest.mock('../../services/storefrontVideoStorage.js', () => ({ videoStorage: jest.fn() }));
jest.mock('../../services/productScopeService.js', () => ({
  requireProductAccess: jest.fn(), getAllowedProductTypeIds: jest.fn(),
}));
jest.mock('../../middleware/authorizationMiddleware.js', () => ({ hasModuleActionPermission: jest.fn() }));
jest.mock('../../middleware/authMiddleware.js', () => ({
  __esModule: true, default: (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
    if (req.get('deny')) { res.sendStatus(401); return; }
    req.authContext = { id: Number(req.get('actor') || 9), userTypeId: 1, roleSlug: req.get('role') || 'owner' };
    next();
  },
}));

const app = express();
app.use(express.json());
app.use('/products', productRoutes);
const path = '/products/28/videos';
const assetId = 'c66122cd-9a14-44b6-9ff3-5fc8682e712f';
const asset = { assetId, url: 'https://media.krawlthroughkrakow.com/videos/' + assetId + '/original.mp4' };
const settings = { assetId, visible: true, booking: { enabled: true, label: '' }, gallery: { enabled: false, label: '' } };
const storage = { close: jest.fn(), list: jest.fn(), duration: jest.fn(), publish: jest.fn() };
const actor = { userId: 9, productId: 28 };

beforeEach(() => {
  jest.clearAllMocks();
  (getAllowedProductTypeIds as jest.Mock).mockResolvedValue(null);
  (hasModuleActionPermission as jest.Mock).mockResolvedValue(true);
  (videoStorage as jest.Mock).mockReturnValue(storage);
  storage.list.mockResolvedValue([asset]);
  storage.duration.mockResolvedValue(840);
});

test('requires authentication, product administration, module permission and company-wide scope', async () => {
  await request(app).get(path).set('deny', 'yes').expect(401);
  await request(app).post(path).set('role', 'manager').send({ sizeBytes: 120 }).expect(403);
  (hasModuleActionPermission as jest.Mock).mockResolvedValueOnce(false);
  await request(app).get(path).expect(403);
  (getAllowedProductTypeIds as jest.Mock).mockResolvedValueOnce([1]);
  await request(app).get(path).expect(403);
  expect(storage.list).not.toHaveBeenCalled();
  const response = await request(app).get(path).expect(200);
  expect(requireProductAccess).toHaveBeenCalledWith(expect.anything(), 28);
  expect(response.body.assets).toEqual([asset]);
  expect(response.body.defaultVideo.assetId).toBe('ktk-highlights-v1');
  expect(response.headers['cache-control']).toContain('no-store');
});

test('normal product save forbids video changes by other editors and ignores client readiness fields', async () => {
  const modified = { storefrontConfig: { content: { highlightVideo: settings }, highlightVideoReadyId: 'spoof' } };
  const editor = {} as AuthenticatedRequest;
  await expect(verifyProductVideo(editor, modified)).rejects.toMatchObject({ status: 403 });
  const owner = { authContext: { id: 9, userTypeId: 1, roleSlug: 'admin' } } as AuthenticatedRequest;
  await verifyProductVideo(owner, modified);
  expect(storage.duration).toHaveBeenCalledWith(assetId);
  expect(modified.storefrontConfig).toMatchObject({ highlightVideoReadyId: assetId, highlightVideoDurationMs: 840 });
  const input = { storefrontConfig: { content: { highlightVideo: settings }, highlightVideoReadyId: 'other' } };
  await verifyProductVideo(editor, input, modified.storefrontConfig);
  expect(input.storefrontConfig).toEqual(modified.storefrontConfig);
  await expect(verifyProductVideo(editor, { storefrontConfig: {} }, modified.storefrontConfig))
    .rejects.toMatchObject({ status: 403 });
  await expect(verifyProductVideo(owner, { storefrontConfig: { content: { highlightVideo: { ...settings, url: 'other' } } } }))
    .rejects.toMatchObject({ status: 400 });
  expect(storage.duration).toHaveBeenCalledTimes(1);
});

test('bounds upload size, concurrent jobs and exact chunk lengths, actor, product and order', async () => {
  await request(app).post(path).send({ sizeBytes: 256 * 1024 * 1024 + 1 }).expect(400);
  const start = await request(app).post(path).send({ sizeBytes: VIDEO_CHUNK_BYTES + 15 }).expect(200);
  const session = path + '/' + start.body.uploadId;
  expect(start.body.chunkSize).toBe(VIDEO_CHUNK_BYTES);
  await request(app).post(path).send({ sizeBytes: 120 }).expect(409);
  await request(app).get(session).set('actor', '10').expect(404);
  await request(app).get(session.replace('28/', '32/')).expect(404);
  await request(app).put(session + '/1').type('application/octet-stream').send(Buffer.alloc(15)).expect(409);
  await request(app).put(session + '/0').type('application/octet-stream').send(Buffer.alloc(15)).expect(400);
  await request(app).put(session + '/0').type('application/octet-stream').send(Buffer.alloc(VIDEO_CHUNK_BYTES)).expect(200);
  await request(app).delete(session).expect(204);
  await request(app).get(session).expect(404);
  expect(storage.publish).not.toHaveBeenCalled();
});

async function terminal(uploadId: string) {
  for (let n = 0; n < 300; n++) {
    const result = productVideoUploads.status(actor, uploadId);
    if (result.status !== 'processing') return result;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Video job did not finish');
}

test('invalid bytes cannot become library media', async () => {
  const { uploadId } = await productVideoUploads.start(actor, 100);
  await productVideoUploads.write(actor, uploadId, '0', Buffer.alloc(100));
  expect((await terminal(uploadId)).status).toBe('failed');
  expect(storage.publish).not.toHaveBeenCalled();
});

test('real encoder preserves original and produces both fast-start portrait variants before publication', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'product-video-test-'));
  const input = join(directory, 'input.mp4');
  let source: Buffer;
  try {
    execFileSync(ffmpeg!, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=1080x1920:r=10:d=0.4',
      '-threads', '1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-f', 'mp4', input,
    ], { windowsHide: true });
    source = await readFile(input);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  const variants: string[] = [];
  let originalEqual = false;
  storage.publish.mockImplementationOnce(async (files: VideoFiles) => {
    originalEqual = source.equals(await readFile(files.original));
    for (const q of ['540', '720'] as const) {
      const file = await readFile(files[q]);
      variants.push(execFileSync(ffprobe!, [
        '-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', '-select_streams', 'v:0', files[q],
      ], { windowsHide: true }).toString().trim());
      if (file.indexOf('moov') > file.indexOf('mdat')) throw new Error('Missing fast start');
    }
    return asset;
  });
  const { uploadId } = (await request(app).post(path).send({ sizeBytes: source.length }).expect(200)).body;
  const session = path + '/' + uploadId;
  await request(app).put(session + '/0').type('application/octet-stream').send(source).expect(200, { status: 'processing' });
  expect(await terminal(uploadId)).toEqual({ status: 'ready', asset });
  await request(app).get(session).expect(200, { status: 'ready', asset });
  expect(originalEqual).toBe(true);
  expect(variants).toEqual(['540,960', '720,1280']);
}, 30000);

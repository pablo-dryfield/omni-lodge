import { DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { VideoStorage, videoStorage } from '../storefrontVideoStorage.js';
import { SEED_VIDEO } from '../storefrontVideo.js';

jest.mock('../storefrontMediaService.js', () => ({ getMediaConfig: jest.fn() }));

const send = jest.fn();
const storage = new VideoStorage({ bucket: 'mock', publicBaseUrl: 'https://media.krawlthroughkrakow.com',
  client: { send, destroy: jest.fn() } as never });
beforeEach(() => { send.mockReset(); });

test('local runtime refuses real storage', () => {
  expect(() => videoStorage()).toThrow('disabled locally');
});

test('lists complete MP4 sets only, including across page boundaries', async () => {
  const part = (suffix: string) => ({ Key: 'videos/' + SEED_VIDEO + '/' + suffix + '.mp4', Size: 9 });
  send.mockResolvedValueOnce({ Contents: [part('720'), part('540')], NextContinuationToken: 'next' })
    .mockResolvedValueOnce({ Contents: [part('original'), { Key: 'videos/other/720.mp4', Size: 1 }] });
  await expect(storage.list()).resolves.toEqual([{
    assetId: SEED_VIDEO, url: 'https://media.krawlthroughkrakow.com/videos/ktk-highlights-v1/original.mp4',
  }]);
  expect(send.mock.calls[0][0]).toBeInstanceOf(ListObjectsV2Command);
  expect(send.mock.calls[1][0].input.ContinuationToken).toBe('next');
});

test('rejects spoofed IDs and incomplete metadata, accepts verified launch without embedded duration', async () => {
  await expect(storage.duration('../other')).rejects.toMatchObject({ status: 400 });
  expect(send).not.toHaveBeenCalled();
  send.mockResolvedValue({ ContentType: 'video/mp4', ContentLength: 18 });
  await expect(storage.duration(SEED_VIDEO)).resolves.toBe(57408);
  expect(send).toHaveBeenCalledTimes(3);
  await expect(storage.duration('e4a73454-d132-41a8-93aa-76f7e478fa28')).rejects.toMatchObject({ status: 400 });
  send.mockResolvedValue({ ContentType: 'image/webp', ContentLength: 18 });
  await expect(storage.duration(SEED_VIDEO)).rejects.toMatchObject({ status: 400 });
});

test.each([false, true])('streams new keys with no overwrite, rolls back only own confirmed objects on failure = %s', async fail => {
  const dir = await mkdtemp(join(tmpdir(), 'product-storage-test-'));
  const original = join(dir, 'sample');
  const keys: string[] = [];
  const deleted: string[] = [];
  try {
    await writeFile(original, 'sample');
    send.mockImplementation(async command => {
      if (command instanceof PutObjectCommand) {
        expect(command.input).toMatchObject({
          ContentType: 'video/mp4', ContentLength: 6, IfNoneMatch: '*', Metadata: { durationms: '2400' },
          CacheControl: 'public, max-age=31536000, immutable',
        });
        let value = '';
        for await (const chunk of command.input.Body as Readable) value += chunk;
        expect(value).toBe('sample');
        if (fail && keys.length === 2) throw new Error('test failure');
        keys.push(command.input.Key!);
      } else if (command instanceof HeadObjectCommand) {
        return { ContentType: 'video/mp4', ContentLength: 6, Metadata: { durationms: '2400' } };
      } else if (command instanceof DeleteObjectCommand) {
        deleted.push(command.input.Key!);
      } else throw new Error('Unexpected request');
    });
    const request = storage.publish({ original, '720': original, '540': original, durationMs: 2400 });
    if (fail) {
      await expect(request).rejects.toThrow('test failure');
      expect(keys).toHaveLength(2);
      expect(deleted).toEqual(keys);
    } else {
      const result = await request;
      expect(keys).toEqual(['540', '720', 'original'].map(q => 'videos/' + result.assetId + '/' + q + '.mp4'));
      expect(deleted).toEqual([]);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

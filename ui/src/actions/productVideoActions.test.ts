import axiosInstance from '../utils/axiosInstance';
import { getProductVideos, uploadProductVideo } from './productVideoActions';

jest.mock('../utils/axiosInstance', () => ({
  post: jest.fn(), put: jest.fn(), get: jest.fn(), delete: jest.fn(),
}));

const api = axiosInstance as jest.Mocked<typeof axiosInstance>;
const bytes = Uint8Array.from([0, 0, 0, 12, 102, 116, 121, 112, 5, 6, 8, 9, 10]);
const file = {
  name: 'highlights.mp4', size: bytes.length,
  slice: (start: number, end: number) => ({ arrayBuffer: async () => bytes.slice(start, end).buffer }),
} as File;
const url = '/products/28/videos';
const asset = { assetId: 'approved', url: 'https://media.example.com/movie.mp4' };

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers();
  api.post.mockResolvedValue({ data: { uploadId: 'session', chunkSize: 5 } });
  api.put.mockResolvedValueOnce({ data: { status: 'uploading' } })
    .mockResolvedValueOnce({ data: { status: 'uploading' } })
    .mockResolvedValueOnce({ data: { status: 'processing' } });
  api.delete.mockResolvedValue({});
});
afterEach(() => { jest.useRealTimers(); });

it('fetches the library through the current authenticated product endpoint', async () => {
  const { signal } = new AbortController();
  api.get.mockResolvedValue({ data: { assets: [asset] } });
  expect(await getProductVideos(28, signal)).toEqual({ assets: [asset] });
  expect(api.get).toHaveBeenCalledWith(url, expect.objectContaining({ signal }));
});

it.each([{ name: 'clip.mov' }, { size: 0 }, { size: 256 * 1024 * 1024 + 1 },
  { slice: () => ({ arrayBuffer: async () => new Uint8Array(12).buffer }) }])(
  'rejects invalid MP4s before upload %p', async override => {
    await expect(uploadProductVideo(28, { ...file, ...override } as File, new AbortController().signal, jest.fn()))
      .rejects.toThrow('MP4');
    expect(api.post).not.toHaveBeenCalled();
  },
);

const startUpload = async () => {
  const controller = new AbortController();
  let processing!: () => void;
  const started = new Promise<void>(resolve => { processing = resolve; });
  const progress = jest.fn(({ stage }) => { if (stage === 'processing') processing(); });
  const result = uploadProductVideo(28, file, controller.signal, progress);
  await started;
  return { controller, result, progress };
};

it('sends each original byte once in order and returns only a ready asset', async () => {
  api.get.mockResolvedValueOnce({ data: { status: 'processing' } })
    .mockResolvedValueOnce({ data: { status: 'ready', asset } });
  const { result, controller: { signal }, progress } = await startUpload();
  expect(api.post).toHaveBeenCalledWith(url, { sizeBytes: bytes.length }, expect.anything());
  expect(api.put).toHaveBeenCalledTimes(3);
  api.put.mock.calls.forEach(([path, body, config], index) => {
    expect(path).toBe(`${url}/session/${index}`);
    expect(new Uint8Array(body as ArrayBuffer)).toEqual(bytes.slice(index * 5, index * 5 + 5));
    expect(config?.headers).toEqual({ 'Content-Type': 'application/octet-stream' });
    expect(config?.signal).toBe(signal);
  });
  expect(progress).toHaveBeenLastCalledWith({ stage: 'processing', percent: 100 });
  expect(api.get).not.toHaveBeenCalled();
  jest.advanceTimersByTime(4000);
  // Let the first status response schedule its next timer before advancing the mock clock.
  await new Promise<void>(resolve => jest.requireActual('timers').setImmediate(resolve));
  expect(api.get).toHaveBeenCalledWith(`${url}/session`, expect.objectContaining({ signal }));
  jest.advanceTimersByTime(4000);
  await expect(result).resolves.toEqual(asset);
  expect(api.delete).not.toHaveBeenCalled();
});

it('releases the reservation if cancelled before the first chunk', async () => {
  const controller = new AbortController();
  api.post.mockImplementationOnce(async () => {
    controller.abort();
    return { data: { uploadId: 'session', chunkSize: 5 } };
  });
  await expect(uploadProductVideo(28, file, controller.signal, jest.fn())).rejects.toThrow('Upload cancelled');
  expect(api.put).not.toHaveBeenCalled();
  expect(api.delete).toHaveBeenCalledWith(`${url}/session`, expect.anything());
});

it('abandons only an incomplete upload if a chunk fails, without resending it', async () => {
  api.put.mockReset().mockRejectedValue(new Error('Transfer interrupted'));
  await expect(uploadProductVideo(28, file, new AbortController().signal, jest.fn())).rejects.toThrow('Transfer interrupted');
  expect(api.put).toHaveBeenCalledTimes(1);
  expect(api.delete).toHaveBeenCalledWith(`${url}/session`, expect.anything());
});

it('stops polling without deleting an asset being processed', async () => {
  const { result, controller } = await startUpload();
  controller.abort();
  await expect(result).rejects.toThrow('Stopped waiting');
  expect(api.get).not.toHaveBeenCalled();
  expect(api.delete).not.toHaveBeenCalled();
});

it('reports processing failure and never assigns a bad asset', async () => {
  api.get.mockResolvedValue({ data: { status: 'failed', message: 'Video is too long' } });
  const { result } = await startUpload();
  jest.advanceTimersByTime(4000);
  await expect(result).rejects.toThrow('Video is too long');
  expect(api.delete).not.toHaveBeenCalled();
});

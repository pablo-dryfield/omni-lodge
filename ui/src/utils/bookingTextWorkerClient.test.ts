/** @jest-environment node */
import { bookingTextWorkerClient } from './bookingTextWorkerClient';
import type { BookingTextResponse } from './bookingTextProtocol';

const mockWorker = () => ({ onmessage: null, onerror: null, onmessageerror: null,
  postMessage: jest.fn(), terminate: jest.fn() } as unknown as Worker);
const message = (worker: Worker, data: BookingTextResponse) => worker.onmessage?.({ data } as MessageEvent);
const frame = () => ({ width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) });
beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); });

it('initializes with a local model path and transfers exactly one owned frame at a time', async () => {
  const worker = mockWorker(), reader = bookingTextWorkerClient(worker, 'https://local.test/booking-ocr/version');
  expect(worker.postMessage).toHaveBeenCalledWith({ type: 'init', assetRoot: 'https://local.test/booking-ocr/version' });
  message(worker, { type: 'ready' }); await reader.ready;
  const image = frame(), result = reader.recognize(image); await Promise.resolve();
  expect(worker.postMessage).toHaveBeenLastCalledWith({ type: 'frame', id: 1, width: 1, height: 1, buffer: image.data.buffer }, [image.data.buffer]);
  await expect(reader.recognize(frame())).rejects.toThrow('busy');
  message(worker, { type: 'result', id: 99, codes: ['GYGWRONG1234'] });
  message(worker, { type: 'result', id: 1, codes: ['GYGA1234BCDE'] });
  await expect(result).resolves.toEqual(['GYGA1234BCDE']);
  reader.close(); reader.close(); expect(worker.terminate).toHaveBeenCalledTimes(1);
});

it('times out model initialization and terminates the worker', async () => {
  const worker = mockWorker(), reader = bookingTextWorkerClient(worker, '/booking-ocr/version');
  const result = reader.ready.catch(error => error.message);
  jest.advanceTimersByTime(20000); expect(await result).toContain('too long');
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(worker.onmessage).toBeNull(); reader.close();
});

it('rejects pending work on recognition timeout without leaking a worker or late results', async () => {
  const worker = mockWorker(), reader = bookingTextWorkerClient(worker, '/booking-ocr/version');
  message(worker, { type: 'ready' }); await reader.ready;
  const result = reader.recognize(frame()).catch(error => error.message); await Promise.resolve();
  jest.advanceTimersByTime(10000); expect(await result).toContain('timed out');
  expect(worker.terminate).toHaveBeenCalledTimes(1); expect(worker.onmessage).toBeNull();
});

it('rejects pending work after closing or model errors', async () => {
  const worker = mockWorker(), reader = bookingTextWorkerClient(worker, '/booking-ocr/version');
  message(worker, { type: 'ready' }); await reader.ready;
  const result = reader.recognize(frame()).catch(error => error.message); await Promise.resolve();
  reader.close(); expect(await result).toContain('closed');
  const broken = mockWorker(), brokenReader = bookingTextWorkerClient(broken, '/booking-ocr/version');
  const failure = brokenReader.ready.catch(error => error.message);
  message(broken, { type: 'error' }); expect(await failure).toContain('unavailable');
  expect(broken.terminate).toHaveBeenCalledTimes(1);
});

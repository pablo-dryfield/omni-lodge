import type { BookingTextFrame, BookingTextReader, BookingTextResponse } from './bookingTextProtocol';

export function bookingTextWorkerClient(worker: Worker, assetRoot: string): BookingTextReader {
  let closed = false, nextId = 0;
  let resolveReady!: () => void, rejectReady!: (error: Error) => void;
  let pending: { id: number; resolve: (codes: string[]) => void; reject: (error: Error) => void } | null = null;
  const ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  let timeout: ReturnType<typeof setTimeout>;
  const close = (error: Error) => {
    if (closed) return;
    closed = true; clearTimeout(timeout);
    worker.onmessage = worker.onerror = worker.onmessageerror = null;
    worker.terminate(); rejectReady(error); pending?.reject(error); pending = null;
  };
  timeout = setTimeout(() => close(new Error('The text reader took too long to load. Enter the GYG reference manually.')), 20000);
  worker.onerror = worker.onmessageerror = () => close(new Error('The text reader is unavailable. Enter the GYG reference manually.'));
  worker.onmessage = (event: MessageEvent<BookingTextResponse>) => {
    if (closed) return;
    const message = event.data;
    if (message.type === 'ready') { clearTimeout(timeout); resolveReady(); }
    else if (message.type === 'error') close(new Error('The text reader is unavailable. Enter the GYG reference manually.'));
    else if (pending?.id === message.id) { clearTimeout(timeout); pending.resolve(message.codes); pending = null; }
  };
  try { worker.postMessage({ type: 'init', assetRoot }); }
  catch { close(new Error('Text reader could not start')); }
  return {
    ready,
    async recognize(frame: BookingTextFrame) {
      await ready;
      if (closed || pending) throw new Error('Text reader is unavailable or busy');
      return new Promise<string[]>((resolve, reject) => {
        const id = ++nextId; pending = { id, resolve, reject };
        timeout = setTimeout(() => close(new Error('Text recognition timed out')), 10000);
        const buffer = frame.data.buffer as ArrayBuffer;
        try { worker.postMessage({ type: 'frame', id, width: frame.width, height: frame.height, buffer }, [buffer]); }
        catch { close(new Error('Camera text could not be processed')); }
      });
    },
    close: () => close(new Error('Text reader closed')),
  };
}

/// <reference lib="webworker" />
import { simd, relaxedSimd } from 'wasm-feature-detect';
import { createBookingTextEngine, type BookingTesseractModule } from '../utils/bookingTextEngine';
import type { BookingTextRequest, BookingTextResponse } from '../utils/bookingTextProtocol';

declare const self: DedicatedWorkerGlobalScope & {
  TesseractCore?: (options: { locateFile: (file: string) => string }) => Promise<BookingTesseractModule>;
};
let engine: ReturnType<typeof createBookingTextEngine> | null = null;
let started = false;
const reply = (message: BookingTextResponse) => self.postMessage(message);
self.onmessage = async (event: MessageEvent<BookingTextRequest>) => {
  try {
    const message = event.data;
    if (message.type === 'init') {
      if (started) throw new Error('Already initialized');
      started = true;
      const root = new URL(message.assetRoot, self.location.href);
      if (root.origin !== self.location.origin || !root.pathname.startsWith('/booking-ocr/')) throw new Error('Invalid local model path');
      const variant = await relaxedSimd() ? 'relaxedsimd-lstm' : await simd() ? 'simd-lstm' : 'lstm';
      self.importScripts(`${root.href}/tesseract-core-${variant}.js`);
      if (!self.TesseractCore) throw new Error('Text engine unavailable');
      const [core, response] = await Promise.all([
        self.TesseractCore({ locateFile: file => `${root.href}/${file}` }),
        fetch(`${root.href}/eng.traineddata`, { credentials: 'same-origin' }),
      ]);
      if (!response.ok) throw new Error('Text model unavailable');
      engine = createBookingTextEngine(core, new Uint8Array(await response.arrayBuffer()));
      reply({ type: 'ready' });
    } else {
      if (!engine) throw new Error('Text reader is not initialized');
      const codes = engine.recognize({ width: message.width, height: message.height, data: new Uint8ClampedArray(message.buffer) });
      reply({ type: 'result', id: message.id, codes });
    }
  } catch { reply({ type: 'error' }); }
};
export {};

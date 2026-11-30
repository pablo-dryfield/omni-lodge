import { bookingTextWorkerClient } from './bookingTextWorkerClient';
declare const __BOOKING_OCR_ASSET_ROOT__: string;

export const createBookingTextReader = () => bookingTextWorkerClient(
  new Worker(new URL('../workers/bookingText.worker.ts', import.meta.url), { name: 'booking-text-reader' }),
  new URL(__BOOKING_OCR_ASSET_ROOT__, window.location.origin).href,
);

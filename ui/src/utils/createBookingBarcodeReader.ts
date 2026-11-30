import { bookingBarcodeWorkerClient } from './bookingBarcodeWorkerClient';
import { bookingTicketReader, type BookingTicketReaderOptions } from './bookingTicketReader';

export const createBookingBarcodeReader = (options: BookingTicketReaderOptions) => bookingTicketReader(
  bookingBarcodeWorkerClient(new Worker(new URL('../workers/bookingBarcode.worker.ts', import.meta.url), { name: 'booking-barcode-reader' })),
  () => import('./createBookingTextReader').then(module => module.createBookingTextReader()),
  options,
);

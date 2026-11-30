import type { BookingBarcodeReader } from './bookingBarcodeProtocol';
import { parseBookingTicketCode } from './bookingTicketLookup';
import type { BookingTextFrame, BookingTextReader } from './bookingTextProtocol';

export type BookingTicketReaderOptions = {
  onPendingTicket: (code: string) => void;
  onTextStatus: (message: string | null) => void;
  isKnownGygReference: (reference: string) => boolean;
  isPaused: () => boolean;
  now?: () => number;
};

/** QR/barcode decoding stays live while a separate, lazy worker reads text. */
export function bookingTicketReader(
  barcode: BookingBarcodeReader,
  createTextReader: () => Promise<BookingTextReader>,
  options: BookingTicketReaderOptions,
): BookingBarcodeReader {
  const now = options.now ?? (() => performance.now());
  let closed = false, generation = 0, inFlight = false, paused = false;
  let active: { token: string; since: number; lastSeen: number; resolved: boolean; manual: boolean } | null = null;
  let textReader: BookingTextReader | null = null;
  let loading: Promise<BookingTextReader> | null = null;
  let lastRun = -Infinity, queued: string[] = [];
  let evidence: { code: string; count: number } | null = null;
  let status: string | null = null;
  const setStatus = (value: string | null) => {
    if (!closed && value !== status) { status = value; options.onTextStatus(value); }
  };
  const reset = () => { generation++; active = null; evidence = null; queued = []; setStatus(null); };
  const drain = () => { const codes = queued; queued = []; return codes; };
  const getTextReader = () => {
    if (!loading) loading = createTextReader().then(reader => {
      // A close during the lazy import/model load must not orphan a worker or
      // leave an unhandled initialization rejection.
      void reader.ready.catch(() => undefined);
      if (closed) { reader.close(); throw new Error('Scanner closed'); }
      textReader = reader; return reader;
    });
    return loading;
  };
  const recognize = (frame: BookingTextFrame, expectedGeneration: number) => {
    inFlight = true; lastRun = now();
    void getTextReader().then(reader => reader.recognize(frame)).then(codes => {
      if (closed || expectedGeneration !== generation || !active || options.isPaused()) return;
      // Never repair guessed characters to the nearest booking. Require one
      // exact known reference, repeated across two separately captured frames.
      if (codes.length !== 1 || !options.isKnownGygReference(codes[0])) { evidence = null; return; }
      evidence = evidence?.code === codes[0] ? { code: codes[0], count: evidence.count + 1 } : { code: codes[0], count: 1 };
      if (evidence.count >= 2) { queued = [evidence.code]; active.resolved = true; setStatus(null); }
    }).catch(() => {
      textReader?.close(); textReader = null; loading = null;
      if (closed || expectedGeneration !== generation || !active || options.isPaused()) return;
      queued = [active.token]; active.resolved = true; active.manual = true;
      setStatus('Text recognition is unavailable. Enter the printed GYG reference.');
    }).finally(() => { inFlight = false; });
  };
  return {
    ready: barcode.ready,
    async decode(image) {
      if (closed) return [];
      const time = now();
      // The barcode client transfers its buffer. Copy only an OCR-due frame,
      // before that transfer, and never queue overlapping text jobs.
      const capture = active && !active.resolved && !inFlight && time - lastRun >= 1000 && !options.isPaused()
        ? { frame: { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) }, generation, token: active.token }
        : null;
      const codes = await barcode.decode(image);
      if (closed) return [];
      if (options.isPaused()) {
        if (!paused) {
          if (active?.manual) reset();
          else { generation++; evidence = null; if (active && queued.length) active.resolved = false; queued = []; }
        }
        paused = true; return [];
      }
      paused = false;
      const tickets = codes.map(code => parseBookingTicketCode(code)).filter(Boolean);
      const normal = tickets.find(ticket => ticket?.kind !== 'getyourguide_ticket');
      if (normal) { reset(); return [normal.code]; }
      if (codes.length && !tickets.length) { reset(); return codes; }
      if (queued.length) { if (active) active.lastSeen = time; return drain(); }
      if (active?.resolved && time - active.lastSeen >= 2000) reset();
      const ticket = tickets.find(value => value?.kind === 'getyourguide_ticket');
      if (ticket) {
        if (active?.token !== ticket.code) {
          reset(); active = { token: ticket.code, since: time, lastSeen: time, resolved: false, manual: false };
          options.onPendingTicket(ticket.code);
          setStatus('Reading GYG reference. Hold the printed code closer and keep it level.');
        } else active.lastSeen = time;
      }
      // Continue reading the printed reference after the QR moves out of frame.
      if (active && time - active.since > 15000 && !active.resolved) {
        generation++; queued = [active.token]; active.resolved = true; active.manual = true;
        setStatus('Enter the printed GYG reference, or try holding it closer.');
      }
      if (active?.resolved) return drain();
      if (capture && active?.token === capture.token && capture.generation === generation) recognize(capture.frame, capture.generation);
      return drain();
    },
    close() {
      if (closed) return;
      closed = true; generation++; queued = []; evidence = null; active = null;
      barcode.close(); textReader?.close();
    },
  };
}

/** @jest-environment node */
import { bookingTicketReader } from './bookingTicketReader';
import type { BookingTextReader } from './bookingTextProtocol';

const token = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456-ABCDE';
const reference = 'GYGA1234BCDE';
const frame = () => ({ width: 1, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255]) } as ImageData);
const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

function setup() {
  let time = 0, paused = false;
  const barcode = { ready: Promise.resolve(), decode: jest.fn().mockResolvedValue([token]), close: jest.fn() };
  const text = { ready: Promise.resolve(), recognize: jest.fn().mockResolvedValue([reference]), close: jest.fn() };
  const create = jest.fn().mockResolvedValue(text);
  const onPendingTicket = jest.fn(), onTextStatus = jest.fn();
  const known = jest.fn((value: string) => value === reference);
  const reader = bookingTicketReader(barcode, create, { now: () => time, isPaused: () => paused,
    isKnownGygReference: known, onPendingTicket, onTextStatus });
  return { barcode, text, create, reader, known, onPendingTicket, onTextStatus,
    async scan(code: string | null = token, advance = 1100) {
      time += advance; barcode.decode.mockResolvedValue(code ? [code] : []);
      const result = await reader.decode(frame()); await settle(); return result;
    },
    pause: (value: boolean) => { paused = value; },
  };
}

it('never loads text recognition for ordinary barcodes or booking-reference QR codes', async () => {
  const s = setup();
  expect(await s.scan('42')).toEqual(['42']);
  expect(await s.scan(reference)).toEqual([reference]);
  expect(s.create).not.toHaveBeenCalled();
  s.reader.close(); s.reader.close(); expect(s.barcode.close).toHaveBeenCalledTimes(1);
});

it('requires the same complete known reference in two separate frames while keeping barcode decoding live', async () => {
  const s = setup();
  expect(await s.scan()).toEqual([]); expect(s.onPendingTicket).toHaveBeenCalledWith(token);
  expect(await s.scan()).toEqual([]); expect(s.text.recognize).toHaveBeenCalledTimes(1);
  expect(await s.scan()).toEqual([]); expect(s.text.recognize).toHaveBeenCalledTimes(2);
  expect(await s.scan()).toEqual([reference]);
  expect(await s.scan()).toEqual([]);
  expect(s.onPendingTicket).toHaveBeenCalledTimes(1);
  expect(s.barcode.decode).toHaveBeenCalledTimes(5);
  s.reader.close(); expect(s.text.close).toHaveBeenCalledTimes(1);
});

it('preserves the OCR copy before the barcode worker transfers or changes the original frame', async () => {
  const s = setup(); await s.scan();
  s.barcode.decode.mockImplementation(async (image: ImageData) => { image.data.fill(0); return [token]; });
  const original = frame(); await s.reader.decode(original); await settle();
  // Throttle elapsed time first; the next separately captured frame is due.
  await s.scan();
  expect(s.text.recognize.mock.calls[0][0].data).toEqual(new Uint8ClampedArray([1, 2, 3, 255]));
  s.reader.close();
});

it('does not overlap text jobs and ignores an OCR result after a newer barcode', async () => {
  const s = setup(), pending = deferred<string[]>();
  s.text.recognize.mockReturnValue(pending.promise);
  await s.scan(); await s.scan(); await s.scan();
  expect(s.text.recognize).toHaveBeenCalledTimes(1);
  expect(await s.scan('43')).toEqual(['43']);
  pending.resolve([reference]); await settle();
  expect(await s.scan(null)).toEqual([]);
  s.reader.close();
});

it('never guesses unknown, partial, corrected or multiple references and falls back to manual entry', async () => {
  const s = setup(); s.text.recognize.mockResolvedValue(['GYGUNKNOWN12']);
  await s.scan(); await s.scan(); await s.scan();
  s.text.recognize.mockResolvedValue([reference, 'GYGB1234BCDE']); await s.scan();
  expect(await s.scan(token, 16000)).toEqual([token]);
  expect(s.onTextStatus).toHaveBeenLastCalledWith(expect.stringContaining('Enter the printed GYG reference'));
  s.reader.close();
});

it('ignores a text result after closing and closes a reader created after a lazy import completes', async () => {
  const s = setup(), loading = deferred<BookingTextReader>();
  s.create.mockReturnValue(loading.promise);
  await s.scan(); await s.scan(); s.reader.close();
  loading.resolve(s.text); await settle();
  expect(s.text.close).toHaveBeenCalledTimes(1);
  expect(s.text.recognize).not.toHaveBeenCalled();
  expect(await s.reader.decode(frame())).toEqual([]);
});

it('does not clear warnings or read text while paused and resets evidence across a pause', async () => {
  const s = setup(); s.pause(true);
  expect(await s.scan()).toEqual([]); expect(s.onPendingTicket).not.toHaveBeenCalled();
  s.pause(false); await s.scan(); await s.scan(); // One reading.
  s.pause(true); await s.scan(); s.pause(false);
  await s.scan(); expect(await s.scan()).toEqual([]); // Needs two new readings.
  expect(await s.scan()).toEqual([reference]);
  s.reader.close();
});

it('does not use a reference removed from the current counter scope', async () => {
  const s = setup(); await s.scan(); await s.scan();
  s.known.mockReturnValue(false); await s.scan();
  expect(await s.scan()).toEqual([]);
  s.reader.close();
});

it('can read different guest ticket tokens pointing to the same group booking', async () => {
  const s = setup(); await s.scan(); await s.scan(); await s.scan(); expect(await s.scan()).toEqual([reference]);
  const secondGuest = 'ZBCDEFGHIJKLMNOPQRSTUVWXYZ123456-ABCDE';
  await s.scan(secondGuest); await s.scan(secondGuest); await s.scan(secondGuest);
  expect(await s.scan(secondGuest)).toEqual([reference]);
  expect(s.onPendingTicket.mock.calls).toEqual([[token], [secondGuest]]); s.reader.close();
});

it('invalidates old OCR when an unrelated QR appears, and allows a new OCR attempt after acknowledging a manual fallback', async () => {
  const s = setup(), pending = deferred<string[]>();
  s.text.recognize.mockReturnValue(pending.promise);
  await s.scan(); await s.scan();
  expect(await s.scan('https://example.com/other-ticket')).toEqual(['https://example.com/other-ticket']);
  pending.resolve([reference]); await settle(); expect(await s.scan(null)).toEqual([]); s.reader.close();
  const retry = setup(); retry.text.recognize.mockResolvedValue([]);
  await retry.scan(); await retry.scan(); expect(await retry.scan(token, 16000)).toEqual([token]);
  retry.pause(true); await retry.scan(); retry.pause(false); await retry.scan();
  expect(retry.onPendingTicket).toHaveBeenCalledTimes(2); retry.reader.close();
});

it('re-arms the same ticket after it leaves the frame and reports initialization failures without stopping barcodes', async () => {
  const s = setup(); await s.scan(); await s.scan(); await s.scan();
  expect(await s.scan()).toEqual([reference]);
  await s.scan(null, 2100); await s.scan();
  expect(s.onPendingTicket).toHaveBeenCalledTimes(2); s.reader.close();
  const broken = setup(); broken.create.mockRejectedValue(new Error('Model unavailable'));
  await broken.scan(); await broken.scan();
  expect(await broken.scan()).toEqual([token]);
  expect(await broken.scan('44')).toEqual(['44']);
  expect(broken.barcode.close).not.toHaveBeenCalled(); broken.reader.close();
});

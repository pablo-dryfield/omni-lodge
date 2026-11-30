/** @jest-environment node */
import { readFileSync } from 'fs';
import path from 'path';
import { gunzipSync } from 'zlib';
import { createBookingTextEngine, type BookingTesseractModule } from './bookingTextEngine';
import { bookingTextBmp, extractConfidentGygTextReferences, extractGygTextReferences } from './bookingTextProtocol';

const root = path.join(__dirname, '../..');
const { PNG } = require('pngjs');
const createCore = require(path.join(root, 'node_modules/tesseract.js-core/tesseract-core-lstm.js'));

it('reads a complete reference outside the guide area with the actual pinned OCR engine and bundled model', async () => {
  const core: BookingTesseractModule = await createCore();
  const model = gunzipSync(readFileSync(path.join(root, 'node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')));
  const engine = createBookingTextEngine(core, model);
  try {
    const image = PNG.sync.read(readFileSync(path.join(__dirname, '__fixtures__/gyg-reference-synthetic.png')));
    expect(engine.recognize({ width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) })).toEqual(['GYGA1234BCDE']);
  } finally { engine.close(); engine.close(); }
});

it('extracts whole references only and never repairs ambiguous characters or joins fragments', () => {
  expect(extractGygTextReferences('Adult\nGYGA1234BCDE\nOther GYGB1234BCDE')).toEqual(['GYGA1234BCDE', 'GYGB1234BCDE']);
  expect(extractGygTextReferences('prefixGYGA1234BCDE GYG A1234BCDE GYGA1234B')).toEqual([]);
  expect(extractGygTextReferences('GYGA1234BCDE GYGA1234BCDE')).toEqual(['GYGA1234BCDE']);
});

it('rejects uncertain words even when their text resembles a complete reference', () => {
  const word = (text: string, confidence: string, level = '5') => [level, '1', '1', '1', '1', '1', '100', '100', '300', '32', confidence, text].join('\t');
  expect(extractConfidentGygTextReferences([
    word('GYGA1234BCDE', '91.21'), word('GYGA1234BCDE', '90'),
    word('GYGB1234BCDE', '22.5'), word('GYGC1234BCDE', '-1'),
    word('GYGD1234BCDE', 'NaN'), word('GYGE1234BCDE', '101'),
    word('GYGF1234BCDE', '90', '4'), word('GYG A1234BCDE', '95'),
  ].join('\n'))).toEqual(['GYGA1234BCDE']);
});

it('encodes camera pixels as a padded bottom-up 24-bit BMP without altering the input', () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]);
  const before = data.slice();
  const bytes = bookingTextBmp({ width: 1, height: 2, data });
  const header = new DataView(bytes.buffer);
  expect(header.getUint16(0, true)).toBe(0x4d42);
  expect(header.getUint16(28, true)).toBe(24);
  expect(header.getUint32(2, true)).toBe(bytes.length);
  expect(header.getUint32(18, true)).toBe(2);
  expect(header.getUint32(22, true)).toBe(4);
  expect(Array.from(bytes.slice(54, 57))).toEqual([255, 0, 0]);
  expect(data).toEqual(before);
  expect(() => bookingTextBmp({ width: 100, height: 100, data })).toThrow('Invalid camera frame');
});

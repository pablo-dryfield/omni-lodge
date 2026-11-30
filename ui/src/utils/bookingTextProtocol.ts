export type BookingTextFrame = { width: number; height: number; data: Uint8ClampedArray };
export type BookingTextReader = { ready: Promise<void>; recognize(frame: BookingTextFrame): Promise<string[]>; close(): void };
export type BookingTextRequest =
  | { type: 'init'; assetRoot: string }
  | { type: 'frame'; id: number; width: number; height: number; buffer: ArrayBuffer };
export type BookingTextResponse =
  | { type: 'ready' }
  | { type: 'result'; id: number; codes: string[] }
  | { type: 'error' };

/** No substitutions (O/0, I/1), partial references or fuzzy repairs. */
export function extractGygTextReferences(text: string): string[] {
  return [...new Set((text.toUpperCase().match(/\bGYG[A-Z0-9]{8,12}\b/g) ?? []))];
}

/** Use the engine's word confidence as an additional gate, not a probability. */
export function extractConfidentGygTextReferences(tsv: string): string[] {
  const codes = new Set<string>();
  for (const line of tsv.split(/\r?\n/)) {
    const columns = line.split('\t');
    if (columns.length !== 12 || columns[0] !== '5') continue;
    const confidence = Number(columns[10]);
    const text = columns[11].trim().toUpperCase();
    if (!Number.isFinite(confidence) || confidence < 75 || confidence > 100 || !/^GYG[A-Z0-9]{8,12}$/.test(text)) continue;
    codes.add(text);
  }
  return [...codes];
}

/** Native BMP encoding avoids canvas/PNG work on the UI thread or nested workers. */
export function bookingTextBmp(frame: BookingTextFrame): Uint8Array {
  const { width, height, data } = frame;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width * height > 9000000 || data.length !== width * height * 4) throw new Error('Invalid camera frame');
  const scale = Math.min(2, 2400 / Math.max(width, height));
  const outWidth = Math.max(1, Math.round(width * scale)), outHeight = Math.max(1, Math.round(height * scale));
  const stride = Math.ceil(outWidth * 3 / 4) * 4;
  const bytes = new Uint8Array(54 + stride * outHeight);
  const header = new DataView(bytes.buffer);
  header.setUint16(0, 0x4d42, true); header.setUint32(2, bytes.length, true);
  header.setUint32(10, 54, true); header.setUint32(14, 40, true);
  header.setInt32(18, outWidth, true); header.setInt32(22, outHeight, true);
  header.setUint16(26, 1, true); header.setUint16(28, 24, true);
  header.setUint32(34, stride * outHeight, true);
  for (let y = 0; y < outHeight; y++) {
    const sourceY = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < outWidth; x++) {
      const source = (sourceY * width + Math.min(width - 1, Math.floor(x / scale))) * 4;
      const target = 54 + (outHeight - 1 - y) * stride + x * 3;
      bytes[target] = data[source + 2]; bytes[target + 1] = data[source + 1];
      bytes[target + 2] = data[source];
    }
  }
  return bytes;
}

import { compressImageFile } from '../../utils/imageCompression';

export const isHeifReceiptPhoto = (file: File): boolean =>
  /^image\/(?:heic|heif)(?:-sequence)?$/i.test(file.type) || /\.(?:heic|heif)$/i.test(file.name);

export async function preparePayoutReceiptPhoto(file: File): Promise<File> {
  // The receipt API verifies and stores original HEIC/HEIF bytes. Avoid the
  // legacy browser decoder, whose Blob worker/eval is blocked by the UI CSP.
  if (isHeifReceiptPhoto(file)) return file;
  return compressImageFile(file, { maxWidth: 1600, maxHeight: 1600, maxSizeBytes: 900 * 1024,
    quality: 0.84, force: true, outputMimeType: 'image/jpeg' });
}

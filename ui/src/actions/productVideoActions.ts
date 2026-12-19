import axiosInstance from '../utils/axiosInstance';
import type { ProductVideo } from '../types/products/Product';

export type VideoAsset = { assetId: string; url: string; name?: string };
export type ProductVideoLibrary = { assets: VideoAsset[]; defaultVideo?: ProductVideo };
type UploadStatus = {
  status: 'uploading' | 'processing' | 'ready' | 'failed';
  asset?: VideoAsset;
  message?: string;
};
export type UploadProgress = { stage: 'uploading' | 'processing'; percent: number };

const libraryUrl = (productId: number) => `/products/${productId}/videos`;

export const getProductVideos = async (productId: number, signal: AbortSignal) =>
  (await axiosInstance.get<ProductVideoLibrary>(libraryUrl(productId), { signal, timeout: 30000 })).data;

const waitForNextCheck = (signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const cancel = () => {
    window.clearTimeout(timer);
    reject(new Error('Stopped waiting for video processing.'));
  };
  const timer = window.setTimeout(() => {
    signal.removeEventListener('abort', cancel);
    resolve();
  }, 4000);
  signal.addEventListener('abort', cancel, { once: true });
});

export async function uploadProductVideo(
  productId: number, file: File, signal: AbortSignal, onProgress: (progress: UploadProgress) => void,
): Promise<VideoAsset> {
  if (!/\.mp4$/i.test(file.name) || file.size < 12 || file.size > 256 * 1024 * 1024) {
    throw new Error('Choose a non-empty MP4 file up to 256 MiB.');
  }
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (String.fromCharCode(...header.slice(4, 8)) !== 'ftyp') throw new Error('Choose a valid MP4 file.');

  const url = libraryUrl(productId);
  if (signal.aborted) throw new Error('Upload cancelled.');
  // Finish the reservation even on Cancel so we receive the ID required to release it.
  const { data: { uploadId, chunkSize } } = await axiosInstance.post<{ uploadId: string; chunkSize: number }>(
    url, { sizeBytes: file.size }, { timeout: 30000 },
  );
  if (!uploadId || !Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new Error('Invalid upload session.');
  const sessionUrl = `${url}/${encodeURIComponent(uploadId)}`;
  let processing = false;
  try {
    // Send original bytes in order, reading only the current chunk into memory.
    for (let offset = 0, index = 0; offset < file.size; offset += chunkSize, index += 1) {
      if (signal.aborted) throw new Error('Upload cancelled.');
      const end = Math.min(file.size, offset + chunkSize);
      const bytes = await file.slice(offset, end).arrayBuffer();
      const { data } = await axiosInstance.put<UploadStatus>(`${sessionUrl}/${index}`, bytes, {
        signal, timeout: 120000, headers: { 'Content-Type': 'application/octet-stream' },
      });
      processing = data.status === 'processing';
      if (data.status !== (end === file.size ? 'processing' : 'uploading')) {
        throw new Error(data.message || 'The server could not accept this upload.');
      }
      onProgress({ stage: processing ? 'processing' : 'uploading', percent: Math.floor(end * 100 / file.size) });
    }
    for (let attempt = 0; attempt < 225 && !signal.aborted; attempt += 1) {
      await waitForNextCheck(signal);
      const { data } = await axiosInstance.get<UploadStatus>(sessionUrl, { signal, timeout: 30000 });
      if (data.status === 'ready' && data.asset) return data.asset;
      if (data.status !== 'processing') throw new Error(data.message || 'Unable to process this video.');
    }
    throw new Error('Processing is taking longer than expected. Refresh the library later to check for the video.');
  } catch (error) {
    // Never delete a processed library asset. Only abandon an unfinished upload.
    if (!processing) await axiosInstance.delete(sessionUrl, { timeout: 10000 }).catch(() => undefined);
    throw error;
  }
}

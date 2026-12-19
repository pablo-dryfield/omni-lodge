import { randomUUID } from 'node:crypto';
import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import HttpError from '../errors/HttpError.js';
import type { LibraryVideo } from './storefrontVideo.js';
import { makeVideoFiles, requireVideoTools } from './storefrontVideoProcessor.js';
import { videoStorage } from './storefrontVideoStorage.js';

// One active job per backend process. PM2 runs one instance. The protocol is
// intentionally bounded and an interrupted upload must be started over.
export const VIDEO_CHUNK_BYTES = 1024 * 1024;
const maxBytes = 256 * VIDEO_CHUNK_BYTES;
const lifetime = 15 * 60 * 1000;
type Actor = { productId: number; userId: number };
type Job = Actor & {
  uploadId: string; directory: string; received: number; size: number; busy: boolean;
  status: 'uploading' | 'processing' | 'failed' | 'ready';
  asset?: LibraryVideo; message?: string; timeout?: NodeJS.Timeout;
};

export class VideoUploads {
  private jobs = new Map<string, Job>();
  private starting = false;

  private async cleanup(job: Job) {
    await rm(job.directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {
      console.warn('Product video temporary file cleanup failed.');
    });
  }

  private expire(job: Job) {
    clearTimeout(job.timeout);
    job.timeout = setTimeout(() => {
      this.jobs.delete(job.uploadId);
      if (job.status === 'uploading') void this.cleanup(job);
    }, lifetime);
    job.timeout.unref();
  }

  private owned(actor: Actor, uploadId: string): Job {
    const job = this.jobs.get(uploadId);
    if (!job || job.productId !== actor.productId || job.userId !== actor.userId) {
      throw new HttpError(404, 'Video upload not found or expired.');
    }
    return job;
  }

  async start(actor: Actor, size: unknown) {
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 12 || size > maxBytes) {
      throw new HttpError(400, 'Choose an MP4 up to 256 MiB.');
    }
    if (this.starting || this.jobs.size >= 32 ||
        [...this.jobs.values()].some(job => job.status === 'uploading' || job.status === 'processing')) {
      throw new HttpError(409, 'Another video upload is in progress. Try again later.');
    }
    requireVideoTools();
    videoStorage().close();
    this.starting = true;
    try {
      const uploadId = randomUUID();
      const directory = await mkdtemp(join(tmpdir(), 'omnilodge-product-video-'));
      const job: Job = { ...actor, directory, uploadId, size, status: 'uploading', received: 0, busy: false };
      this.jobs.set(uploadId, job);
      this.expire(job);
      return { uploadId, chunkSize: VIDEO_CHUNK_BYTES };
    } finally {
      this.starting = false;
    }
  }

  status(actor: Actor, uploadId: string) {
    const { status, asset, message } = this.owned(actor, uploadId);
    return { status, ...(asset && { asset }), ...(message && { message }) };
  }

  async cancel(actor: Actor, uploadId: string) {
    const job = this.owned(actor, uploadId);
    if (job.status !== 'uploading' || job.busy) throw new HttpError(409, 'Upload can no longer be cancelled.');
    clearTimeout(job.timeout);
    this.jobs.delete(uploadId);
    await this.cleanup(job);
  }

  async write(actor: Actor, uploadId: string, index: string, body: unknown) {
    const job = this.owned(actor, uploadId);
    if (job.status !== 'uploading' || job.busy || index !== String(job.received / VIDEO_CHUNK_BYTES)) {
      throw new HttpError(409, 'Unexpected video chunk.');
    }
    if (!Buffer.isBuffer(body) || body.length !== Math.min(VIDEO_CHUNK_BYTES, job.size - job.received)) {
      throw new HttpError(400, 'Incorrect video chunk length.');
    }
    clearTimeout(job.timeout);
    job.busy = true;
    try {
      await appendFile(join(job.directory, 'original.mp4'), body, { flag: job.received ? 'a' : 'wx', mode: 0o600 });
      job.received += body.length;
    } catch {
      this.jobs.delete(uploadId);
      await this.cleanup(job);
      throw new HttpError(503, 'Unable to save the uploaded video.');
    } finally {
      job.busy = false;
    }
    if (job.received === job.size) {
      job.status = 'processing';
      void this.process(job);
    } else {
      this.expire(job);
    }
    return { status: job.status };
  }

  private async process(job: Job) {
    try {
      const files = await makeVideoFiles(job.directory);
      const storage = videoStorage();
      try {
        job.asset = await storage.publish(files);
      } finally {
        storage.close();
      }
      job.status = 'ready';
    } catch (error) {
      job.status = 'failed';
      job.message = error instanceof HttpError ? error.message : 'Video processing failed. Check the file and storage settings.';
    } finally {
      await this.cleanup(job);
      this.expire(job);
    }
  }
}

export const productVideoUploads = new VideoUploads();

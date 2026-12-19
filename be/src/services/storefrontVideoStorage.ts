import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import HttpError from '../errors/HttpError.js';
import { getMediaConfig } from './storefrontMediaService.js';
import { isLibraryId, KTK_MEDIA_ORIGIN, libraryVideo, SEED_DURATION_MS, SEED_VIDEO, type LibraryVideo } from './storefrontVideo.js';

const qualities = ['540', '720', 'original'] as const;
export type VideoFiles = Record<typeof qualities[number], string> & { durationMs: number };

export function videoStorage() {
  // Unlike an image preview, local fixtures must never write to the real bucket.
  if (process.env.NODE_ENV !== 'production') throw new HttpError(503, 'Product video storage is disabled locally.');
  let config: ReturnType<typeof getMediaConfig>;
  try {
    config = getMediaConfig({ streamingVideo: true });
  } catch {
    throw new HttpError(503, 'Storefront video storage is not configured.');
  }
  if (config.publicBaseUrl !== KTK_MEDIA_ORIGIN) {
    config.client.destroy();
    throw new HttpError(503, 'Product videos require the configured KTK media bucket.');
  }
  return new VideoStorage(config);
}

export class VideoStorage {
  constructor(private readonly config: ReturnType<typeof getMediaConfig>) {}

  close() {
    this.config.client.destroy();
  }

  async list(): Promise<LibraryVideo[]> {
    const { bucket, client } = this.config;
    const groups = new Map<string, Set<string>>();
    let token: string | undefined;
    for (let page = 0; page < 8; page++) {
      const result = await client.send(new ListObjectsV2Command({
        Bucket: bucket, Prefix: 'videos/', MaxKeys: 1000, ContinuationToken: token,
      }), { abortSignal: AbortSignal.timeout(15000) });
      for (const item of result.Contents ?? []) {
        const match = /^videos\/([^/]+)\/(original|720|540)\.mp4$/.exec(item.Key ?? '');
        if (!match || !isLibraryId(match[1]) || !(Number(item.Size) > 0)) continue;
        const group = groups.get(match[1]) ?? new Set<string>();
        group.add(match[2]);
        groups.set(match[1], group);
      }
      token = result.NextContinuationToken;
      if (!token) return [...groups].filter(([, group]) => group.size === qualities.length)
        .map(([id]) => libraryVideo(id));
    }
    throw new HttpError(503, 'Too many objects to load the product video library.');
  }

  async duration(assetId: string, lengths?: number[]): Promise<number> {
    if (!isLibraryId(assetId)) throw new HttpError(400, 'Invalid video identifier.');
    const { bucket, client } = this.config;
    const objects = await Promise.all(qualities.map(quality => client.send(new HeadObjectCommand({
      Bucket: bucket, Key: 'videos/' + assetId + '/' + quality + '.mp4',
    }), { abortSignal: AbortSignal.timeout(15000) })));
    const durationMs = assetId === SEED_VIDEO ? SEED_DURATION_MS : Number(objects[2].Metadata?.durationms);
    if (!objects.every((obj, index) => obj.ContentType === 'video/mp4' && Number(obj.ContentLength) > 0 &&
      (!lengths || obj.ContentLength === lengths[index]))
      || !Number.isSafeInteger(durationMs) || durationMs <= 0 || durationMs > 300000) {
      throw new HttpError(400, 'Select a fully processed product video.');
    }
    return durationMs;
  }

  async publish(files: VideoFiles): Promise<LibraryVideo> {
    const { bucket, client } = this.config;
    const assetId = randomUUID();
    const written: string[] = [];
    const lengths: number[] = [];
    try {
      // The untouched original is last, so an incomplete set cannot become usable.
      for (const quality of qualities) {
        const key = 'videos/' + assetId + '/' + quality + '.mp4';
        const { size } = await stat(files[quality]);
        const body = createReadStream(files[quality]);
        try {
          await client.send(new PutObjectCommand({
            Bucket: bucket, Key: key, Body: body, ContentType: 'video/mp4', ContentLength: size,
            Metadata: { durationms: String(files.durationMs) },
            CacheControl: 'public, max-age=31536000, immutable', IfNoneMatch: '*',
          }), { abortSignal: AbortSignal.timeout(240000) });
          written.push(key);
          lengths.push(size);
        } finally {
          body.destroy();
        }
      }
      await this.duration(assetId, lengths);
      return libraryVideo(assetId);
    } catch (error) {
      // Delete only keys created by this request, never pre-existing or shared media.
      await Promise.allSettled(written.map(Key => client.send(new DeleteObjectCommand({
        Bucket: bucket, Key,
      }), { abortSignal: AbortSignal.timeout(15000) })));
      throw error;
    }
  }
}

import type { StorefrontProductConfig } from '../types/storefront.js';

export const KTK_MEDIA_ORIGIN = 'https://media.krawlthroughkrakow.com';
export const SEED_VIDEO = 'ktk-highlights-v1';
export const SEED_DURATION_MS = 57408;
// All three launch renditions were verified on the public KTK media host.
export const SEED_VIDEO_READY = true;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

type VideoButton = { enabled: boolean; label: string };
export type ProductVideo = { assetId: string; visible: boolean; gallery: VideoButton; booking: VideoButton };
export type LibraryVideo = { assetId: string; url: string };
export type PublicVideo = {
  url: string;
  durationMs: number;
  sources: { original: string; '720': string; '540': string };
  gallery?: { label: string };
  booking?: { label: string };
};

export function defaultProductVideo(productId: number): ProductVideo | undefined {
  if (!SEED_VIDEO_READY || (productId !== 28 && productId !== 32)) return undefined;
  return {
    assetId: SEED_VIDEO, visible: true,
    gallery: { enabled: true, label: 'Watch the highlights' },
    booking: { enabled: true, label: 'WATCH OUR PUB CRAWL!' },
  };
}

export function isLibraryId(id: unknown): id is string {
  return typeof id === 'string' && (uuid.test(id) || (SEED_VIDEO_READY && id === SEED_VIDEO));
}

export function libraryVideo(assetId: string): LibraryVideo {
  if (!isLibraryId(assetId)) throw new Error('Invalid video library ID');
  return { assetId, url: KTK_MEDIA_ORIGIN + '/videos/' + assetId + '/original.mp4' };
}

function exactFields(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k));
}

function validButton(value: unknown): value is VideoButton {
  return exactFields(value, ['enabled', 'label']) &&
    typeof value.enabled === 'boolean' && typeof value.label === 'string' && value.label.length <= 48 &&
    !/[<>\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value.label);
}

export function validVideo(value: unknown): value is ProductVideo {
  return exactFields(value, ['assetId', 'visible', 'gallery', 'booking']) &&
    isLibraryId(value.assetId) && typeof value.visible === 'boolean' &&
    validButton(value.gallery) && validButton(value.booking);
}

// No storage round-trips on customer requests. The server verifies all renditions
// before accepting a new asset and never trusts a client-supplied readiness ID.
export function projectProductVideo(productId: number, stored: StorefrontProductConfig): {
  config: StorefrontProductConfig; highlightVideo?: PublicVideo;
} {
  const { highlightVideoReadyId, highlightVideoDurationMs, ...config } = stored;
  const hasOverride = !!config.content && Object.hasOwn(config.content, 'highlightVideo');
  const video = hasOverride ? config.content?.highlightVideo : defaultProductVideo(productId);
  if (hasOverride) {
    config.content = { ...config.content };
    delete config.content.highlightVideo;
  }
  if (!validVideo(video) || !video.visible || (!video.booking.enabled && !video.gallery.enabled)
    || (hasOverride && video.assetId !== highlightVideoReadyId)) return { config };

  const { url } = libraryVideo(video.assetId);
  const durationMs = hasOverride ? highlightVideoDurationMs : SEED_DURATION_MS;
  if (typeof durationMs !== 'number' || !Number.isSafeInteger(durationMs) || durationMs <= 0 || durationMs > 300000) {
    return { config };
  }
  const base = KTK_MEDIA_ORIGIN + '/videos/' + video.assetId + '/';
  return {
    config,
    highlightVideo: {
      durationMs, url, sources: { original: url, '720': base + '720.mp4', '540': base + '540.mp4' },
      ...(video.gallery.enabled && { gallery: { label: video.gallery.label.trim() || 'Watch the highlights' } }),
      ...(video.booking.enabled && { booking: { label: video.booking.label.trim() || 'Watch video' } }),
    },
  };
}

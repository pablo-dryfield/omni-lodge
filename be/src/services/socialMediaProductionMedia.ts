import type { SocialMediaContentAssetKind } from '../models/SocialMediaContentAsset.js';

const PHOTO_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif', heic: 'image/heic', heif: 'image/heic',
  bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
};
const canonicalPhotoMime = (value: string): string => {
  const mime = value.trim().toLowerCase();
  if (mime === 'image/jpg' || mime === 'image/pjpeg') return 'image/jpeg';
  if (mime === 'image/heif' || mime === 'image/heif-sequence' || mime === 'image/heic-sequence') return 'image/heic';
  if (mime === 'image/x-png') return 'image/png';
  return mime;
};
const photoMimeFromName = (name: string): string | undefined =>
  PHOTO_MIME_BY_EXTENSION[name.split('.').pop()?.toLowerCase() ?? ''];

export const isSupportedFinalPhoto = (name: string, mime: string): boolean => {
  const canonical = canonicalPhotoMime(mime);
  return Object.values(PHOTO_MIME_BY_EXTENSION).includes(canonical)
    || ((!canonical || canonical === 'application/octet-stream') && Boolean(photoMimeFromName(name)));
};

/** Drive can detect a phone photo's type even when the browser leaves it blank. */
export const completedPhotoMimeMatches = (name: string, expected: string, actual: string): boolean => {
  const declared = expected === 'application/octet-stream' ? photoMimeFromName(name) : canonicalPhotoMime(expected);
  return Boolean(declared && Object.values(PHOTO_MIME_BY_EXTENSION).includes(declared)
    && declared === canonicalPhotoMime(actual));
};

export const missingSocialMediaProductionAssets = (kinds: Iterable<SocialMediaContentAssetKind>): string[] => {
  const available = new Set(kinds);
  const missing: string[] = [];
  if (!available.has('final_video') && !available.has('final_image')) missing.push('final photos or videos');
  // A photo-only post has no video editing project or raw footage requirement.
  if (available.has('final_video')) {
    if (!available.has('raw_material')) missing.push('raw material');
    if (!available.has('project_file')) missing.push('project file');
  }
  return missing;
};

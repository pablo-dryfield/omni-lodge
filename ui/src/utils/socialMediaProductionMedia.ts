import type { SocialMediaAssetKind } from '../types/socialMedia';

const PHOTO_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  gif: 'image/gif', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif',
  bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
};
export const socialMediaFileMimeType = (file: File): string => {
  const declared = file.type.trim().toLowerCase();
  if (declared && declared !== 'application/octet-stream') return declared;
  return PHOTO_MIME_BY_EXTENSION[file.name.split('.').pop()?.toLowerCase() ?? ''] || declared || 'application/octet-stream';
};

export const finalSocialMediaAssetKind = (file: File): SocialMediaAssetKind =>
  socialMediaFileMimeType(file).startsWith('image/') ? 'final_image' : 'final_video';

export const hasRequiredSocialMediaAssets = (kinds: Iterable<SocialMediaAssetKind>): boolean => {
  const available = new Set(kinds);
  return (available.has('final_image') || available.has('final_video'))
    && (!available.has('final_video') || (available.has('raw_material') && available.has('project_file')));
};

export const FINAL_SOCIAL_MEDIA_ACCEPT = 'video/*,image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,image/bmp,image/tiff,.jpg,.jpeg,.heic,.heif,.avif,.mkv,.avi';

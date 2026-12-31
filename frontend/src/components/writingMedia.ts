export const writingSizes = [8, 10, 12, 14, 18, 24, 36] as const;
export const writingAlignments = ['left', 'center', 'right'] as const;
export type WritingAlignment = typeof writingAlignments[number];
export const isWritingAlignment = (value: unknown): value is Exclude<WritingAlignment, 'left'> =>
  value === 'center' || value === 'right';
export const mediaSizes = ['small', 'medium', 'large'] as const;
export type MediaSize = typeof mediaSizes[number];
export type WritingMedia = { src: string; alt: string; size: MediaSize };
export type WritingLink = { href: string; label: string };
export const isMediaSize = (value: unknown): value is MediaSize => mediaSizes.some(size => size === value);
export const minPictureSide = 16;
export const isPictureWidth = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= minPictureSide && Number(value) <= 1200;
export const isWritingSize = (value: unknown): boolean => writingSizes.some(size => size === value);

export function writingLink(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) return null;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password && url.href.length <= 2048
      ? url.href : null;
  } catch { return null; }
}

export function writingImage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 8_000_000 && value.startsWith('data:image/png;base64,iVBORw0KGgo');
}

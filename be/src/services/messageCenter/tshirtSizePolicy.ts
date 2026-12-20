export const TSHIRT_SIZES = ['S', 'M', 'L', 'XL', 'XXL'] as const;
export type TshirtSize = typeof TSHIRT_SIZES[number];
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export function sizeReplyPayload(requestId: string, nonce: string, size: TshirtSize) {
  return `ktk-shirt:${requestId}:${nonce}:${size}`;
}
export function parseSizeReply(value: unknown): { requestId: string; nonce: string; size: TshirtSize } | null {
  if (typeof value !== 'string') return null;
  const match = value.match(new RegExp(`^ktk-shirt:(${UUID}):(${UUID}):(S|M|L|XL|XXL)$`, 'i'));
  return match ? { requestId: match[1].toLowerCase(), nonce: match[2].toLowerCase(), size: match[3].toUpperCase() as TshirtSize } : null;
}
export function selectedSizeVariants(sizes: readonly TshirtSize[]) {
  return TSHIRT_SIZES.map(value => ({ value, quantity: sizes.filter(s => s === value).length })).filter(v => v.quantity > 0);
}

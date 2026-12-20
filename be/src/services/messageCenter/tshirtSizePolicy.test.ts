import { parseSizeReply, selectedSizeVariants, sizeReplyPayload } from './tshirtSizePolicy.js';
const id = 'a29960ad-3333-490e-ac2f-380da993cd37';
const nonce = 'b29960ad-3333-490e-ac2f-380da993cd37';
it('round trips a size selection scoped to one booking request and prompt', () => {
  expect(parseSizeReply(sizeReplyPayload(id, nonce, 'XXL'))).toEqual({ requestId: id, nonce, size: 'XXL' });
});
it.each(['S', 'Size M', `ktk-shirt:${id}:${nonce}:XS`, `ktk-shirt:${id}:M`, `https://example.com/${id}`, null, {}, `${sizeReplyPayload(id, nonce, 'M')}\nextra`])('ignores text and malformed callbacks: %j', input => {
  expect(parseSizeReply(input)).toBeNull();
});
it('keeps mixed sizes and repeated sizes as quantities, without adding guests', () => {
  expect(selectedSizeVariants(['M', 'XL', 'M'])).toEqual([{ value: 'M', quantity: 2 }, { value: 'XL', quantity: 1 }]);
});

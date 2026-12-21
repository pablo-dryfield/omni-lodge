import type { Sequelize } from 'sequelize';
import { linkPaidSuccessReferral, observeSuccessReferral, referralMetadata, withdrawSuccessReferral } from '../storefrontSuccessReferralService.js';

const receipt = { id: '203', items: [{ productId: 28, quantity: 5 }, { productId: 29, quantity: 4 }] };
const config = {
  version: 1, defaultGroupKey: 'recommended',
  groups: [
    { key: 'recommended', name: 'Recommended', productIds: [29, 34], enabled: true },
    { key: 'eight', name: 'Large groups', productIds: [30], enabled: true },
  ],
  successRules: [{ minGuests: 8, maxGuests: null, groupKey: 'eight' }],
};
const token = 'c4'.repeat(32);
const click = { measurement: true, action: 'click', groupKey: 'recommended', content: 'shooting-range-34', token };
const attribution = { utm_source: 'success_page', utm_medium: 'internal', utm_campaign: 'post_booking', utm_content: click.content };
const query = jest.fn();
const db = { query } as unknown as Sequelize;
beforeEach(() => { query.mockClear(); });

it('invalidates only a pending proof without transmitting any receipt details', async () => {
  await withdrawSuccessReferral(db, undefined);
  expect(query).not.toHaveBeenCalled();
  await withdrawSuccessReferral(db, token);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('child_order_id IS NULL'), {
    bind: { hash: referralMetadata(token, attribution).successReferralHash },
  });
});

it('records only the selected group and a digest of a valid click proof', async () => {
  await observeSuccessReferral(db, receipt, config, { action: 'view', groupKey: 'recommended', measurement: true });
  expect(query.mock.calls[0][1].bind).toMatchObject({ clicked: false, token: null, parentId: '203' });
  await observeSuccessReferral(db, receipt, config, click);
  const digest = referralMetadata(token, attribution).successReferralHash;
  expect(digest).toMatch(/^[a-f0-9]{64}$/);
  expect(digest).not.toEqual(token);
  expect(query.mock.calls[1][1].bind).toMatchObject({ clicked: true, token: digest, groupKey: 'recommended' });
  expect(JSON.stringify(query.mock.calls)).not.toContain(token);
  await linkPaidSuccessReferral(db, { id: 401, metadata: { successReferralHash: digest } });
  expect(query.mock.calls[2][1].bind).toEqual({ hash: digest, orderId: 401 });
});

it.each([
  { action: 'book' }, { measurement: false }, { groupKey: 'eight' }, { token: '' },
  { content: 'go-karting-30' }, { content: 'brunch-29' }, { content: 'https://other.invalid/?x=34' },
])('ignores malformed, unmeasured, previously booked and out-of-group suggestions %j', async patch => {
  await expect(observeSuccessReferral(db, receipt, config, { ...click, ...patch })).rejects.toThrow();
  expect(query).not.toHaveBeenCalled();
});

it('does not trust UTMs alone and leaves real ad identifiers untouched', async () => {
  expect(referralMetadata(undefined, attribution)).toEqual({});
  expect(referralMetadata(token, null)).toEqual({});
  for (const key of ['ad_id', 'gclid', 'wbraid', 'gbraid', 'utm_source', 'utm_campaign', 'utm_medium']) {
    expect(referralMetadata(token, { ...attribution, [key]: 'external' })).toEqual({});
  }
  await linkPaidSuccessReferral(db, { id: '999', metadata: {} });
  expect(query).not.toHaveBeenCalled();
});

import type { Sequelize } from 'sequelize';
import { fetchSuccessSales, summarizeSuccessSales } from '../marketingSuccessSales';

const google = { cost: 30, currency: 'PLN' };
const sale = {
  source: 'Google Ads', currency: 'PLN', campaign: 'Krakow Pub Crawl', keyword: 'pub crawl', adId: '12345678901234567890',
  originalOrders: '1', directRevenue: '120.00', views: '1', clicks: '1', crossSellOrders: '1', crossSellRevenue: '270.00',
};

it('separates acquisition and paid follow-ups and charges advertising spend once', () => {
  const [row] = summarizeSuccessSales([sale], google);
  expect(row).toMatchObject({
    originalOrders: 1, directRevenue: 120, views: 1, clicks: 1, conversionRate: 1,
    crossSellOrders: 1, crossSellRevenue: 270, combinedRevenue: 390, adCost: 30, directRoas: 4, combinedRoas: 13,
    details: [expect.objectContaining({ campaign: sale.campaign, keyword: sale.keyword, adId: sale.adId })],
  });
});

it('counts receipt conversions across campaigns without averaging their rates or summing distinct currencies', () => {
  const rows = summarizeSuccessSales([
    sale,
    { ...sale, source: 'google ads', campaign: 'Another campaign', originalOrders: '8', views: '3', clicks: '2', crossSellOrders: '0', crossSellRevenue: '0' },
    { ...sale, currency: 'EUR' },
    { ...sale, source: 'Hostel' },
    { ...sale, source: 'success_page', views: '0', clicks: '0', crossSellOrders: '0', crossSellRevenue: '0' },
  ], google);
  expect(rows).toHaveLength(4);
  expect(rows[0]).toMatchObject({
    originalOrders: 9, views: 4, clicks: 3, conversionRate: 0.25, adCost: 30, directRoas: 8, combinedRoas: 17,
  });
  expect(rows[0].details).toHaveLength(2);
  expect(rows.slice(1).every(row => row.combinedRoas === null && row.adCost === null)).toBe(true);
  expect(rows.find(row => row.source === 'Unlinked success page')?.conversionRate).toBeNull();
});

it('preserves zero spend and unavailable costs without reporting a fictitious ROAS', () => {
  for (const cost of [0, null]) {
    const [row] = summarizeSuccessSales([sale], { cost, currency: 'PLN' });
    expect(row).toMatchObject({ adCost: cost, directRoas: null, combinedRoas: null });
  }
});

it('retains the original paid Meta acquisition across placements without absorbing Instagram bio sales', () => {
  const ad = { ...sale, source: 'fb', medium: 'paid_social', campaign: 'ktk_nye_2026',
    keyword: '52551622854851', content: '9876543210123456789', adId: null };
  const rows = summarizeSuccessSales([
    ad,
    { ...ad, source: ' IG ', medium: ' PAID_SOCIAL ', views: 3, crossSellOrders: 0, crossSellRevenue: 0 },
    { ...ad, source: 'Instagram', content: '12345678901234567890' },
    { ...ad, source: 'Instagram', medium: 'Bio', content: 'link_in_bio' },
    { ...ad, source: 'fb', content: '{{ad.id}}' },
    { ...sale, medium: 'one', content: '123' }, { ...sale, medium: 'two', content: '456' },
  ], google);
  const meta = rows.find(row => row.source === 'Meta Ads');
  expect(meta).toMatchObject({ originalOrders: 4, directRevenue: 480, crossSellRevenue: 810, adCost: null, combinedRoas: null });
  expect(meta?.details).toHaveLength(3);
  expect(meta?.details[0]).toMatchObject({
    campaign: ad.campaign, keyword: ad.keyword, adId: ad.content, originalOrders: 2, views: 4, conversionRate: 0.25,
  });
  expect(meta?.details.some(row => row.adId === null)).toBe(true);
  expect(rows.find(row => row.source === 'Instagram')?.originalOrders).toBe(1);
  expect(rows.find(row => row.source === 'Google Ads')).toMatchObject({
    adCost: 30, details: [{ adId: sale.adId, originalOrders: 2 }],
  });
});

it('binds original product and inclusive UTC date filters and never treats an empty selection as all orders', async () => {
  const query = jest.fn().mockResolvedValue([sale]);
  const database = { query } as unknown as Sequelize;
  const rows = await fetchSuccessSales(database, '2026-12-01', '2026-12-31', [28], google);
  expect(rows?.[0].combinedRevenue).toBe(390);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('storefront_success_referrals'), expect.objectContaining({
    bind: { products: [28], start: '2026-12-01T00:00:00.000Z', endExclusive: '2027-01-01T00:00:00.000Z' },
  }));
  expect(await fetchSuccessSales(database, '2026-12-01', '2026-12-31', [], google)).toEqual([]);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0][0]).toContain("o.attribution->>'utm_medium'");
  expect(query.mock.calls[0][0]).toContain("o.attribution->>'utm_content'");
});

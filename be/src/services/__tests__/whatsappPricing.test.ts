import {
  DEFAULT_WHATSAPP_RATE_CARDS,
  parseWhatsAppRateCards,
  priceWhatsAppPoint,
} from "../../config/whatsappPricingConfig.js";
const cards = parseWhatsAppRateCards(DEFAULT_WHATSAPP_RATE_CARDS).cards;
const point = {
  date: "2026-12-13",
  country: "PL",
  volume: 2,
  pricing_category: "UTILITY",
  pricing_type: "REGULAR",
  tier: "0:100000",
};
it("validates the full primary-source default rate card and regional mapping", () => {
  expect(cards[0].markets).toHaveLength(47);
  expect(priceWhatsAppPoint(point, cards)).toMatchObject({
    eur: 0.0202,
    market: "Poland",
  });
  expect(priceWhatsAppPoint({ ...point, country: "GB" }, cards).eur).toBe(
    0.0364,
  );
  expect(
    priceWhatsAppPoint({ ...point, country: "AU", tier: "0:150000" }, cards)
      .market,
  ).toBe("Rest of Asia Pacific");
});
it("uses the reported discounted tier, not the filtered report volume", () => {
  const tier = cards[0].markets.find((m) => m.name === "Poland")!.tiers
    .UTILITY[1];
  expect(
    priceWhatsAppPoint(
      { ...point, tier: `${tier.fromInclusive}:${tier.toInclusive}` },
      cards,
    ).eur,
  ).toBe(tier.rate * 2);
  expect(
    priceWhatsAppPoint({ ...point, tier: "0:9999" }, cards).eur,
  ).toBeNull();
});
it("keeps free messages zero and unknown categories, billing and dates unpriced", () => {
  expect(
    priceWhatsAppPoint(
      { ...point, pricing_type: "FREE_CUSTOMER_SERVICE", country: undefined },
      cards,
    ).eur,
  ).toBe(0);
  for (const patch of [
    { date: "2027-01-01" },
    { date: "2026-09-30" },
    { country: undefined },
    { country: "XX" },
    { pricing_category: "META_BUSINESS_AGENT" },
    { pricing_type: undefined },
    { volume: -1 },
  ])
    expect(priceWhatsAppPoint({ ...point, ...patch }, cards).eur).toBeNull();
  expect(priceWhatsAppPoint({ ...point, tier: undefined }, cards).basis).toBe(
    "list rate; tier unavailable",
  );
});
it("rejects overlapping historical cards, invalid rates, duplicate countries and overlapping tiers", () => {
  expect(() =>
    parseWhatsAppRateCards({ cards: [cards[0], cards[0]] }),
  ).toThrow();
  const mutate = (change: (card: (typeof cards)[number]) => void) => {
    const copy = JSON.parse(JSON.stringify(cards[0]));
    change(copy);
    expect(() => parseWhatsAppRateCards({ cards: [copy] })).toThrow();
  };
  mutate((c) => {
    c.markets[0].rates.UTILITY = -1;
  });
  mutate((c) => {
    c.markets[1].countries.push(c.markets[0].countries[0]);
  });
  mutate((c) => {
    c.markets[0].tiers.UTILITY[1].fromInclusive = 1;
  });
});

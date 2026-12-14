import { DEFAULT_WHATSAPP_RATE_CARDS } from "./whatsappRateCardDefaults.js";

export const WHATSAPP_RATE_CARDS_KEY = "MESSAGE_CENTER_WHATSAPP_RATE_CARDS";
type Tier = { fromInclusive: number; toInclusive: number | null; rate: number };
export type WhatsAppRateCard = {
  from: string;
  through: string;
  currency: "EUR";
  source: string;
  verifiedOn: string;
  markets: {
    name: string;
    countries: string[];
    rates: Record<string, number>;
    tiers: Record<string, Tier[]>;
  }[];
};
const categories = new Set([
  "MARKETING",
  "UTILITY",
  "AUTHENTICATION",
  "AUTHENTICATION_INTERNATIONAL",
  "SERVICE",
]);
const date = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const amount = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= 100;

export function parseWhatsAppRateCards(raw: unknown): {
  cards: WhatsAppRateCard[];
} {
  const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  const fail = (): never => {
    throw new Error(
      "WhatsApp rates need non-overlapping dated EUR cards, unique countries/markets, non-negative rates and ordered, non-overlapping inclusive tiers.",
    );
  };
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray(parsed.cards) ||
    parsed.cards.length > 40
  )
    return fail();
  const cards = parsed.cards as WhatsAppRateCard[];
  let previousEnd = "";
  for (const card of cards) {
    if (
      !card ||
      !date(card.from) ||
      !date(card.through) ||
      card.from > card.through ||
      card.from <= previousEnd ||
      card.currency !== "EUR" ||
      !date(card.verifiedOn) ||
      typeof card.source !== "string" ||
      !/^https:\/\//.test(card.source) ||
      !Array.isArray(card.markets) ||
      card.markets.length > 300
    )
      return fail();
    previousEnd = card.through;
    const countries = new Set<string>(),
      markets = new Set<string>();
    for (const market of card.markets) {
      if (
        !market ||
        typeof market.name !== "string" ||
        !market.name.trim() ||
        markets.has(market.name) ||
        !Array.isArray(market.countries) ||
        !market.rates ||
        typeof market.rates !== "object" ||
        !market.tiers ||
        typeof market.tiers !== "object"
      )
        return fail();
      markets.add(market.name);
      for (const country of market.countries) {
        if (
          typeof country !== "string" ||
          !/^[A-Z]{2}$/.test(country) ||
          countries.has(country)
        )
          return fail();
        countries.add(country);
      }
      for (const [category, rate] of Object.entries(market.rates))
        if (!categories.has(category) || !amount(rate)) return fail();
      for (const [category, tiers] of Object.entries(market.tiers)) {
        if (
          ![
            "UTILITY",
            "AUTHENTICATION",
            "AUTHENTICATION_INTERNATIONAL",
          ].includes(category) ||
          !Array.isArray(tiers) ||
          tiers.length > 30
        )
          return fail();
        let last = -1;
        for (const tier of tiers) {
          if (
            !tier ||
            !Number.isSafeInteger(tier.fromInclusive) ||
            tier.fromInclusive <= last ||
            !amount(tier.rate) ||
            (tier.toInclusive !== null &&
              (!Number.isSafeInteger(tier.toInclusive) ||
                tier.toInclusive < tier.fromInclusive))
          )
            return fail();
          last = tier.toInclusive ?? Infinity;
        }
      }
    }
  }
  return { cards };
}
export { DEFAULT_WHATSAPP_RATE_CARDS };

export function priceWhatsAppPoint(
  point: {
    date: string;
    country?: string;
    pricing_category?: string;
    pricing_type?: string;
    tier?: string;
    volume: number;
  },
  cards: WhatsAppRateCard[],
) {
  const missing = (reason: string) => ({
    eur: null,
    unitRate: null,
    market: null,
    cardFrom: null,
    source: null,
    basis: null,
    reason,
  });
  if (!Number.isSafeInteger(point.volume) || point.volume < 0)
    return missing("Invalid delivered volume");
  if (point.pricing_type?.startsWith("FREE_"))
    return {
      eur: 0,
      unitRate: 0,
      market: null,
      cardFrom: null,
      source: "Meta pricing classification",
      basis: "free",
      reason: null,
    };
  if (point.pricing_type !== "REGULAR")
    return missing("Unclassified billing type");
  const card = cards.find(
    (c) => c.from <= point.date && c.through >= point.date,
  );
  if (!card) return missing("No rate card for this date");
  const country = point.country?.toUpperCase();
  if (
    !country ||
    !/^[A-Z]{2}$/.test(country) ||
    country === "ZZ" ||
    new Intl.DisplayNames(["en"], { type: "region" }).of(country) === country
  )
    return missing("Unknown recipient market");
  const market =
    card.markets.find((m) => m.countries.includes(country)) ??
    card.markets.find((m) => m.name === "Other");
  const category = point.pricing_category?.toUpperCase() ?? "";
  if (!market || !categories.has(category) || market.rates[category] == null)
    return missing("No rate for this market/category");
  let rate = market.rates[category],
    basis = "list";
  const tiers = market.tiers[category];
  if (tiers?.length && point.tier) {
    const match = /^(\d+):(?:(\d+)|MAX|INF|INFINITY)$/i.exec(point.tier);
    const tier =
      match &&
      tiers.find(
        (t) =>
          t.fromInclusive === Number(match[1]) &&
          t.toInclusive === (match[2] ? Number(match[2]) : null),
      );
    if (!tier) return missing("Reported tier does not match the rate card");
    rate = tier.rate;
    basis = "reported tier";
  } else if (tiers?.length) basis = "list rate; tier unavailable";
  return {
    eur: Number((rate * point.volume).toFixed(10)),
    unitRate: rate,
    market: market.name,
    cardFrom: card.from,
    source: card.source,
    basis,
    reason: null,
  };
}

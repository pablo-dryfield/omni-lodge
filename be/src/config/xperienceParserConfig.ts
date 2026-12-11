export const XPERIENCE_RESALE_SENDERS_KEY = "XPERIENCEPOLAND_RESALE_SENDERS";
export const DEFAULT_XPERIENCE_RESALE_SENDERS = [
  "noreply@pubcrawlkrakow.pl",
  "friends@pubcrawl.pl",
];
export function parseXperienceResaleSenders(value: unknown): string[] {
  const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
  if (
    !Array.isArray(parsed) ||
    parsed.length > 50 ||
    parsed.some(
      (v) =>
        typeof v !== "string" ||
        !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v),
    )
  )
    throw new Error(
      "Use a JSON array of up to 50 exact sender email addresses.",
    );
  return [...new Set(parsed.map((v) => String(v).toLowerCase()))];
}

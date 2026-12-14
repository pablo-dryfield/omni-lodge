import axios from "axios";
import dayjs from "dayjs";
import { getConfigValue } from "../configService.js";
import { rows } from "./store.js";

export type WhatsAppFxQuote = {
  rate: number;
  effectiveAt: string;
  source: string;
  table: string;
};
type NbpRate = { mid: number; effectiveDate: string; no: string };
/** Reporting-only quotes: never changes the finance currency-exchange ledger. */
export async function whatsappCostFx(
  dates: string[],
): Promise<Map<string, WhatsAppFxQuote>> {
  const result = new Map<string, WhatsAppFxQuote>();
  const sorted = [...new Set(dates)].sort();
  if (!sorted.length) return result;
  const base = String(
    getConfigValue("MESSAGE_CENTER_WHATSAPP_NBP_URL") ??
      "https://api.nbp.pl/api/exchangerates/rates/a",
  );
  const url = new URL(base);
  if (
    url.protocol !== "https:" ||
    url.hostname !== "api.nbp.pl" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return result;
  // NBP permits at most 93 days per request; 86 days plus a seven-day holiday lookback.
  for (
    let first = sorted[0];
    first <= sorted[sorted.length - 1];
    first = dayjs(first).add(86, "day").format("YYYY-MM-DD")
  ) {
    const last = [
      dayjs(first).add(85, "day").format("YYYY-MM-DD"),
      sorted[sorted.length - 1],
    ].sort()[0];
    const from = dayjs(first).subtract(7, "day").format("YYYY-MM-DD");
    const key = `whatsapp-nbp-eur:${from}:${last}`;
    const [cached] = await rows<{
      payload: { rates: NbpRate[] };
      fetched_at: string;
    }>(
      "SELECT payload,fetched_at FROM message_center_whatsapp_report_cache WHERE cache_key=:key",
      { key },
    );
    let rates: NbpRate[] = cached?.payload?.rates ?? [];
    const expired =
      !cached || Date.now() - new Date(cached.fetched_at).getTime() > Number(getConfigValue('MESSAGE_CENTER_WHATSAPP_COST_CACHE_MINUTES') ?? 60) * 60000;
    if (expired) {
      try {
        const response = await axios.get(
          `${base.replace(/\/$/, "")}/EUR/${from}/${last}/?format=json`,
          {
            timeout: Number(
              getConfigValue("MESSAGE_CENTER_WHATSAPP_FX_TIMEOUT_MS") ?? 5000,
            ),
            maxRedirects: 0,
          },
        );
        const received = response.data?.rates;
        if (
          !Array.isArray(received) ||
          response.data?.code !== "EUR" ||
          !received.every(
            (r: NbpRate) =>
              Number.isFinite(r.mid) &&
              r.mid > 0 &&
              /^\d{4}-\d{2}-\d{2}$/.test(r.effectiveDate) &&
              r.effectiveDate >= from &&
              r.effectiveDate <= last &&
              typeof r.no === "string",
          )
        )
          continue;
        rates = received;
        await rows(
          "INSERT INTO message_center_whatsapp_report_cache(cache_key,payload,fetched_at) VALUES(:key,CAST(:payload AS jsonb),now()) ON CONFLICT(cache_key) DO UPDATE SET payload=EXCLUDED.payload,fetched_at=EXCLUDED.fetched_at RETURNING cache_key",
          { key, payload: JSON.stringify({ rates }) },
        );
      } catch {
        /* Last verified quotes remain usable only for their own dates. */
      }
    }
    for (const date of sorted.filter((d) => d >= first && d <= last)) {
      const rate = rates
        .filter(
          (r) =>
            r.effectiveDate <= date &&
            r.effectiveDate >=
              dayjs(date).subtract(7, "day").format("YYYY-MM-DD"),
        )
        .sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
      if (rate)
        result.set(date, {
          rate: rate.mid,
          effectiveAt: rate.effectiveDate,
          source: "NBP Table A",
          table: rate.no,
        });
    }
  }
  return result;
}

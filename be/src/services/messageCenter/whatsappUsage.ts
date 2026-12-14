import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";
import HttpError from "../../errors/HttpError.js";
import type { NormalizedWhatsAppStatusEvent } from "../../types/whatsapp.js";
import {
  getConfigValue,
  getConfigValueRaw,
  refreshConfigCacheKeys,
} from "../configService.js";
import { rows } from "./store.js";
import { payloadHash } from "./policy.js";
import { whatsappConnection } from "./whatsapp.js";
import { WhatsAppMetaGraphError } from "../whatsappMetaGraphClient.js";
import { DEFAULT_WHATSAPP_RATE_CARDS, parseWhatsAppRateCards, priceWhatsAppPoint, WHATSAPP_RATE_CARDS_KEY } from '../../config/whatsappPricingConfig.js';
import { whatsappCostFx } from './whatsappCostFx.js';
dayjs.extend(utc);
dayjs.extend(timezone);
export async function recordWhatsAppUsage(
  event: NormalizedWhatsAppStatusEvent,
) {
  if (!["delivered", "read"].includes(event.status)) return;
  const p = event.pricing;
  await rows(
    `INSERT INTO message_center_whatsapp_usage(phone_number_id,provider_message_id,delivered_at,pricing_at,category,billable,pricing_type,pricing_subtype,pricing_model)
 VALUES(:phone,:message,:at,:priced,:category,:billable,:type,:subtype,:model)
 ON CONFLICT(phone_number_id,provider_message_id) DO UPDATE SET delivered_at=LEAST(message_center_whatsapp_usage.delivered_at,EXCLUDED.delivered_at),
 pricing_at=GREATEST(message_center_whatsapp_usage.pricing_at,EXCLUDED.pricing_at),
 category=CASE WHEN EXCLUDED.pricing_at>=COALESCE(message_center_whatsapp_usage.pricing_at,EXCLUDED.pricing_at) THEN COALESCE(EXCLUDED.category,message_center_whatsapp_usage.category) ELSE message_center_whatsapp_usage.category END,
 billable=CASE WHEN EXCLUDED.pricing_at>=COALESCE(message_center_whatsapp_usage.pricing_at,EXCLUDED.pricing_at) THEN COALESCE(EXCLUDED.billable,message_center_whatsapp_usage.billable) ELSE message_center_whatsapp_usage.billable END,
 pricing_type=CASE WHEN EXCLUDED.pricing_at>=COALESCE(message_center_whatsapp_usage.pricing_at,EXCLUDED.pricing_at) THEN COALESCE(EXCLUDED.pricing_type,message_center_whatsapp_usage.pricing_type) ELSE message_center_whatsapp_usage.pricing_type END,pricing_subtype=CASE WHEN EXCLUDED.pricing_at>=COALESCE(message_center_whatsapp_usage.pricing_at,EXCLUDED.pricing_at) THEN COALESCE(EXCLUDED.pricing_subtype,message_center_whatsapp_usage.pricing_subtype) ELSE message_center_whatsapp_usage.pricing_subtype END,pricing_model=CASE WHEN EXCLUDED.pricing_at>=COALESCE(message_center_whatsapp_usage.pricing_at,EXCLUDED.pricing_at) THEN COALESCE(EXCLUDED.pricing_model,message_center_whatsapp_usage.pricing_model) ELSE message_center_whatsapp_usage.pricing_model END,updated_at=now() RETURNING provider_message_id`,
    {
      phone: event.phoneNumberId,
      message: event.messageId,
      at: event.timestamp,
      priced: p ? event.timestamp : null,
      category: p?.category ?? null,
      billable: p?.billable ?? null,
      type: p?.type ?? null,
      subtype: p?.subtype ?? null,
      model: p?.model ?? null,
    },
  );
}
export function whatsappReportPeriod(start: unknown, end: unknown) {
  const first = String(
      start ??
        dayjs().tz("Europe/Warsaw").startOf("month").format("YYYY-MM-DD"),
    ),
    last = String(end ?? dayjs().tz("Europe/Warsaw").format("YYYY-MM-DD"));
  for (const value of [first, last])
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      dayjs(value).format("YYYY-MM-DD") !== value
    )
      throw new HttpError(400, "Choose valid report dates.");
  const begin = dayjs.tz(`${first}T00:00:00`, "Europe/Warsaw"),
    finish = dayjs.tz(
      `${dayjs(last).add(1, "day").format("YYYY-MM-DD")}T00:00:00`,
      "Europe/Warsaw",
    );
  if (last > dayjs().tz("Europe/Warsaw").format("YYYY-MM-DD"))
    throw new HttpError(
      400,
      "WhatsApp usage reports cannot include future dates.",
    );
  if (
    first < dayjs().tz("Europe/Warsaw").subtract(1, "year").format("YYYY-MM-DD")
  )
    throw new HttpError(
      400,
      "Meta retains pricing analytics for up to one year. Choose a more recent period.",
    );
  if (first > last || finish.diff(begin, "day") > 366)
    throw new HttpError(400, "Choose an ordered period of up to one year.");
  return {
    startDate: first,
    endDate: last,
    start: begin.unix(),
    end: finish.unix(),
  };
}
type PricingPoint = {
  start: number;
  end: number;
  phone_number?: string;
  country?: string;
  pricing_category?: string;
  pricing_type?: string;
  tier?: string;
  volume: number;
  cost?: number;
};
type PricingData = {
  costError?:string|null;
  currency: string;
  phoneNumber: string;
  points: PricingPoint[];
};
export async function whatsappUsageReport(
  start: unknown,
  end: unknown,
  force = false,
) {
  const period = whatsappReportPeriod(start, end);
  await refreshConfigCacheKeys([
    "MESSAGE_CENTER_WHATSAPP_COST_CACHE_MINUTES",
    WHATSAPP_RATE_CARDS_KEY,
    'MESSAGE_CENTER_WHATSAPP_NBP_URL',
    'MESSAGE_CENTER_WHATSAPP_FX_TIMEOUT_MS',
    "WHATSAPP_WABA_ID",
    "WHATSAPP_PHONE_NUMBER_ID",
    "WHATSAPP_META_GRAPH_API_VERSION",
  ]);
  const phone = String(getConfigValueRaw("WHATSAPP_PHONE_NUMBER_ID") ?? ""),
    waba = String(getConfigValueRaw("WHATSAPP_WABA_ID") ?? "");
  const key = payloadHash({
    phone,
    waba,
    ...period,
    version: getConfigValueRaw("WHATSAPP_META_GRAPH_API_VERSION"),
  });
  const [cached] = await rows<{ payload: PricingData; fetched_at: string }>(
    "SELECT * FROM message_center_whatsapp_report_cache WHERE cache_key=:key",
    { key },
  );
  let data = cached?.payload,
    fetchedAt = cached?.fetched_at,
    error: string | null = null,
    source = cached ? "cached" : "unavailable";
  if (
    force ||
    !cached ||
    Date.now() - new Date(cached.fetched_at).getTime() >
      Number(
        getConfigValue("MESSAGE_CENTER_WHATSAPP_COST_CACHE_MINUTES") ?? 60,
      ) *
        60000
  ) {
    try {
      const c = await whatsappConnection();
      const response = await c.client.getPricingAnalytics(
        c.token,
        waba,
        c.phone,
        period.start,
        period.end,
      );
      data = response as PricingData;
      fetchedAt = new Date().toISOString();
      source = "meta";
      await rows(
        "INSERT INTO message_center_whatsapp_report_cache(cache_key,payload,fetched_at) VALUES(:key,CAST(:payload AS jsonb),:at) ON CONFLICT(cache_key) DO UPDATE SET payload=EXCLUDED.payload,fetched_at=EXCLUDED.fetched_at RETURNING cache_key",
        { key, payload: JSON.stringify(data), at: fetchedAt },
      );
    } catch (e) {
      error =
        e instanceof WhatsAppMetaGraphError
          ? `Meta pricing analytics unavailable (${e.safeCode}).${e.safeCode.includes("_10_") ? " The connected Meta app needs permission to read pricing analytics. Check its WhatsApp Business Management access and WABA assignment in Meta." : ""}`
          : e instanceof HttpError
            ? e.message
            : "Meta pricing analytics are currently unavailable.";
      source = cached ? "stale" : "unavailable";
    }
  }
  if(data?.costError)error=`Meta provides message counts but withholds cost amounts (${data.costError}). Check pricing access with Meta or the billing provider.`;
  const rateCards = parseWhatsAppRateCards(getConfigValue(WHATSAPP_RATE_CARDS_KEY) ?? DEFAULT_WHATSAPP_RATE_CARDS).cards;
  const reportDates = (data?.points ?? []).map(p => dayjs.unix(p.start).tz('Europe/Warsaw').format('YYYY-MM-DD'));
  const estimatedFx = await whatsappCostFx(reportDates);
  const fx = new Map<
    string,
    { rate: number; effectiveAt: string; source: string | null } | null
  >();
  const points = [];
  for (const point of data?.points ?? []) {
    const date = dayjs
      .unix(point.start)
      .tz("Europe/Warsaw")
      .format("YYYY-MM-DD");
    if (!fx.has(date)) {
      if (data?.currency === "PLN")
        fx.set(date, { rate: 1, effectiveAt: date, source: "PLN" });
      else if (data?.currency === 'EUR') fx.set(date, estimatedFx.get(date) ?? null);
      else {
        const [rate] = await rows<{
          exchange_rate_to_pln: string;
          effective_at: string;
          source: string | null;
        }>(
          "SELECT exchange_rate_to_pln,effective_at,source FROM currency_exchange_rates WHERE currency_code=:currency AND effective_at<=CAST(:at AS timestamptz) ORDER BY effective_at DESC,id DESC LIMIT 1",
          { currency: data?.currency ?? "", at: new Date(point.end * 1000) },
        );
        fx.set(
          date,
          rate
            ? {
                rate: Number(rate.exchange_rate_to_pln),
                effectiveAt: rate.effective_at,
                source: rate.source,
              }
            : null,
        );
      }
    }
    const conversion = fx.get(date),
      cost = data?.costError ? null : point.cost ?? null;
    const priced = priceWhatsAppPoint({ ...point, date }, rateCards);
    const quote = estimatedFx.get(date) ?? null;
    const estimate = { ...priced, fx: quote, pln: priced.eur === 0 ? 0 : priced.eur != null && quote ? Number((priced.eur * quote.rate).toFixed(10)) : null };
    points.push({
      ...point,
      date,
      cost,
      pln:
        cost === 0
          ? 0
          : cost !== null && conversion
            ? cost * conversion.rate
            : null,
      fx: conversion,
      estimate,
    });
  }
  const local = await rows<{
    label: string;
    category: string | null;
    delivered: number;
    billable: number;
    free: number;
    unknown: number;
  }>(
    `SELECT COALESCE(t.template_name,c.name,'Other API messages') label,u.category,
 count(*)::integer delivered,count(*) FILTER(WHERE u.billable=true)::integer billable,count(*) FILTER(WHERE u.billable=false)::integer free,count(*) FILTER(WHERE u.billable IS NULL)::integer unknown
 FROM message_center_whatsapp_usage u
 LEFT JOIN LATERAL(SELECT template_name FROM whatsapp_template_sends WHERE provider_message_id=u.provider_message_id ORDER BY id DESC LIMIT 1)t ON true
 LEFT JOIN LATERAL(SELECT p.name FROM message_center_recipients r JOIN message_center_campaigns p ON p.id=r.campaign_id WHERE r.provider_message_id=u.provider_message_id ORDER BY p.created_at DESC LIMIT 1)c ON true
 WHERE u.phone_number_id=:phone AND u.delivered_at>=to_timestamp(:start) AND u.delivered_at<to_timestamp(:end) GROUP BY 1,2 ORDER BY count(*) DESC`,
    { phone, start: period.start, end: period.end },
  );
  const missingCost = data?.costError ? Math.max(1,points.length) : points.filter((p) => p.cost === null).length,
    missingFx = points.filter((p) => p.pln === null).length;
  return {
    ...period,
    timeZone: "Europe/Warsaw",
    source,
    available: !!data,
    fetchedAt: fetchedAt ?? null,
    error,
    currency: data?.currency ?? null,
    approximate: true,
    costAvailable:!!data&&!missingCost,
    estimation: { currency: 'EUR', rateCards: rateCards.map(c => ({ from: c.from, through: c.through, source: c.source, verifiedOn: c.verifiedOn })), excludes: 'Taxes, provider fees and invoice adjustments' },
    points,
    local,
    totals: {
      delivered: data ? points.reduce((s, p) => s + p.volume, 0) : null,
      billable: data
        ? points
            .filter((p) => p.pricing_type === "REGULAR")
            .reduce((s, p) => s + p.volume, 0)
        : null,
      free: data
        ? points
            .filter((p) => p.pricing_type?.startsWith("FREE"))
            .reduce((s, p) => s + p.volume, 0)
        : null,
      cost:
        data && !missingCost
          ? points.reduce((s, p) => s + (p.cost ?? 0), 0)
          : null,
      pln:
        data && !missingCost && !missingFx
          ? points.reduce((s, p) => s + (p.pln ?? 0), 0)
          : null,
      missingCost,
      missingFx,
      estimatedPln: data && points.every(p => p.estimate.pln !== null) ? points.reduce((s,p) => s + (p.estimate.pln ?? 0), 0) : null,
      pricedMessages: points.filter(p => p.estimate.pln !== null).reduce((s,p) => s + p.volume, 0),
      unpricedMessages: points.filter(p => p.estimate.pln === null).reduce((s,p) => s + p.volume, 0),
    },
  };
}

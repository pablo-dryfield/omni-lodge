export const candidateSelect = `SELECT b.id,b.created_at,b.utm_source,b.utm_medium,b.utm_campaign,b.utm_term,b.utm_content,b.google_ads_ad_id,
  o.attribution, c.status AS reconciliation_status,c.attempts,c.checked_at,c.message,c.missing_fields,c.next_attempt_at
  FROM bookings b LEFT JOIN storefront_orders o ON b.platform='omnilodge' AND b.platform_order_id=o.public_id::text
  LEFT JOIN booking_attribution_checks c ON c.booking_id=b.id`;
export const candidateWhere = `b.created_at >= :started AND b.created_at >= now()-(:lookback * interval '1 day')
  AND (o.attribution->>'capturedAt' IS NULL OR o.attribution->>'capturedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' OR o.attribution->>'capturedAt' >= :started)
  AND (nullif(btrim(b.google_ads_ad_id),'') IS NOT NULL OR nullif(btrim(o.attribution->>'ad_id'),'') IS NOT NULL
    OR nullif(btrim(o.attribution->>'gclid'),'') IS NOT NULL OR nullif(btrim(o.attribution->>'gbraid'),'') IS NOT NULL OR nullif(btrim(o.attribution->>'wbraid'),'') IS NOT NULL)
  AND (nullif(btrim(b.utm_source),'') IS NULL OR nullif(btrim(b.utm_medium),'') IS NULL OR nullif(btrim(b.utm_campaign),'') IS NULL OR nullif(btrim(b.utm_term),'') IS NULL)
  AND COALESCE(c.status,'pending') <> 'complete'`;

// Sequelize named replacements require a token boundary before the colon.
export const pendingCandidatesQuery = `${candidateSelect} WHERE ${candidateWhere}
  AND COALESCE(c.attempts,0) < :attempts AND (c.next_attempt_at IS NULL OR c.next_attempt_at<=now())
  ORDER BY COALESCE(c.attempts,0),b.id LIMIT :batch`;

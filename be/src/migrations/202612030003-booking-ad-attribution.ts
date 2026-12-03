import type { QueryInterface } from 'sequelize';

type Params = { context: QueryInterface };

export async function up({ context }: Params): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query(`ALTER TABLE bookings
      ADD COLUMN IF NOT EXISTS utm_term varchar(512),
      ADD COLUMN IF NOT EXISTS utm_content varchar(255),
      ADD COLUMN IF NOT EXISTS google_ads_ad_id varchar(20)`, { transaction });
    // Order public IDs are immutable exact links. Never join customer names or
    // infer attribution from campaign names, email addresses, or current ads.
    for (const [column, key, length] of [['utm_term', 'utm_term', 512], ['utm_content', 'utm_content', 255]] as const) {
      await context.sequelize.query(`UPDATE bookings b
        SET ${column} = left(btrim(o.attribution->>'${key}'), ${length})
        FROM storefront_orders o
        WHERE b.platform = 'omnilodge' AND b.platform_order_id = o.public_id::text
          AND nullif(btrim(b.${column}), '') IS NULL
          AND jsonb_typeof(o.attribution->'${key}') = 'string'
          AND nullif(btrim(o.attribution->>'${key}'), '') IS NOT NULL
          AND o.attribution->>'${key}' !~ '[{}]'`, { transaction });
    }
    await context.sequelize.query(`UPDATE bookings b SET google_ads_ad_id = o.ad_id
      FROM (SELECT public_id, COALESCE(
        CASE WHEN jsonb_typeof(attribution->'ad_id')='string' AND btrim(attribution->>'ad_id') ~ '^[0-9]{1,20}$'
          THEN btrim(attribution->>'ad_id') END,
        CASE WHEN lower(btrim(attribution->>'utm_source'))='google ads'
          AND jsonb_typeof(attribution->'utm_content')='string' AND btrim(attribution->>'utm_content') ~ '^[0-9]{1,20}$'
          THEN btrim(attribution->>'utm_content') END) AS ad_id FROM storefront_orders) o
      WHERE b.platform='omnilodge' AND b.platform_order_id=o.public_id::text
        AND b.google_ads_ad_id IS NULL AND o.ad_id IS NOT NULL`, { transaction });
    await context.sequelize.query(`UPDATE bookings SET google_ads_ad_id=utm_content
      WHERE google_ads_ad_id IS NULL AND lower(btrim(utm_source))='google ads'
        AND utm_content ~ '^[0-9]{1,20}$'`, { transaction });
  });
}

export async function down({ context }: Params): Promise<void> {
  await context.sequelize.query('ALTER TABLE bookings DROP COLUMN IF EXISTS utm_term, DROP COLUMN IF EXISTS utm_content, DROP COLUMN IF EXISTS google_ads_ad_id');
}

export async function verify({ context }: Params): Promise<{ ok: boolean; details: unknown }> {
  const [rows] = await context.sequelize.query(`SELECT count(*)::int AS columns
    FROM pg_attribute WHERE attrelid = 'bookings'::regclass
      AND attname IN ('utm_term', 'utm_content', 'google_ads_ad_id') AND NOT attisdropped`);
  return { ok: (rows as Array<{ columns: number }>)[0]?.columns === 3, details: rows };
}

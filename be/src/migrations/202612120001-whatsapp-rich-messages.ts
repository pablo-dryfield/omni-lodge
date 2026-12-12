import type { QueryInterface } from "sequelize";
export async function up({ context: q }: { context: QueryInterface }) {
  await q.sequelize.transaction(async (transaction) => {
    await q.sequelize.query(
      `
   ALTER TABLE whatsapp_templates ADD COLUMN delivery_config jsonb NOT NULL DEFAULT '{}'::jsonb;
   ALTER TABLE bookings ADD COLUMN pickup_location_source varchar(32);
   CREATE TABLE message_center_media (
    id uuid PRIMARY KEY, cache_key varchar(128) UNIQUE, created_by integer NOT NULL REFERENCES users(id),
    storage_encrypted jsonb NOT NULL, provider_encrypted jsonb,
    created_at timestamptz NOT NULL DEFAULT now(), last_used_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE TABLE message_center_whatsapp_report_cache (
    cache_key varchar(64) PRIMARY KEY, payload jsonb NOT NULL,
    fetched_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE TABLE message_center_whatsapp_usage (
    phone_number_id varchar(64) NOT NULL, provider_message_id varchar(256) NOT NULL,
    delivered_at timestamptz, pricing_at timestamptz, category varchar(64),
    billable boolean, pricing_type varchar(64), pricing_subtype varchar(64), pricing_model varchar(64),
    created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(phone_number_id,provider_message_id)
   );
   CREATE INDEX message_center_whatsapp_usage_date ON message_center_whatsapp_usage(phone_number_id,delivered_at);
   WITH changed AS (
    UPDATE bookings b SET pickup_location=left(concat_ws(' — ',NULLIF(btrim(p.storefront_config#>>'{content,meetingPoint,name}'),''),NULLIF(btrim(p.storefront_config#>>'{content,meetingPoint,address}'),'')),512),pickup_location_source='product_meeting_point',updated_at=now()
    FROM products p WHERE p.id=b.product_id AND NULLIF(btrim(b.pickup_location),'') IS NULL
    AND (b.experience_date>=(now() AT TIME ZONE 'Europe/Warsaw')::date OR b.experience_start_at>=now())
    AND NULLIF(btrim(concat_ws(' ',p.storefront_config#>>'{content,meetingPoint,name}',p.storefront_config#>>'{content,meetingPoint,address}')),'') IS NOT NULL
    RETURNING b.id,b.product_id
   ) INSERT INTO audit_logs(actor_id,action,entity,entity_id,meta_json,created_at)
   SELECT NULL,'booking.pickup.defaulted','booking',id::text,jsonb_build_object('source','product_meeting_point','productId',product_id,'migration','202612120001'),now() FROM changed;
  `,
      { transaction },
    );
  });
}
export async function down({ context: q }: { context: QueryInterface }) {
  await q.sequelize.transaction(async (transaction) => {
    const [used] = await q.sequelize.query(
      `SELECT cache_key AS id FROM message_center_whatsapp_report_cache UNION ALL SELECT provider_message_id AS id FROM message_center_whatsapp_usage UNION ALL SELECT id::text FROM message_center_media UNION ALL SELECT id::text FROM whatsapp_templates WHERE delivery_config<>'{}'::jsonb UNION ALL SELECT id::text FROM bookings WHERE pickup_location_source IS NOT NULL LIMIT 1`,
      { transaction },
    );
    if (used.length)
      throw new Error(
        "Preserve media, template delivery settings and pickup provenance before rollback.",
      );
    await q.sequelize.query(
      "DROP TABLE message_center_whatsapp_usage; DROP TABLE message_center_whatsapp_report_cache; DROP TABLE message_center_media; ALTER TABLE whatsapp_templates DROP COLUMN delivery_config; ALTER TABLE bookings DROP COLUMN pickup_location_source;",
      { transaction },
    );
  });
}

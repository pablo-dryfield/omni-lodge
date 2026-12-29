import type { QueryInterface } from 'sequelize';

export async function up({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`
      ALTER TABLE message_center_conversations DROP CONSTRAINT message_center_conversations_channel_check;
      ALTER TABLE message_center_conversations ADD CONSTRAINT message_center_conversations_channel_check
        CHECK(channel IN('email','whatsapp','messenger','instagram'));
      ALTER TABLE message_center_conversations ADD COLUMN provider_state jsonb NOT NULL DEFAULT '{}';
      CREATE TABLE message_center_meta_receipts (
        event_id varchar(64) PRIMARY KEY, disposition varchar(16) NOT NULL CHECK(disposition IN('processed','ignored')),
        processed_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX message_center_meta_receipts_age ON message_center_meta_receipts(processed_at);
      CREATE TABLE message_center_meta_outbox (
        id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES message_center_conversations(id) ON DELETE CASCADE,
        actor_id integer NOT NULL REFERENCES users(id), operation_id varchar(36) UNIQUE REFERENCES meta_api_operations(id) ON DELETE SET NULL,
        content_hash varchar(64) NOT NULL, content_encrypted jsonb NOT NULL,
        reply_to varchar(256), provider_message_id varchar(256),
        reviewed_at timestamptz, reviewed_by integer REFERENCES users(id), review_reason varchar(500),
        last_error varchar(500),
        status varchar(16) NOT NULL DEFAULT 'prepared' CHECK(status IN('prepared','sending','sent','failed','unknown','expired')),
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX message_center_meta_outbox_conversation ON message_center_meta_outbox(conversation_id,created_at DESC,id);
      CREATE TABLE message_center_meta_media (
        id uuid PRIMARY KEY, channel varchar(16) NOT NULL CHECK(channel IN('messenger','instagram')),
        account_key varchar(80) NOT NULL, actor_id integer NOT NULL REFERENCES users(id),
        attachment_id varchar(256) NOT NULL, media_type varchar(16) NOT NULL CHECK(media_type IN('image','video','audio','file')),
        filename varchar(256) NOT NULL, content_type varchar(120) NOT NULL, bytes integer NOT NULL CHECK(bytes>0),
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX message_center_meta_media_account ON message_center_meta_media(channel,account_key,created_at);
      CREATE TABLE message_center_meta_booking_links (
        conversation_id uuid NOT NULL REFERENCES message_center_conversations(id) ON DELETE CASCADE,
        booking_id bigint NOT NULL REFERENCES bookings(id), actor_id integer NOT NULL REFERENCES users(id),
        evidence_message_id uuid REFERENCES message_center_messages(id) ON DELETE SET NULL,
        evidence_hash varchar(64) NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY(conversation_id,booking_id)
      );
    `,{transaction});
  });
}
export async function down({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const [rows]=await q.sequelize.query(`SELECT 1 FROM message_center_conversations WHERE channel IN('messenger','instagram')
      UNION ALL SELECT 1 FROM message_center_meta_outbox UNION ALL SELECT 1 FROM message_center_meta_media
      UNION ALL SELECT 1 FROM message_center_meta_receipts UNION ALL SELECT 1 FROM message_center_meta_booking_links LIMIT 1`,{transaction});
    if((rows as unknown[]).length)throw new Error('Meta inbox history exists. Preserve it before rolling back its schema.');
    await q.sequelize.query(`DROP TABLE message_center_meta_booking_links; DROP TABLE message_center_meta_outbox; DROP TABLE message_center_meta_media; DROP TABLE message_center_meta_receipts;
      ALTER TABLE message_center_conversations DROP COLUMN provider_state;
      ALTER TABLE message_center_conversations DROP CONSTRAINT message_center_conversations_channel_check;
      ALTER TABLE message_center_conversations ADD CONSTRAINT message_center_conversations_channel_check CHECK(channel IN('email','whatsapp'));`,{transaction});
  });
}

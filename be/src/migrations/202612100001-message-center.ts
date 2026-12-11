import type { QueryInterface } from "sequelize";

export async function up({
  context: queryInterface,
}: {
  context: QueryInterface;
}): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    await queryInterface.sequelize.query(
      `
      CREATE TABLE message_center_groups (
        id uuid PRIMARY KEY, name varchar(120) NOT NULL, channel varchar(16) NOT NULL CHECK (channel IN ('email','whatsapp')),
        criteria jsonb NOT NULL, created_by integer NOT NULL REFERENCES users(id),
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE message_center_contact_preferences (
        channel varchar(16) NOT NULL CHECK(channel IN('email','whatsapp')), contact_key varchar(64) NOT NULL,
        opted_in_at timestamptz, opted_out_at timestamptz, updated_by integer REFERENCES users(id),
        updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(channel,contact_key)
      );
      CREATE TABLE message_center_conversations (
        id uuid PRIMARY KEY, channel varchar(16) NOT NULL CHECK (channel IN ('email','whatsapp')),
        account_key varchar(80) NOT NULL, provider_thread_id varchar(256) NOT NULL,
        contact_key varchar(64) NOT NULL, address_encrypted jsonb, display_name varchar(256), subject varchar(998),
        booking_ids integer[] NOT NULL DEFAULT '{}', last_message_at timestamptz NOT NULL,
        last_inbound_at timestamptz, last_outbound_at timestamptz, opted_in_at timestamptz, opted_out_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(channel,account_key,provider_thread_id)
      );
      CREATE INDEX message_center_conversations_list ON message_center_conversations(channel,account_key,last_message_at DESC,id);
      CREATE INDEX message_center_conversations_contact ON message_center_conversations(channel,account_key,contact_key);
      CREATE INDEX message_center_conversations_bookings ON message_center_conversations USING gin(booking_ids);
      CREATE TABLE message_center_messages (
        id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES message_center_conversations(id) ON DELETE CASCADE,
        provider_message_id varchar(256) NOT NULL, direction varchar(16) NOT NULL CHECK(direction IN ('inbound','outbound')),
        content_encrypted jsonb NOT NULL, context_provider_message_id varchar(256),
        delivery_status varchar(32), occurred_at timestamptz NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(conversation_id,provider_message_id)
      );
      CREATE INDEX message_center_messages_timeline ON message_center_messages(conversation_id,occurred_at,id);
      CREATE INDEX message_center_messages_provider ON message_center_messages(provider_message_id);
      CREATE TABLE message_center_reads (
        conversation_id uuid NOT NULL REFERENCES message_center_conversations(id) ON DELETE CASCADE,
        user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE, read_at timestamptz NOT NULL,
        PRIMARY KEY(conversation_id,user_id)
      );
      CREATE TABLE message_center_campaigns (
        id uuid PRIMARY KEY, name varchar(160) NOT NULL, channel varchar(16) NOT NULL CHECK(channel IN ('email','whatsapp')),
        account_key varchar(80) NOT NULL, kind varchar(16) NOT NULL CHECK(kind IN ('individual','broadcast')),
        group_id uuid REFERENCES message_center_groups(id) ON DELETE SET NULL, criteria jsonb NOT NULL,
        payload_encrypted jsonb NOT NULL, request_hash varchar(64) NOT NULL,
        status varchar(20) NOT NULL CHECK(status IN ('draft','queued','sending','paused','completed','cancelled')),
        created_by integer NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX message_center_campaigns_list ON message_center_campaigns(channel,created_at DESC,id);
      CREATE TABLE message_center_recipients (
        id uuid PRIMARY KEY, campaign_id uuid NOT NULL REFERENCES message_center_campaigns(id) ON DELETE CASCADE,
        contact_key varchar(64) NOT NULL, address_encrypted jsonb NOT NULL, display_name varchar(256),
        booking_ids integer[] NOT NULL DEFAULT '{}', conversation_id uuid REFERENCES message_center_conversations(id) ON DELETE SET NULL,
        status varchar(20) NOT NULL CHECK(status IN ('queued','sending','sent','delivered','read','failed','unknown','skipped','cancelled')),
        provider_message_id varchar(256), sent_at timestamptz, replied_at timestamptz, reply_match varchar(32),
        last_error varchar(500), claim_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(campaign_id,contact_key)
      );
      CREATE INDEX message_center_recipients_queue ON message_center_recipients(status,created_at,id);
      CREATE INDEX message_center_recipients_provider ON message_center_recipients(provider_message_id);
      CREATE INDEX message_center_recipients_contact ON message_center_recipients(contact_key,sent_at DESC);
      CREATE INDEX message_center_recipients_conversation ON message_center_recipients(conversation_id,sent_at DESC);
    `,
      { transaction },
    );
  });
}

export async function down({
  context: queryInterface,
}: {
  context: QueryInterface;
}): Promise<void> {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const [rows] = await queryInterface.sequelize.query(
      "SELECT 1 FROM message_center_campaigns UNION ALL SELECT 1 FROM message_center_conversations UNION ALL SELECT 1 FROM message_center_groups UNION ALL SELECT 1 FROM message_center_contact_preferences LIMIT 1",
      { transaction },
    );
    if ((rows as unknown[]).length)
      throw new Error(
        "Message Center has dispatch history. Preserve it before rolling back its schema.",
      );
    await queryInterface.sequelize.query(
      `DROP TABLE message_center_recipients; DROP TABLE message_center_campaigns;
      DROP TABLE message_center_reads; DROP TABLE message_center_messages; DROP TABLE message_center_conversations; DROP TABLE message_center_groups; DROP TABLE message_center_contact_preferences;`,
      { transaction },
    );
  });
}

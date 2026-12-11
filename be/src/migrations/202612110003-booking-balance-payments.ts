import type { QueryInterface } from "sequelize";

export async function up({
  context: q,
}: {
  context: QueryInterface;
}): Promise<void> {
  await q.sequelize.transaction(async (transaction) => {
    await q.sequelize.query(
      `
      CREATE TABLE booking_balance_collections (
        id uuid PRIMARY KEY,
        booking_id bigint NOT NULL REFERENCES bookings(id),
        counter_id integer REFERENCES counters(id),
        kind varchar(24) NOT NULL CHECK(kind IN('card','cash','linked_booking')),
        status varchar(24) NOT NULL CHECK(status IN('creating','pending','paid','expired','cancelled','unknown','refunded')),
        amount numeric(12,2) NOT NULL CHECK(amount>0),
        fee_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK(fee_amount>=0),
        currency varchar(3) NOT NULL,
        guest_quantity integer NOT NULL CHECK(guest_quantity>0),
        attendance_end integer,
        request_hash varchar(64) NOT NULL,
        checkout_session_id varchar(255) UNIQUE,
        checkout_url text,
        payment_intent_id varchar(255) UNIQUE,
        charge_id varchar(255) UNIQUE,
        linked_booking_id bigint UNIQUE REFERENCES bookings(id),
        stripe_mode varchar(8) CHECK(stripe_mode IN('test','live')),
        snapshot jsonb NOT NULL DEFAULT '{}',
        failure_reason text,
        created_by integer NOT NULL REFERENCES users(id),
        paid_at timestamptz,
        last_verified_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX booking_balance_collections_booking ON booking_balance_collections(booking_id,created_at,id);
      CREATE UNIQUE INDEX booking_balance_one_active_card ON booking_balance_collections(booking_id)
        WHERE kind='card' AND status IN('creating','pending','unknown');
      CREATE UNIQUE INDEX booking_balance_cash_attendance ON booking_balance_collections(booking_id,counter_id,attendance_end)
        WHERE kind='cash';
      CREATE TABLE booking_merges (
        source_booking_id bigint PRIMARY KEY REFERENCES bookings(id),
        primary_booking_id bigint NOT NULL REFERENCES bookings(id),
        reason text NOT NULL CHECK(length(trim(reason))>0),
        snapshot jsonb NOT NULL,
        created_by integer NOT NULL REFERENCES users(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        CHECK(source_booking_id<>primary_booking_id)
      );
      CREATE INDEX booking_merges_primary ON booking_merges(primary_booking_id);
    `,
      { transaction },
    );
  });
}
export async function down({
  context: q,
}: {
  context: QueryInterface;
}): Promise<void> {
  await q.sequelize.transaction(async (transaction) => {
    const [rows] = await q.sequelize.query(
      `SELECT (SELECT count(*) FROM booking_balance_collections)+(SELECT count(*) FROM booking_merges) AS count`,
      { transaction },
    );
    if (Number((rows as { count: string }[])[0]?.count) > 0)
      throw new Error(
        "Payment and booking-merge history must be retained. This migration cannot be rolled back while it contains data.",
      );
    await q.sequelize.query(
      "DROP TABLE booking_merges; DROP TABLE booking_balance_collections",
      { transaction },
    );
  });
}

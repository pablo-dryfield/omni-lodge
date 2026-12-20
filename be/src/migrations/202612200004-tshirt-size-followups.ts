import type { QueryInterface } from 'sequelize';
export async function up({ context: q }: { context: QueryInterface }) {
  await q.sequelize.query(`CREATE TABLE booking_tshirt_size_requests (
    id uuid PRIMARY KEY, booking_id integer NOT NULL REFERENCES bookings(id), addon_id integer NOT NULL REFERENCES addons(id),
    quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 5000), selected_sizes jsonb NOT NULL DEFAULT '[]',
    nonce uuid NOT NULL, account_key varchar(160), contact_key varchar(64), campaign_id uuid,
    status varchar(24) NOT NULL DEFAULT 'pending' CHECK(status IN('pending','queued','waiting','completed','cancelled','blocked')),
    last_error varchar(500), created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(booking_id,addon_id), CHECK(jsonb_typeof(selected_sizes)='array' AND jsonb_array_length(selected_sizes)<=quantity)
  ); CREATE INDEX booking_tshirt_size_pending ON booking_tshirt_size_requests(updated_at) WHERE status IN('pending','queued');`);
}
export async function down({ context: q }: { context: QueryInterface }) {
  const [rows] = await q.sequelize.query('SELECT 1 FROM booking_tshirt_size_requests LIMIT 1');
  if ((rows as unknown[]).length) throw new Error('T-shirt size requests contain customer selections or delivery receipts; rollback is blocked.');
  await q.dropTable('booking_tshirt_size_requests');
}

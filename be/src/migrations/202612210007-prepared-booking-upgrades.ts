import type { QueryInterface } from 'sequelize';

export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    const [schemas] = await q.sequelize.query("SELECT n.nspname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.oid=to_regclass('bookings')", { transaction });
    const name = (schemas as Array<{ name: string }>)[0]?.name;
    if (!name) throw new Error('Booking schema is missing.');
    const schema = '"' + name.replace(/"/g, '""') + '"';
    await q.sequelize.query(`CREATE TABLE booking_upgrade_requests (
      id bigserial PRIMARY KEY,
      original_booking_id bigint NOT NULL REFERENCES bookings(id),
      saved_cart_id bigint NOT NULL UNIQUE REFERENCES storefront_saved_carts(id),
      order_id bigint UNIQUE REFERENCES storefront_orders(id),
      principal_choice varchar(12) NOT NULL CHECK(principal_choice IN('existing','new')),
      status varchar(24) NOT NULL DEFAULT 'active' CHECK(status IN('active','settled','disabled','needs_review')),
      currency varchar(3) NOT NULL CHECK(currency='PLN'),
      prior_payment_amount numeric(12,2) NOT NULL CHECK(prior_payment_amount>=0),
      prior_commission_amount numeric(12,2) NOT NULL CHECK(prior_commission_amount>=0 AND prior_commission_amount<=prior_payment_amount),
      original_processing_fee numeric(12,2) CHECK(original_processing_fee>=0),
      original_fee_currency varchar(3),
      additional_processing_fee numeric(12,2) CHECK(additional_processing_fee>=0),
      additional_fee_currency varchar(3),
      original_fingerprint varchar(64) NOT NULL,
      original_snapshot jsonb NOT NULL,
      final_snapshot jsonb,
      principal_booking_id bigint REFERENCES bookings(id),
      reason text NOT NULL CHECK(length(trim(reason))>=3),
      created_by integer NOT NULL REFERENCES users(id),
      settled_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX booking_upgrade_active_original ON booking_upgrade_requests(original_booking_id)
      WHERE status IN('active','needs_review');
    CREATE INDEX booking_upgrade_principal ON booking_upgrade_requests(principal_booking_id);`, { transaction });
    await q.sequelize.query(`CREATE FUNCTION ${schema}.queue_booking_merge_change() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,${schema},pg_temp AS $$
      DECLARE b record; source_id bigint; principal_id bigint; baseline jsonb;
      BEGIN
        source_id := CASE WHEN TG_OP='DELETE' THEN OLD.source_booking_id ELSE NEW.source_booking_id END;
        principal_id := CASE WHEN TG_OP='DELETE' THEN OLD.primary_booking_id ELSE NEW.primary_booking_id END;
        FOR b IN SELECT * FROM ${schema}.bookings WHERE id IN(source_id,principal_id) ORDER BY id LOOP
          baseline := jsonb_build_object('id',b.id,'status',b.status,'platform',b.platform,'channelId',b.channel_id,
            'experienceDate',b.experience_date,'productId',b.product_id,'sourceReceivedAt',b.source_received_at,
            'partySizeTotal',b.party_size_total,'partySizeAdults',b.party_size_adults,'partySizeChildren',b.party_size_children,
            'addonsSnapshot',b.addons_snapshot,'attendedTotal',b.attended_total,'attendedAddonsSnapshot',b.attended_addons_snapshot,
            'addonRefundActions',b.addon_refund_actions,'attendanceStatus',b.attendance_status,
            'guestEmail',b.guest_email,'guestFirstName',b.guest_first_name,'guestLastName',b.guest_last_name);
          IF TG_OP='DELETE' AND b.id=source_id THEN baseline := NULL; END IF;
          PERFORM ${schema}.enqueue_booking_counter_sync(b.experience_date,b.product_id,b.id,baseline);
          INSERT INTO ${schema}.task_automation_queue(kind,entity_id) VALUES('booking',b.id)
            ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL,updated_at=now();
        END LOOP;
        IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
      END $$;
      REVOKE ALL ON FUNCTION ${schema}.queue_booking_merge_change() FROM PUBLIC;
      CREATE TRIGGER booking_merge_source_changed AFTER INSERT OR DELETE ON ${schema}.booking_merges
        FOR EACH ROW EXECUTE FUNCTION ${schema}.queue_booking_merge_change();`, { transaction });
  });
}
export async function down({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    const [rows] = await q.sequelize.query('SELECT count(*) AS count FROM booking_upgrade_requests', { transaction });
    if (Number((rows as Array<{ count: string }>)[0]?.count)) throw new Error('Booking upgrade payment and audit history must be retained.');
    await q.sequelize.query('DROP TRIGGER booking_merge_source_changed ON booking_merges; DROP FUNCTION queue_booking_merge_change()', { transaction });
    await q.sequelize.query('DROP TABLE booking_upgrade_requests', { transaction });
  });
}

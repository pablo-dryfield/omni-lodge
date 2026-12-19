import { DataTypes, type QueryInterface } from 'sequelize';

export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async (transaction) => {
    await q.createTable('getyourguide_reservations', {
      id: { type: DataTypes.BIGINT, autoIncrement: true, primaryKey: true },
      mode: { type: DataTypes.STRING(8), allowNull: false },
      external_product_id: { type: DataTypes.STRING(192), allowNull: false },
      product_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: 'products', key: 'id' } },
      gyg_booking_reference: { type: DataTypes.STRING(192), allowNull: false },
      reservation_reference: { type: DataTypes.STRING(25), allowNull: false },
      booking_reference: { type: DataTypes.STRING(25), allowNull: true },
      booking_id: { type: DataTypes.BIGINT, allowNull: true, references: { model: 'bookings', key: 'id' } },
      status: { type: DataTypes.STRING(12), allowNull: false },
      departure_at: { type: DataTypes.DATE, allowNull: false },
      participants: { type: DataTypes.INTEGER, allowNull: false },
      booking_items: { type: DataTypes.JSONB, allowNull: false },
      expires_at: { type: DataTypes.DATE, allowNull: false },
      created_at: { type: DataTypes.DATE, allowNull: false },
      updated_at: { type: DataTypes.DATE, allowNull: false },
    }, { transaction });
    await q.addIndex('getyourguide_reservations', ['reservation_reference'], { unique: true, transaction });
    await q.addIndex('getyourguide_reservations', ['booking_reference'], { unique: true, transaction });
    await q.addIndex('getyourguide_reservations', ['mode', 'gyg_booking_reference'], { transaction });
    await q.addIndex('getyourguide_reservations', ['mode', 'product_id', 'departure_at', 'status', 'expires_at'], { name: 'gyg_active_holds', transaction });
    await q.sequelize.query(`
      CREATE TABLE getyourguide_availability_queue (
        external_product_id varchar(192) NOT NULL, scope_date date NOT NULL,
        times jsonb NOT NULL DEFAULT '[]', revision bigint NOT NULL DEFAULT 1,
        processed_revision bigint NOT NULL DEFAULT 0, attempts integer NOT NULL DEFAULT 0,
        lease_until timestamptz, next_attempt_at timestamptz NOT NULL DEFAULT now(),
        last_error text, last_success_at timestamptz,
        PRIMARY KEY (external_product_id,scope_date)
      );
      CREATE INDEX gyg_pending_availability ON getyourguide_availability_queue(next_attempt_at)
        WHERE revision > processed_revision;
      CREATE FUNCTION enqueue_gyg_availability(option_id text, day date, slots jsonb) RETURNS void
        LANGUAGE sql AS $$
        INSERT INTO getyourguide_availability_queue(external_product_id,scope_date,times)
        SELECT option_id,day,slots WHERE day >= CURRENT_DATE - 1
        ON CONFLICT(external_product_id,scope_date) DO UPDATE SET
          times=(SELECT jsonb_agg(DISTINCT value) FROM jsonb_array_elements(getyourguide_availability_queue.times || EXCLUDED.times)),
          revision=getyourguide_availability_queue.revision+1, next_attempt_at=now(), last_error=NULL;
      $$;
      CREATE FUNCTION queue_gyg_inventory_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE source jsonb; mappings jsonb; mapping jsonb; zone text; day date;
      BEGIN
        SELECT COALESCE(NULLIF(value,''),'[]')::jsonb INTO mappings FROM config_values WHERE key='GYG_API_PRODUCT_MAPPINGS';
        IF mappings IS NULL OR mappings='[]'::jsonb THEN RETURN NULL; END IF;
        SELECT COALESCE(NULLIF(value,''),'Europe/Warsaw') INTO zone FROM config_values WHERE key='GETYOURGUIDE_TIMEZONE';
        zone:=COALESCE(zone,'Europe/Warsaw');
        FOR source IN SELECT item FROM jsonb_array_elements(jsonb_build_array(
          CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) ELSE NULL END,
          CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) ELSE NULL END)) item WHERE item <> 'null'::jsonb
        LOOP
          IF TG_TABLE_NAME='getyourguide_reservations' AND source->>'mode'<>'prod' THEN CONTINUE; END IF;
          day:=CASE WHEN TG_TABLE_NAME='bookings' THEN COALESCE((source->>'experience_start_at')::timestamptz AT TIME ZONE zone,(source->>'experience_date')::date)::date
            ELSE ((source->>'departure_at')::timestamptz AT TIME ZONE zone)::date END;
          IF day IS NULL THEN CONTINUE; END IF;
          FOR mapping IN SELECT item FROM jsonb_array_elements(mappings) item WHERE item->>'productId'=source->>'product_id' LOOP
            PERFORM enqueue_gyg_availability(mapping->>'externalProductId',day,mapping->'startTimes');
          END LOOP;
        END LOOP;
        RETURN NULL;
      END $$;
      CREATE TRIGGER gyg_booking_inventory AFTER INSERT OR DELETE OR UPDATE OF product_id,experience_date,experience_start_at,party_size_total,party_size_adults,party_size_children,status
        ON bookings FOR EACH ROW EXECUTE FUNCTION queue_gyg_inventory_change();
      CREATE TRIGGER gyg_hold_inventory AFTER INSERT OR DELETE OR UPDATE OF status,participants,departure_at
        ON getyourguide_reservations FOR EACH ROW EXECUTE FUNCTION queue_gyg_inventory_change();
      CREATE FUNCTION queue_gyg_configuration_change() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE mappings jsonb; mapping jsonb; day date;
      BEGIN
        IF TG_TABLE_NAME='config_values' THEN
          IF COALESCE(NEW.key,OLD.key) <> 'GYG_API_PRODUCT_MAPPINGS' THEN RETURN NULL; END IF;
          mappings:=COALESCE(NULLIF(OLD.value,''),'[]')::jsonb || COALESCE(NULLIF(NEW.value,''),'[]')::jsonb;
        ELSE
          SELECT COALESCE(NULLIF(value,''),'[]')::jsonb INTO mappings FROM config_values WHERE key='GYG_API_PRODUCT_MAPPINGS';
        END IF;
        FOR mapping IN SELECT item FROM jsonb_array_elements(COALESCE(mappings,'[]'::jsonb)) item LOOP
          IF TG_TABLE_NAME='products' THEN
            IF (mapping->>'productId')::integer <> NEW.id THEN CONTINUE; END IF;
          END IF;
          FOR day IN SELECT generate_series(CURRENT_DATE,CURRENT_DATE+365,interval '1 day')::date LOOP
            PERFORM enqueue_gyg_availability(mapping->>'externalProductId',day,mapping->'startTimes');
          END LOOP;
        END LOOP;
        RETURN NULL;
      END $$;
      CREATE TRIGGER gyg_product_configuration AFTER UPDATE OF storefront_config,status ON products
        FOR EACH ROW WHEN (OLD.storefront_config IS DISTINCT FROM NEW.storefront_config OR OLD.status IS DISTINCT FROM NEW.status)
        EXECUTE FUNCTION queue_gyg_configuration_change();
      CREATE TRIGGER gyg_mapping_configuration AFTER INSERT OR UPDATE OF value OR DELETE ON config_values
        FOR EACH ROW EXECUTE FUNCTION queue_gyg_configuration_change();
    `, { transaction });
  });
}

// Booking references, holds and cancellations must survive an application rollback.
export async function down(): Promise<void> {}

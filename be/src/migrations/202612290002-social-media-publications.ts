import type {QueryInterface} from 'sequelize';
export async function up({context:q}:{context:QueryInterface}){
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`CREATE TABLE social_media_publications (
      id uuid PRIMARY KEY, content_id integer NOT NULL REFERENCES social_media_contents(id),
      platform varchar(20) NOT NULL DEFAULT 'instagram' CHECK(platform IN('instagram','facebook','threads')),
      account_id varchar(64) NOT NULL, title varchar(500) NOT NULL,
      actor_id integer NOT NULL REFERENCES users(id), approved_by integer REFERENCES users(id),
      status varchar(20) NOT NULL DEFAULT 'preview' CHECK(status IN('preview','approved','processing','published','failed','unknown','cancelled','blocked','missed')),
      snapshot_cipher jsonb NOT NULL, snapshot_hash varchar(64) NOT NULL, content_hash varchar(64) NOT NULL,
      connection_hash varchar(64) NOT NULL, media_token_hash varchar(64) NOT NULL,
      publish_at timestamptz NOT NULL, next_check_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz, started_at timestamptz, published_at timestamptz,
      media_expires_at timestamptz, lease_until timestamptz, lease_key uuid, insights_after timestamptz,
      provider_state jsonb NOT NULL DEFAULT '{}', provider_media_id varchar(64), permalink text,
      last_error varchar(1000), reviewed_at timestamptz, reviewed_by integer REFERENCES users(id), review_reason varchar(1000),
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX social_publication_one_active ON social_media_publications(content_id,platform)
      WHERE status NOT IN('cancelled','failed','missed') AND reviewed_at IS NULL;
    CREATE INDEX social_publication_due ON social_media_publications(publish_at,id) WHERE status IN('approved','processing');
    CREATE INDEX social_publication_insights_due ON social_media_publications(account_id,insights_after,id) WHERE status='published';
    CREATE TABLE social_media_publication_insights (
      id bigserial PRIMARY KEY, publication_id uuid NOT NULL REFERENCES social_media_publications(id),
      observed_at timestamptz NOT NULL DEFAULT now(), metrics jsonb NOT NULL, error varchar(1000)
    );
    CREATE INDEX social_publication_insight_history ON social_media_publication_insights(publication_id,observed_at DESC,id);`,{transaction});
  });
}
export async function down({context:q}:{context:QueryInterface}){
  await q.sequelize.transaction(async transaction=>{
    const [rows]=await q.sequelize.query('SELECT 1 FROM social_media_publications UNION ALL SELECT 1 FROM social_media_publication_insights LIMIT 1',{transaction});
    if((rows as unknown[]).length)throw new Error('Publication approvals, outcomes or insights exist. Preserve this history before rollback.');
    await q.sequelize.query('DROP TABLE social_media_publication_insights; DROP TABLE social_media_publications;',{transaction});
  });
}

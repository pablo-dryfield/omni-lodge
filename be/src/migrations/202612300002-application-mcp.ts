import type { QueryInterface } from 'sequelize';
export async function up({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`
      CREATE TABLE mcp_oauth_clients(id varchar(96) PRIMARY KEY,metadata jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE mcp_oauth_requests(id uuid PRIMARY KEY,client_id varchar(96) NOT NULL REFERENCES mcp_oauth_clients(id),
        params jsonb NOT NULL,expires_at timestamptz NOT NULL,user_id integer REFERENCES users(id),company_id uuid,
        code_hash varchar(64) UNIQUE,approved_at timestamptz,consumed_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE mcp_grants(id uuid PRIMARY KEY,client_id varchar(96) NOT NULL REFERENCES mcp_oauth_clients(id),user_id integer NOT NULL REFERENCES users(id),
        company_id uuid NOT NULL,resource varchar(500) NOT NULL,scopes jsonb NOT NULL,expires_at timestamptz NOT NULL,
        revoked_at timestamptz,revoke_reason varchar(500),created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX mcp_grants_user ON mcp_grants(user_id,created_at DESC);
      CREATE TABLE mcp_oauth_tokens(hash varchar(64) PRIMARY KEY,kind varchar(10) NOT NULL CHECK(kind IN('access','refresh')),scopes jsonb NOT NULL,
        grant_id uuid NOT NULL REFERENCES mcp_grants(id),expires_at timestamptz NOT NULL,consumed_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX mcp_oauth_tokens_grant ON mcp_oauth_tokens(grant_id);
      CREATE TABLE mcp_operations(id uuid PRIMARY KEY,grant_id uuid NOT NULL REFERENCES mcp_grants(id),user_id integer NOT NULL REFERENCES users(id),
        company_id uuid NOT NULL,capability varchar(160) NOT NULL,idempotency_key varchar(160) NOT NULL,input_hash varchar(64) NOT NULL,request_hash varchar(64),
        input_encrypted jsonb NOT NULL,preview_encrypted jsonb NOT NULL,result_encrypted jsonb,
        status varchar(16) NOT NULL CHECK(status IN('prepared','approved','running','succeeded','failed','unknown','rejected','expired')),
        expires_at timestamptz NOT NULL,approved_at timestamptz,approved_by integer REFERENCES users(id),started_at timestamptz,finished_at timestamptz,
        error_reference varchar(80),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(grant_id,idempotency_key));
      CREATE INDEX mcp_operations_actor ON mcp_operations(user_id,created_at DESC);
      CREATE INDEX mcp_operations_duplicate ON mcp_operations(user_id,company_id,capability,input_hash,status);
      CREATE TABLE mcp_api_delegations(nonce_hash varchar(64) PRIMARY KEY,grant_id uuid NOT NULL REFERENCES mcp_grants(id),operation_id uuid UNIQUE REFERENCES mcp_operations(id),
        token_hash varchar(64) NOT NULL REFERENCES mcp_oauth_tokens(hash),user_id integer NOT NULL REFERENCES users(id),
        capability varchar(160) NOT NULL,required_scope varchar(40) NOT NULL,request_hash varchar(64) NOT NULL,
        expires_at timestamptz NOT NULL,consumed_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX mcp_api_delegations_expiry ON mcp_api_delegations(expires_at);
      CREATE TABLE mcp_audit_events(id bigserial PRIMARY KEY,grant_id uuid REFERENCES mcp_grants(id),operation_id uuid REFERENCES mcp_operations(id),
        actor_id integer REFERENCES users(id),event varchar(80) NOT NULL,details jsonb NOT NULL DEFAULT '{}',created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX mcp_audit_events_time ON mcp_audit_events(created_at DESC,id);`,{transaction});
  });
}
export async function down({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const [rows]=await q.sequelize.query('SELECT 1 FROM mcp_grants UNION ALL SELECT 1 FROM mcp_operations UNION ALL SELECT 1 FROM mcp_audit_events LIMIT 1',{transaction});
    if((rows as unknown[]).length)throw new Error('MCP connections, action outcomes or audit history exist. Preserve this history before rollback.');
    await q.sequelize.query('DROP TABLE mcp_audit_events; DROP TABLE mcp_api_delegations; DROP TABLE mcp_operations; DROP TABLE mcp_oauth_tokens; DROP TABLE mcp_grants; DROP TABLE mcp_oauth_requests; DROP TABLE mcp_oauth_clients;',{transaction});
  });
}

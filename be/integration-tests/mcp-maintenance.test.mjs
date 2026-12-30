import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('maintenance preserves replay evidence and business history while interrupted actions remain non-retryable',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_retention_'+randomBytes(6).toString('hex');let sequelize;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    const setup=new pg.Client({...options,database});await setup.connect();
    try{await setup.query(`CREATE TABLE users(id integer PRIMARY KEY);INSERT INTO users VALUES(1);
      CREATE TABLE config_values(key varchar(128) PRIMARY KEY,value text,encrypted_value text,encryption_iv text,encryption_tag text,updated_by integer,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());`);}finally{await setup.end();}
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;await up({context:sequelize.getQueryInterface()});
    const active=randomUUID(),revoked=randomUUID(),oldOperation=randomUUID(),recentOperation=randomUUID(),expiredPreview=randomUUID(),finished=randomUUID();
    const bind={active,revoked,company:randomUUID(),oldOperation,recentOperation,expiredPreview,finished};
    await sequelize.query(`INSERT INTO mcp_oauth_clients(id,metadata,created_at) VALUES('used','{}',now()-interval '30 days'),('unused','{}',now()-interval '30 days');
      INSERT INTO mcp_grants(id,client_id,user_id,company_id,resource,scopes,expires_at,revoked_at) VALUES
      (:active,'used',1,:company,'https://omni-lodge.com/api/mcp','["app:read","app:write"]',now()+interval '1 day',NULL),
      (:revoked,'used',1,:company,'https://omni-lodge.com/api/mcp','["app:read"]',now()-interval '10 days',now()-interval '10 days');
      INSERT INTO mcp_oauth_tokens(hash,kind,grant_id,scopes,expires_at,consumed_at) VALUES
      ('active-refresh','refresh',:active,'["app:read"]',now()-interval '10 days',now()-interval '10 days'),
      ('expired-access','access',:active,'["app:read"]',now()-interval '10 days',NULL),
      ('revoked-refresh','refresh',:revoked,'["app:read"]',now()-interval '10 days',now()-interval '10 days');
      INSERT INTO mcp_oauth_requests(id,client_id,params,expires_at) VALUES(:company,'used','{}',now()-interval '10 days');
      INSERT INTO mcp_api_delegations(nonce_hash,grant_id,token_hash,user_id,capability,required_scope,request_hash,expires_at)
      VALUES('expired-delegation',:active,'expired-access',1,'synthetic','app:read','hash',now()-interval '10 days');
      INSERT INTO mcp_operations(id,grant_id,user_id,company_id,capability,idempotency_key,input_hash,input_encrypted,preview_encrypted,status,expires_at,started_at) VALUES
      (:oldOperation,:active,1,:company,'synthetic','old','hash','{}','{}','running',now()-interval '1 hour',now()-interval '1 hour'),
      (:recentOperation,:active,1,:company,'synthetic','recent','hash','{}','{}','running',now()+interval '1 hour',now()),
      (:expiredPreview,:active,1,:company,'synthetic','preview','hash','{}','{}','approved',now()-interval '1 hour',NULL),
      (:finished,:active,1,:company,'synthetic','complete','hash','{}','{}','succeeded',now()-interval '30 days',now()-interval '30 days');`,{replacements:bind});
    // The test fixture intentionally models token columns explicitly: no secret
    // token values or application/customer records are involved.
    const {maintainMcpState}=await import('../src/services/mcp/maintenance.ts');
    const counts=await maintainMcpState();assert.equal(counts.interrupted,1);assert.equal(counts.expired,1);assert.equal(counts.delegations,1);
    assert.equal(counts.tokens,2);assert.equal(counts.requests,1);assert.equal(counts.clients,1);
    const [operations]=await sequelize.query('SELECT id,status,error_reference FROM mcp_operations');
    assert.equal(operations.length,4);assert.equal(operations.find(o=>o.id===oldOperation).status,'unknown');assert.ok(operations.find(o=>o.id===oldOperation).error_reference);
    assert.equal(operations.find(o=>o.id===recentOperation).status,'running');assert.equal(operations.find(o=>o.id===finished).status,'succeeded');assert.equal(operations.find(o=>o.id===expiredPreview).status,'expired');
    const [tokens]=await sequelize.query('SELECT hash FROM mcp_oauth_tokens');assert.deepEqual(tokens.map(t=>t.hash),['active-refresh']);
    const [audits]=await sequelize.query('SELECT event FROM mcp_audit_events');assert.ok(audits.some(a=>a.event==='operation.interrupted'));assert.ok(audits.some(a=>a.event==='operation.expired'));
    const repeated=await maintainMcpState();assert.equal(repeated.interrupted,0);assert.equal(repeated.expired,0);assert.equal(repeated.tokens,0);
    const [preserved]=await sequelize.query('SELECT count(*)::int AS count FROM mcp_grants');assert.equal(preserved[0].count,2);
  }finally{
    if(sequelize)await sequelize.close();if(!/^codex_mcp_retention_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});

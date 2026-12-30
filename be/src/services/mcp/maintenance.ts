import {randomUUID} from 'node:crypto';
import {QueryTypes} from 'sequelize';
import sequelize from '../../config/database.js';
import {mcpSettings} from './settings.js';

/** Bookkeeping only: never calls a business adapter, retries or infers success. */
export async function maintainMcpState(){
  const settings=await mcpSettings(false);
  const cutoff=new Date(Date.now()-settings.authRetentionDays*86400000);
  const staleCutoff=new Date(Date.now()-Math.max(settings.staleMinutes*60000,settings.timeoutMs+settings.delegationSeconds*1000+60000));
  return sequelize.transaction(async transaction=>{
    const [lock]=await sequelize.query<{locked:boolean}>("SELECT pg_try_advisory_xact_lock(hashtext('mcp-maintenance')) AS locked",{type:QueryTypes.SELECT,transaction});
    if(!lock.locked)return {skipped:true};
    const interrupted=await sequelize.query<{id:string;grant_id:string;user_id:number}>(`UPDATE mcp_operations SET status='unknown',error_reference=:reference,finished_at=now(),updated_at=now()
      WHERE id IN(SELECT id FROM mcp_operations WHERE status='running' AND started_at < :staleCutoff ORDER BY started_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
      RETURNING id,grant_id,user_id`,{replacements:{reference:randomUUID(),staleCutoff},type:QueryTypes.SELECT,transaction});
    const expired=await sequelize.query<{id:string;grant_id:string;user_id:number}>(`UPDATE mcp_operations SET status='expired',updated_at=now()
      WHERE id IN(SELECT id FROM mcp_operations WHERE status IN('prepared','approved') AND expires_at <= now() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)
      RETURNING id,grant_id,user_id`,{type:QueryTypes.SELECT,transaction});
    for(const [event,rows] of [['operation.interrupted',interrupted],['operation.expired',expired]] as const){
      for(const row of rows)await sequelize.query(`INSERT INTO mcp_audit_events(grant_id,operation_id,actor_id,event,details)
        VALUES(:grant,:operation,NULL,:event,CAST(:details AS jsonb))`,{replacements:{grant:row.grant_id,operation:row.id,event,details:JSON.stringify({affectedUserId:row.user_id,automaticBusinessRetry:false})},transaction});
    }
    // Business operations and audit rows are never removed by auth retention.
    const remove=async(sql:string)=>{const rows=await sequelize.query(sql,{replacements:{cutoff},type:QueryTypes.SELECT,transaction});return rows.length;};
    const delegations=await remove(`DELETE FROM mcp_api_delegations WHERE nonce_hash IN(SELECT nonce_hash FROM mcp_api_delegations WHERE expires_at < :cutoff LIMIT 1000) RETURNING nonce_hash`);
    const tokens=await remove(`DELETE FROM mcp_oauth_tokens t WHERE t.hash IN(SELECT candidate.hash FROM mcp_oauth_tokens candidate
      JOIN mcp_grants g ON g.id=candidate.grant_id WHERE candidate.expires_at < :cutoff
      AND NOT(candidate.kind='refresh' AND g.revoked_at IS NULL AND g.expires_at>now())
      AND NOT EXISTS(SELECT 1 FROM mcp_api_delegations d WHERE d.token_hash=candidate.hash) LIMIT 1000) RETURNING t.hash`);
    const requests=await remove(`DELETE FROM mcp_oauth_requests WHERE id IN(SELECT id FROM mcp_oauth_requests WHERE expires_at < :cutoff LIMIT 1000) RETURNING id`);
    const clients=await remove(`DELETE FROM mcp_oauth_clients c WHERE c.id IN(SELECT candidate.id FROM mcp_oauth_clients candidate WHERE candidate.created_at < :cutoff
      AND NOT EXISTS(SELECT 1 FROM mcp_grants g WHERE g.client_id=candidate.id)
      AND NOT EXISTS(SELECT 1 FROM mcp_oauth_requests r WHERE r.client_id=candidate.id) LIMIT 1000) RETURNING c.id`);
    const counts={interrupted:interrupted.length,expired:expired.length,delegations,tokens,requests,clients};
    if(Object.values(counts).some(n=>n>0))await sequelize.query("INSERT INTO mcp_audit_events(event,details) VALUES('maintenance.finished',CAST(:details AS jsonb))",{replacements:{details:JSON.stringify(counts)},transaction});
    return {skipped:false,...counts};
  });
}

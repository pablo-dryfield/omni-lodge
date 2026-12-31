import {randomUUID} from 'node:crypto';
import {QueryTypes,type Transaction} from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import {encryptSecret,decryptSecret} from '../configEncryptionService.js';
import {canonicalJson,jsonDigest,resultDigest,apiRequestDigest} from './canonicalJson.js';
import {mcpSettings} from './settings.js';
import {mcpOAuthProvider,mcpActor} from './oauth.js';
import {getCapability,assertCapabilityAccess,assertCapabilityActorAccess,parseCapabilityInput,type Capability,type CapabilityPreview} from './capabilities.js';
import {callMcpApi,McpUncertainOutcome} from './gateway.js';
import {assertMcpApiRequest,redactMcpResult} from './safety.js';
import {RECEIPT_CAPABILITIES,decodeBusinessReceipt,type BusinessReceipt} from './businessReceipts.js';
import {assertStoredApiBoundary} from './storedAccess.js';
import {PROVIDER_JOURNAL_CAPABILITIES,readMcpProviderOutcome} from './providerJournal.js';

type Cipher=ReturnType<typeof encryptSecret>;
type StoredPreview=CapabilityPreview&{version:number;previewHash:string};
type Operation={id:string;grant_id:string;user_id:number;company_id:string;capability:string;idempotency_key:string;input_hash:string;request_hash:string|null;input_encrypted:Cipher;preview_encrypted:Cipher;result_encrypted:Cipher|null;status:string;expires_at:Date;approved_by:number|null;approved_at:Date|null;error_reference:string|null};
const encode=(value:unknown)=>JSON.stringify(encryptSecret(canonicalJson(value,{maxBytes:20971520,maxItems:100000})));
const decode=<T>(value:Cipher):T=>JSON.parse(decryptSecret(value)) as T;
async function assertStoredAuthority(o:Operation,c:Capability=getCapability(o.capability)){
  const preview=decode<StoredPreview>(o.preview_encrypted);
  await assertStoredApiBoundary(Number(o.user_id),c,preview.request);
  if(c.authorizeStored)await c.authorizeStored(Number(o.user_id),decode(o.input_encrypted),preview);
}
async function audit(o:Operation,event:string,details:Record<string,unknown>,transaction?:Transaction){await sequelize.query('INSERT INTO mcp_audit_events(grant_id,operation_id,actor_id,event,details) VALUES(:grant,:operation,:user,:event,CAST(:details AS jsonb))',{replacements:{grant:o.grant_id,operation:o.id,user:o.user_id,event,details:JSON.stringify(details)},transaction});}
const validId=(id:string)=>{if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id))throw new HttpError(400,'Choose a valid operation.');};
async function ownOperation(id:string,user:number,company:string,transaction?:Transaction){validId(id);const [row]=await sequelize.query<Operation>('SELECT * FROM mcp_operations WHERE id=:id AND user_id=:user AND company_id=:company'+(transaction?' FOR UPDATE':''),{replacements:{id,user,company},type:QueryTypes.SELECT,transaction});if(!row)throw new HttpError(404,'Operation not found.');return row;}
function display(o:Operation,origin:string){const p=decode<StoredPreview>(o.preview_encrypted);return {id:o.id,capability:o.capability,status:((o.status==='prepared'||o.status==='approved')&&new Date(o.expires_at).getTime()<=Date.now())?'expired':o.status,expiresAt:o.expires_at,
  previewHash:p.previewHash,summary:p.summary,before:p.before,change:p.change,effects:p.effects,
  approvalUrl:`${origin}/mcp/actions/${o.id}`,result:o.result_encrypted?decode<unknown>(o.result_encrypted):null,errorReference:o.error_reference};}
async function checkConnection(o:Operation){const s=await mcpSettings();const [grant]=await sequelize.query<{id:string}>(`SELECT id FROM mcp_grants WHERE id=:id AND user_id=:user AND company_id=:company AND resource=:resource AND revoked_at IS NULL AND expires_at>now() AND scopes @> '["app:write"]'::jsonb`,{replacements:{id:o.grant_id,user:o.user_id,company:s.companyId,resource:s.resource},type:QueryTypes.SELECT});if(!grant||!s.writes)throw new HttpError(403,'This write connection is suspended, expired or disconnected.');await mcpActor(o.user_id);return s;}

export async function prepareMcpOperation(accessToken:string,name:string,input:unknown,idempotencyKey:string){
  if(!/^[A-Za-z0-9_-]{8,160}$/.test(idempotencyKey))throw new HttpError(400,'Use a stable operation idempotency key (8–160 letters, digits, underscores or hyphens).');
  const c=getCapability(name);if(c.risk==='read'||!c.preview)throw new HttpError(400,'Use the read capability for this operation.');
  const auth=await assertCapabilityAccess(accessToken,c),settings=await mcpSettings();if(!settings.writes)throw new HttpError(403,'MCP writes are suspended.');
  const parsed=parseCapabilityInput(c,input),fullInputHash=jsonDigest(parsed),grant=String(auth.extra?.grantId),user=Number(auth.extra?.userId);
  const [existing]=await sequelize.query<Operation>('SELECT * FROM mcp_operations WHERE grant_id=:grant AND idempotency_key=:key',{replacements:{grant,key:idempotencyKey},type:QueryTypes.SELECT});
  if(existing){if(existing.capability!==name||jsonDigest(decode(existing.input_encrypted))!==fullInputHash)throw new HttpError(409,'This idempotency key already belongs to a different action.');await assertStoredAuthority(existing,c);return display(existing,settings.origin);}
  const preview=await c.preview(accessToken,parsed);assertMcpApiRequest(preview.request.method,preview.request.path,preview.request.body);
  await assertStoredApiBoundary(user,c,preview.request);
  if(c.authorizeStored)await c.authorizeStored(user,parsed,preview);
  // Exact key reuse is bound to the encrypted canonical input. A compiled
  // business-intent hash may exclude a generated dispatch identity while
  // retaining the actual normalized recipient and rendered message.
  const inputHash=c.intent?jsonDigest(c.intent(parsed,preview)):fullInputHash;
  const frozen={...preview,before:redactMcpResult(preview.before),change:redactMcpResult(preview.change),version:c.version};
  const stored:StoredPreview={...frozen,previewHash:jsonDigest(frozen)},id=randomUUID();
  await sequelize.transaction(async transaction=>{
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))',{replacements:{key:`mcp-intent:${settings.companyId}:${user}:${name}:${inputHash}`},transaction});
    const [duplicate]=await sequelize.query<Operation>(`SELECT * FROM mcp_operations WHERE user_id=:user AND company_id=:company AND capability=:capability AND input_hash=:hash
      AND NOT(grant_id=:grant AND idempotency_key=:key)
      AND (status IN('running','unknown') OR (status IN('prepared','approved') AND expires_at>now())
        OR (status='succeeded' AND :window > 0 AND finished_at > :cutoff)) LIMIT 1`,
      {replacements:{user,company:settings.companyId,capability:name,hash:inputHash,grant,key:idempotencyKey,window:settings.duplicateMinutes,cutoff:new Date(Date.now()-settings.duplicateMinutes*60000)},type:QueryTypes.SELECT,transaction});
    if(duplicate)throw new HttpError(409,'An identical action is already pending, uncertain or recently completed. Check its existing outcome instead of creating another attempt.');
    await sequelize.query(`INSERT INTO mcp_operations(id,grant_id,user_id,company_id,capability,idempotency_key,input_hash,input_encrypted,preview_encrypted,status,expires_at)
      VALUES(:id,:grant,:user,:company,:capability,:key,:hash,CAST(:input AS jsonb),CAST(:preview AS jsonb),'prepared',:expires) ON CONFLICT(grant_id,idempotency_key) DO NOTHING`,
      {replacements:{id,grant,user,company:settings.companyId,capability:name,key:idempotencyKey,hash:inputHash,input:encode(parsed),preview:encode(stored),expires:new Date(Date.now()+settings.approvalMinutes*60000)},transaction});
    const [row]=await sequelize.query<Operation>('SELECT * FROM mcp_operations WHERE grant_id=:grant AND idempotency_key=:key',{replacements:{grant,key:idempotencyKey},type:QueryTypes.SELECT,transaction});
    if(jsonDigest(decode(row.input_encrypted))!==fullInputHash||row.capability!==name)throw new HttpError(409,'This idempotency key already belongs to a different action.');
    if(row.id===id)await audit(row,'operation.prepared',{capability:name,version:c.version,inputHash:fullInputHash,intentHash:inputHash,previewHash:stored.previewHash},transaction);
  });
  return getMcpOperation(accessToken,idempotencyKey,true);
}
export async function getMcpOperation(accessToken:string,id:string,byKey=false){
  if(!byKey)validId(id);
  const auth=await mcpOAuthProvider.verifyAccessToken(accessToken),settings=await mcpSettings();
  const [row]=await sequelize.query<Operation>(`SELECT * FROM mcp_operations WHERE ${byKey?'idempotency_key':'id'}=:id AND grant_id=:grant AND user_id=:user AND company_id=:company`,{replacements:{id,grant:auth.extra?.grantId,user:auth.extra?.userId,company:settings.companyId},type:QueryTypes.SELECT});
  if(!row)throw new HttpError(404,'Operation not found.');const capability=getCapability(row.capability);await assertCapabilityAccess(accessToken,capability);await assertStoredAuthority(row,capability);return display(row,settings.origin);
}
/** Browser-account only. Never register this as an MCP/business capability. */
export async function reviewOwnMcpOperation(id:string,user:number){const s=await mcpSettings();await mcpActor(user);const o=await ownOperation(id,user,s.companyId);await checkConnection(o);await assertCapabilityActorAccess(user,getCapability(o.capability));await assertStoredAuthority(o);return display(o,s.origin);}
export async function approveOwnMcpOperation(id:string,user:number,allow:boolean,previewHash:string){
  const s=await mcpSettings();await mcpActor(user);
  return sequelize.transaction(async transaction=>{
    const o=await ownOperation(id,user,s.companyId,transaction);await checkConnection(o);
    await assertCapabilityActorAccess(user,getCapability(o.capability));
    await assertStoredAuthority(o);
    if(o.status!=='prepared'||new Date(o.expires_at).getTime()<=Date.now())throw new HttpError(409,'This preview is no longer awaiting approval.');
    const preview=decode<StoredPreview>(o.preview_encrypted);if(preview.previewHash!==previewHash)throw new HttpError(409,'Review the current action preview.');
    await sequelize.query("UPDATE mcp_operations SET status=:status,approved_at=CASE WHEN :allow THEN now() END,approved_by=CASE WHEN :allow THEN :user END,updated_at=now() WHERE id=:id",{replacements:{id,user,allow,status:allow?'approved':'rejected'},transaction});
    await audit(o,allow?'operation.approved':'operation.rejected',{previewHash},transaction);
    return {id,status:allow?'approved':'rejected'};
  });
}
/** Reconcile only an attested commit from a supported business transaction.
 * Missing evidence never proves rollback, and this function never calls an API. */
export async function recoverMcpOperation(accessToken: string, id: string) {
  validId(id);
  const auth = await mcpOAuthProvider.verifyAccessToken(accessToken), settings = await mcpSettings();
  const o = await ownOperation(id, Number(auth.extra?.userId), settings.companyId);
  if (o.grant_id !== auth.extra?.grantId) throw new HttpError(404, 'Operation not found.');
  const capability = getCapability(o.capability);
  await assertCapabilityAccess(accessToken, capability); await checkConnection(o);
  await assertStoredAuthority(o,capability);
  if (!RECEIPT_CAPABILITIES.has(o.capability) && !PROVIDER_JOURNAL_CAPABILITIES.has(o.capability)) throw new HttpError(409, 'This capability needs its own verified recovery adapter. Do not retry its uncertain business action.');
  if (!['running', 'unknown'].includes(o.status)) return { ...display(o, settings.origin), recovery: { state: 'not-needed' } };
  let state = 'no-verified-receipt';
  try {
    await sequelize.transaction(async transaction => {
      const [locked] = await sequelize.query<Operation>('SELECT * FROM mcp_operations WHERE id=:id AND grant_id=:grant AND user_id=:user AND company_id=:company FOR UPDATE NOWAIT', {
        replacements: { id, grant: o.grant_id, user: o.user_id, company: settings.companyId }, type: QueryTypes.SELECT, transaction,
      });
      if (!locked) throw new HttpError(404, 'Operation not found.');
      if (!['running', 'unknown'].includes(locked.status)) { state = 'not-needed'; return; }
      if (locked.approved_by !== locked.user_id || !locked.approved_at || !locked.request_hash) throw new HttpError(409, 'This action has no verified approval/request binding.');
      if (PROVIDER_JOURNAL_CAPABILITIES.has(locked.capability)) {
        const journal = await readMcpProviderOutcome({ operation_id: locked.id, grant_id: locked.grant_id, user_id: locked.user_id,
          company_id: locked.company_id, capability: locked.capability, request_hash: locked.request_hash }, transaction);
        if (journal.state !== 'sealed-provider-outcome') {
          state = journal.state;
          await audit(locked, 'operation.recovery-provider-incomplete', { state, repeatedProviderAction: false }, transaction);
          return;
        }
        capability.output.parse(journal.outcome.data);
        if (!capability.resultState || capability.resultState(journal.outcome.data) !== journal.outcomeState) throw new HttpError(409, 'The native outcome classification could not be verified. Leave this action uncertain.');
        const verified = { ...journal.outcome, recovery: { source: 'native-provider-journal', version: journal.version, nativeId: journal.nativeId,
          nativeDigest: journal.nativeDigest, nativeJournalCommitVerified: true, repeatedProviderAction: false } };
        await sequelize.query("UPDATE mcp_operations SET status=:status,result_encrypted=CAST(:result AS jsonb),finished_at=now(),updated_at=now() WHERE id=:id AND status IN('running','unknown')", {
          replacements: { id, status: journal.outcomeState, result: encode(verified) }, transaction,
        });
        await audit(locked, 'operation.recovered', { source: 'native-provider-journal', version: journal.version, nativeId: journal.nativeId,
          outcomeHash: journal.outcomeHash, outcomeState: journal.outcomeState, repeatedProviderAction: false }, transaction);
        state = journal.outcomeState === 'unknown' ? 'provider-outcome-uncertain' : 'native-provider-outcome-verified';
        return;
      }
      const [receipt] = await sequelize.query<BusinessReceipt>('SELECT * FROM mcp_business_receipts WHERE operation_id=:id', {
        replacements: { id }, type: QueryTypes.SELECT, transaction,
      });
      if (!receipt) {
        await audit(locked, 'operation.recovery-no-evidence', { capability: locked.capability, decision: 'leave-uncertain-no-retry' }, transaction);
        return;
      }
      if (receipt.grant_id !== locked.grant_id || receipt.user_id !== locked.user_id || receipt.company_id !== locked.company_id
        || receipt.capability !== locked.capability || receipt.request_hash !== locked.request_hash) {
        throw new HttpError(409, 'The business receipt does not match this approved action. Leave it uncertain.');
      }
      const outcome = decodeBusinessReceipt(receipt);
      capability.output.parse(outcome.data);
      const verified = { ...outcome, recovery: { source: 'transactional-database-receipt', version: receipt.version,
        businessCommitVerified: true, repeatedBusinessAction: false } };
      await sequelize.query("UPDATE mcp_operations SET status='succeeded',result_encrypted=CAST(:result AS jsonb),finished_at=now(),updated_at=now() WHERE id=:id AND status IN('running','unknown')", {
        replacements: { id, result: encode(verified) }, transaction,
      });
      await audit(locked, 'operation.recovered', { version: receipt.version, requestHash: receipt.request_hash,
        outcomeHash: receipt.outcome_hash, source: 'transactional-database-receipt', repeatedBusinessAction: false }, transaction);
      state = 'committed-result-verified';
    });
  } catch (error) {
    const db = error as { original?: { code?: string }; parent?: { code?: string } };
    if ((db.original?.code ?? db.parent?.code) !== '55P03') throw error;
    state = 'business-transaction-in-flight';
  }
  return { ...await getMcpOperation(accessToken, id), recovery: { state,
    repeatedBusinessAction: false, ...(['no-verified-receipt','no-attempt-evidence','provider-outcome-uncertain'].includes(state) ? { instruction: 'Keep this action uncertain. Missing evidence does not establish rollback; do not retry it.' } : {}) } };
}

export async function executeMcpOperation(accessToken:string,id:string){
  validId(id);const auth=await mcpOAuthProvider.verifyAccessToken(accessToken),settings=await mcpSettings();
  const o=await ownOperation(id,Number(auth.extra?.userId),settings.companyId);
  if(o.grant_id!==auth.extra?.grantId)throw new HttpError(404,'Operation not found.');
  const c=getCapability(o.capability);await assertCapabilityAccess(accessToken,c);await checkConnection(o);
  await assertStoredAuthority(o,c);
  if(['succeeded','failed','unknown','running'].includes(o.status))return display(o,settings.origin);
  if(o.status!=='approved'||o.approved_by!==o.user_id||!o.approved_at||new Date(o.expires_at).getTime()<=Date.now())throw new HttpError(409,'Approve this unexpired action preview in OmniLodge before executing it.');
  const original=decode<StoredPreview>(o.preview_encrypted),parsed=parseCapabilityInput(c,decode<unknown>(o.input_encrypted));
  if(!c.preview||original.version!==c.version)throw new HttpError(409,'This capability changed. Prepare a new preview.');
  const fresh=await c.preview(accessToken,parsed);
  if(jsonDigest(fresh.guard)!==jsonDigest(original.guard)||jsonDigest(fresh.request)!==jsonDigest(original.request))throw new HttpError(409,'The underlying information changed. Prepare and approve a fresh preview.');
  const request={...original.request,operationId:id},hash=apiRequestDigest(request.method,request.path,request.body);
  const [started]=await sequelize.query<Operation>(`UPDATE mcp_operations SET status='running',started_at=now(),updated_at=now(),request_hash=:hash WHERE id=:id AND status='approved' AND approved_by=:user AND expires_at>now() RETURNING *`,{replacements:{id,user:o.user_id,hash},type:QueryTypes.SELECT});
  if(!started)return getMcpOperation(accessToken,id);
  // Persist the attempt before any provider/application mutation. If the process
  // exits after this point, a later call sees running/unknown, never a new attempt.
  await audit(started,'operation.started',{requestHash:hash});
  try{
    const result=await callMcpApi(accessToken,request);
    if(result.status<400)result.data=c.output.parse(result.data);
    const status=result.status<400?(c.resultState?.(result.data)??'succeeded'):'failed';
    await sequelize.transaction(async transaction=>{
      await sequelize.query("UPDATE mcp_operations SET status=:status,result_encrypted=CAST(:result AS jsonb),finished_at=now(),updated_at=now() WHERE id=:id AND status IN('running','unknown')",{replacements:{id,status,result:encode(result)},transaction});
      await audit(started,'operation.'+status,{httpStatus:result.status,resultHash:resultDigest(result)},transaction);
    });
  }catch(error){
    const reference=error instanceof McpUncertainOutcome?error.reference:randomUUID();
    // Even an unexpected failure after an attempt began is uncertain. Automatic
    // retry could repeat a charge, send or publication whose response was lost.
    await sequelize.transaction(async transaction=>{
      await sequelize.query("UPDATE mcp_operations SET status='unknown',error_reference=:reference,finished_at=now(),updated_at=now() WHERE id=:id AND status='running'",{replacements:{id,reference},transaction});
      await audit(started,'operation.unknown',{reference},transaction);
    });
  }
  return getMcpOperation(accessToken,id);
}

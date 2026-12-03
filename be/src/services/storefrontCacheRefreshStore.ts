import { randomUUID } from 'node:crypto';
import { QueryTypes, type Sequelize } from 'sequelize';
import type { CacheSnapshot } from './storefrontCacheRefreshProtocol.js';
import type { CacheRefreshEnvironment } from '../config/storefrontCacheRefreshConfig.js';

export type CacheWork = {
  environment: CacheRefreshEnvironment; generation: string; observed_revision: string; snapshot: CacheSnapshot['products'];
  native_done: boolean; work_paths: string[] | null; edge_cursor: number; lease_token: string;
};
export interface CacheRefreshStore {
  observe(environment: CacheRefreshEnvironment, snapshot: CacheSnapshot): Promise<void>;
  claim(environment: CacheRefreshEnvironment, failures: number): Promise<CacheWork | null>;
  nativeDone(work: CacheWork, paths: string[]): Promise<void>;
  cursor(work: CacheWork, next: number): Promise<void>;
  complete(work: CacheWork): Promise<void>;
  release(work: CacheWork): Promise<void>;
  fail(work: CacheWork, status: number, tag: string): Promise<void>;
}
const database = async (): Promise<Sequelize> => { const { default: Product } = await import('../models/Product.js'); if (!Product.sequelize) throw new Error('Cache queue database unavailable'); return Product.sequelize; };
export class CacheLeaseLostError extends Error { constructor() { super('Cache worker lease expired or was replaced'); } }
export function createSqlCacheRefreshStore(resolveDatabase: () => Promise<Sequelize>): CacheRefreshStore {
const write = async (sql: string, replacements: Record<string, unknown>): Promise<void> => { await (await resolveDatabase()).query(sql, { replacements }); };
const fenced = async (sql: string, replacements: Record<string, unknown>): Promise<void> => {
  const rows = await (await resolveDatabase()).query(`${sql} AND lease_until>NOW() RETURNING environment`, { replacements, type: QueryTypes.SELECT });
  if (rows.length !== 1) throw new CacheLeaseLostError();
};
return {
  async observe(environment, snapshot) {
    await write(`INSERT INTO storefront_cache_refresh_targets (environment,generation,observed_revision,snapshot)
      VALUES (:environment,1,:revision,CAST(:snapshot AS jsonb)) ON CONFLICT (environment) DO UPDATE SET
      generation=storefront_cache_refresh_targets.generation+1, observed_revision=EXCLUDED.observed_revision,
      snapshot=EXCLUDED.snapshot,failures=0,next_attempt_at=NOW(),updated_at=NOW()
      WHERE storefront_cache_refresh_targets.observed_revision IS DISTINCT FROM EXCLUDED.observed_revision`,
    { environment, revision: snapshot.revision, snapshot: JSON.stringify(snapshot.products) });
  },
  async claim(environment, failures) {
    const token = randomUUID();
    const rows = await (await resolveDatabase()).query<CacheWork>(`UPDATE storefront_cache_refresh_targets SET
      lease_token=CAST(:token AS uuid),lease_until=NOW()+INTERVAL '120 seconds',
      native_done=CASE WHEN work_generation=generation THEN native_done ELSE false END,
      work_paths=CASE WHEN work_generation=generation THEN work_paths ELSE NULL END,
      edge_cursor=CASE WHEN work_generation=generation THEN edge_cursor ELSE 0 END,
      work_generation=generation,updated_at=NOW()
      WHERE environment=:environment AND generation>ack_generation AND failures < :failures
      AND next_attempt_at<=NOW() AND (lease_until IS NULL OR lease_until<NOW())
      RETURNING environment,generation::text,observed_revision,snapshot,native_done,work_paths,edge_cursor,lease_token::text`,
    { replacements: { environment, failures, token }, type: QueryTypes.SELECT });
    return rows[0] ?? null;
  },
  async nativeDone(work, paths) { await fenced(`UPDATE storefront_cache_refresh_targets SET native_done=true,work_paths=CAST(:paths AS jsonb),lease_until=NOW()+INTERVAL '120 seconds',updated_at=NOW() WHERE environment=:environment AND lease_token=CAST(:token AS uuid)`, { environment: work.environment, token: work.lease_token, paths: JSON.stringify(paths) }); },
  async cursor(work, next) { await fenced(`UPDATE storefront_cache_refresh_targets SET edge_cursor=:next,lease_until=NOW()+INTERVAL '120 seconds',updated_at=NOW() WHERE environment=:environment AND lease_token=CAST(:token AS uuid)`, { environment: work.environment, token: work.lease_token, next }); },
  async complete(work) { await fenced(`UPDATE storefront_cache_refresh_targets SET ack_generation=GREATEST(ack_generation,:generation),ack_revision=:revision,lease_token=NULL,lease_until=NULL,
    failures=CASE WHEN generation=:generation THEN 0 ELSE failures END,last_result='delivered',last_http_status=200,last_delivered_at=NOW(),updated_at=NOW()
    WHERE environment=:environment AND lease_token=CAST(:token AS uuid)`, { environment: work.environment, token: work.lease_token, generation: work.generation, revision: work.observed_revision }); },
  async release(work) { await fenced(`UPDATE storefront_cache_refresh_targets SET lease_token=NULL,lease_until=NULL,next_attempt_at=NOW(),last_result='pending',updated_at=NOW() WHERE environment=:environment AND lease_token=CAST(:token AS uuid)`, { environment: work.environment, token: work.lease_token }); },
  async fail(work, status, tag) { await fenced(`UPDATE storefront_cache_refresh_targets SET lease_token=NULL,lease_until=NULL,
    failures=CASE WHEN generation=:generation THEN failures+1 ELSE failures END,
    next_attempt_at=CASE WHEN generation=:generation THEN NOW()+INTERVAL '1 second'*LEAST(1800,60*POWER(2,LEAST(failures,5))) ELSE NOW() END,
    last_result=:tag,last_http_status=:status,updated_at=NOW() WHERE environment=:environment AND lease_token=CAST(:token AS uuid)`,
  { environment: work.environment, token: work.lease_token, generation: work.generation, status: status || null, tag: tag.slice(0,40) }); },
};
}
export const sqlCacheRefreshStore = createSqlCacheRefreshStore(database);
export async function cacheRefreshStatus(): Promise<unknown[]> {
  return (await database()).query(`SELECT environment,generation::text,ack_generation::text,work_generation::text,native_done,edge_cursor,failures,next_attempt_at,last_result,last_http_status,last_delivered_at,updated_at FROM storefront_cache_refresh_targets ORDER BY environment`, { type: QueryTypes.SELECT });
}
export async function retryCacheRefresh(environment: CacheRefreshEnvironment): Promise<void> {
  // An administrator can retry failed work, never clear an active worker lease.
  await (await database()).query(`UPDATE storefront_cache_refresh_targets SET failures=0,next_attempt_at=NOW(),last_result='retry_requested',updated_at=NOW() WHERE environment=:environment AND (lease_until IS NULL OR lease_until<NOW())`, { replacements: { environment } });
}

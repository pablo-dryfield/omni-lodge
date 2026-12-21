import { loadStorefrontProducts } from '../controllers/storefrontController.js';
import { CACHE_REFRESH_CONFIG, CACHE_REFRESH_TARGETS, CACHE_REFRESH_ZONE, type CacheRefreshEnvironment } from '../config/storefrontCacheRefreshConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { catalogueSnapshot, enabledKey, purgeBatches, receiverUrl, signature, signingKey, validatePaths } from './storefrontCacheRefreshProtocol.js';
import type { CacheSnapshot } from './storefrontCacheRefreshProtocol.js';
import { cacheJsonPost, type JsonReply } from './storefrontCacheRefreshHttp.js';
import { CacheLeaseLostError, sqlCacheRefreshStore, type CacheRefreshStore, type CacheWork } from './storefrontCacheRefreshStore.js';
import logger from '../utils/logger.js';
import { refreshNavigationProducts } from './storefrontNavigation.js';

export type CacheRefreshSettings = { environments: CacheRefreshEnvironment[]; secrets: Partial<Record<CacheRefreshEnvironment,string>>; token: string; maxFailures: number; pollSeconds: number };
export type CacheRefreshDependencies = { store: CacheRefreshStore; snapshot: () => Promise<CacheSnapshot>; post: typeof cacheJsonPost; now: () => number };
type Settings = CacheRefreshSettings;
type Dependencies = CacheRefreshDependencies;
const defaultDependencies: Dependencies = { store: sqlCacheRefreshStore, snapshot: async () => catalogueSnapshot(await loadStorefrontProducts()), post: cacheJsonPost, now: Date.now };
export async function loadCacheRefreshSettings(): Promise<Settings> {
  await refreshConfigCacheKeys(CACHE_REFRESH_CONFIG.map(c => c.key));
  const environments = (Object.keys(CACHE_REFRESH_TARGETS) as CacheRefreshEnvironment[]).filter(e => getConfigValue(enabledKey(e)) === true);
  const secrets: Settings['secrets'] = {};
  for (const e of environments) {
    const key = String(getConfigValue(signingKey(e)) ?? '').trim();
    if (key.length < 32 || key.length > 256) throw new Error('Cache signing secret is not configured');
    secrets[e] = key;
  }
  const token = String(getConfigValue('STOREFRONT_CACHE_CLOUDFLARE_TOKEN') ?? '').trim();
  if (environments.length && (token.length < 20 || token.length > 512)) throw new Error('Cache purge token is not configured');
  return { environments, secrets, token, maxFailures: Math.max(1,Math.min(10,Number(getConfigValue('STOREFRONT_CACHE_MAX_FAILURES'))||5)), pollSeconds: Math.max(30,Math.min(3600,Number(getConfigValue('STOREFRONT_CACHE_POLL_SECONDS'))||60)) };
}
class DeliveryFailure extends Error { constructor(readonly status: number, readonly tag: string) { super(tag); } }
const validReply = (reply: JsonReply, work: CacheWork): boolean => reply.status === 200 && reply.body?.ok === true && reply.body.generation === work.generation && reply.body.revision === work.observed_revision;
export async function deliverCacheWork(work: CacheWork, settings: Settings, dependencies: Dependencies = defaultDependencies): Promise<void> {
  const { store, post, now } = dependencies;
  const started = now();
  const callWordPress = async (action: 'refresh'|'ack'): Promise<JsonReply> => {
    const body = JSON.stringify({ version:1, environment:work.environment, action, generation:work.generation, revision:work.observed_revision, ...(action==='refresh'?{products:work.snapshot}:{}) });
    const timestamp = String(Math.floor(now()/1000));
    return post(receiverUrl(work.environment),body,{'X-KTK-Cache-Timestamp':timestamp,'X-KTK-Cache-Signature':signature(settings.secrets[work.environment]!,timestamp,body)});
  };
  try {
    let paths = work.work_paths;
    if (!work.native_done) {
      const reply = await callWordPress('refresh');
      if (!validReply(reply,work)) throw new DeliveryFailure(reply.status,'wordpress_refresh_failed');
      try { paths = validatePaths(reply.body!.paths,work.environment); } catch { throw new DeliveryFailure(reply.status,'wordpress_plan_rejected'); }
      await store.nativeDone(work,paths);
    }
    if (!paths) throw new DeliveryFailure(0,'cache_plan_missing');
    const batches = purgeBatches(paths,work.environment);
    let cursor = work.native_done ? work.edge_cursor : 0;
    for (;cursor<batches.length;cursor++) {
      if (now()-started > 45000) { await store.release(work); return; }
      const reply = await post(`https://api.cloudflare.com/client/v4/zones/${CACHE_REFRESH_ZONE}/purge_cache`,JSON.stringify(batches[cursor]),{Authorization:`Bearer ${settings.token}`});
      if (reply.status!==200 || reply.body?.success!==true || (Array.isArray(reply.body.errors)&&reply.body.errors.length)) throw new DeliveryFailure(reply.status,'cloudflare_purge_failed');
      await store.cursor(work,cursor+1);
    }
    const reply = await callWordPress('ack');
    if (!validReply(reply,work)) throw new DeliveryFailure(reply.status,'wordpress_ack_failed');
    await store.complete(work);
  } catch (error) {
    if (error instanceof CacheLeaseLostError) { logger.warn(`[storefront-cache] ${work.environment}: worker lease lost; stopped without acknowledging.`); return; }
    const failure = error instanceof DeliveryFailure ? error : new DeliveryFailure(0,'cache_delivery_failed');
    try { await store.fail(work,failure.status,failure.tag); }
    catch (storeError) { if (!(storeError instanceof CacheLeaseLostError)) throw storeError; }
    // Never log credentials, request headers, catalogue bodies or provider text.
    logger.warn(`[storefront-cache] ${work.environment} generation ${work.generation}: ${failure.tag} (HTTP ${failure.status}).`);
  }
}
let lastPoll = 0;
let running = false;
export async function runStorefrontCacheRefresh(force = false): Promise<void> {
  if (running || process.env.DISABLE_BACKGROUND_JOBS === 'true') return;
  running = true;
  try {
    const settings = await loadCacheRefreshSettings();
    if (!settings.environments.length) return;
    const pollDue = force || Date.now()-lastPoll >= settings.pollSeconds*1000;
    if (pollDue) {
      const snapshot = await defaultDependencies.snapshot();
      refreshNavigationProducts(snapshot.products);
      for (const environment of settings.environments) await sqlCacheRefreshStore.observe(environment,snapshot);
      lastPoll=Date.now();
    }
    for (const environment of settings.environments) {
      const work = await sqlCacheRefreshStore.claim(environment,settings.maxFailures);
      if (work) await deliverCacheWork(work,settings);
    }
  } finally { running=false; }
}

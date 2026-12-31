import type { Response } from 'express';
import bcrypt from 'bcryptjs';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import ConfigKey from '../models/ConfigKey.js';
import {CONFIG_DEFINITION_MAP} from '../config/appConfigRegistry.js';
import User from '../models/User.js';
import HttpError from '../errors/HttpError.js';
import {
  listConfigEntries,
  getConfigDetail,
  updateConfigValue,
  revealConfigSecret,
  getConfigHistory,
  restoreMissingConfigValues,
  listConfigSeedRuns,
  refreshConfigCacheKeys,
  previewReviewedConfigChange,
  withSystemManagementConfigLock,
} from '../services/configService.js';
import { getVerifiedMcpWriteContext } from '../services/mcp/delegation.js';
import { beginMcpBusinessMutation,recordMcpBusinessReceipt } from '../services/mcp/businessReceipts.js';
import { ACCESS_CONTROL_SEED_KEYS, listSeedCatalog, previewSeedChanges, runAccessControlSeedByKey } from '../utils/initializeAccessControl.js';
import { recordSeedRun } from '../services/seedRunService.js';
import { discoverTripAdvisorQueryId } from '../scrapers/tripAdvisorScraper.js';
import {
  beginStripeCliAuthentication,
  getStripeTestListenerStatus,
  startStripeTestListener,
  stopStripeTestListener,
} from '../finance/services/stripeTestListenerService.js';

const handleError = (res: Response, error: unknown): void => {
  if (error instanceof HttpError) {
    res.status(error.status).json([{ message: error.message, details: error.details }]);
    return;
  }

  const message = error instanceof Error ? error.message : 'Unexpected error';
  res.status(500).json([{ message }]);
};

const verifyPassword = async (req: AuthenticatedRequest, password?: string): Promise<boolean> => {
  const actorId = req.authContext?.id;
  if (!actorId) {
    return false;
  }
  if (!password || password.trim().length === 0) {
    return false;
  }
  const user = await User.findByPk(actorId);
  if (!user) {
    return false;
  }
  return bcrypt.compare(password, user.password);
};

const parseLimit = (value: unknown, fallback = 5, max = 25): number => {
  const parsed = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.min(Math.floor(parsed), max);
};

export const getConfigList = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if(Object.keys(req.query).some(key=>!['q','category','limit','offset'].includes(key)))throw new HttpError(400,'Unknown configuration filter.');
    const text=(key:'q'|'category',max:number)=>{const value=req.query[key];if(value===undefined)return '';if(typeof value!=='string'||value.length>max)throw new HttpError(400,'Invalid configuration filter.');return value.trim().toLowerCase();};
    const q=text('q',200),category=text('category',128);
    const page=(key:'limit'|'offset',fallback:number,max:number)=>{const value=req.query[key];if(value===undefined)return fallback;const n=Number(value);if(!Number.isSafeInteger(n)||n<0||n>max||(key==='limit'&&n===0))throw new HttpError(400,'Invalid configuration pagination.');return n;};
    const limit=page('limit',1000000,100),offset=page('offset',0,1000000);
    const selected=(entries:Array<Record<string,unknown>>)=>entries.filter(entry=>(!category||String(entry.category).toLowerCase()===category)&&(!q||[entry.key,entry.label,entry.description].some(value=>String(value??'').toLowerCase().includes(q))));
    let rows=selected(await listConfigEntries());const count=rows.length;
    rows=rows.slice(offset,offset+limit);
    if(req.query.limit!==undefined&&rows.length){await refreshConfigCacheKeys(rows.map(row=>String(row.key)));rows=selected(await listConfigEntries()).slice(offset,offset+limit);}
    res.json({configs:rows,count,limit:req.query.limit===undefined?null:limit,offset,hasMore:offset+rows.length<count});
  } catch (error) {
    handleError(res, error);
  }
};

export const getConfigSeedRuns = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const limit = parseLimit(req.query.limit, 5, 25);
    const runs = await listConfigSeedRuns(limit);
    res.json({
      runs: runs.map((run) => ({
        id: run.id,
        seedKey: run.seedKey,
        runType: run.runType,
        seededBy: run.seededBy,
        seededCount: run.seededCount,
        seedDetails: run.seedDetails,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      })),
    });
  } catch (error) {
    handleError(res, error);
  }
};

export const getConfigSeedCatalog = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    res.json({ seeds: listSeedCatalog() });
  } catch (error) {
    handleError(res, error);
  }
};

export const getConfigSeedPreview = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const seedKey = typeof req.query.seedKey === 'string' ? req.query.seedKey.trim() : '';
    if (!seedKey) {
      res.status(400).json([{ message: 'seedKey is required.' }]);
      return;
    }
    const preview = await previewSeedChanges(seedKey);
    res.json({ preview });
  } catch (error) {
    handleError(res, error);
  }
};

export const getConfigByKey = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const key = req.params.key;
  if (!key) {
    res.status(400).json([{ message: 'Config key is required' }]);
    return;
  }
  try {
    await refreshConfigCacheKeys([key]);
    const config = await getConfigDetail(key);
    res.json({ config });
  } catch (error) {
    handleError(res, error);
  }
};

export const previewConfigChange = async (req:AuthenticatedRequest,res:Response):Promise<void> => {
  try{
    if(!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).some(key=>key!=='value')||!Object.hasOwn(req.body,'value'))throw new HttpError(400,'Choose exactly one proposed configuration value.');
    res.json(await previewReviewedConfigChange(req.params.key,req.body.value));
  }catch(error){handleError(res,error);}
};

export const updateConfigKey = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const key = req.params.key;
  if (!key) {
    res.status(400).json([{ message: 'Config key is required' }]);
    return;
  }

  try {
    const record = await ConfigKey.findByPk(key);
    if (!record) {
      res.status(404).json([{ message: `Config key ${key} not found` }]);
      return;
    }

    if (record.isSecret || CONFIG_DEFINITION_MAP.get(key)?.isSecret === true) {
      const ok = await verifyPassword(req, req.body?.password);
      if (!ok) {
        res.status(403).json([{ message: 'Password confirmation is required to update secrets.' }]);
        return;
      }
    }

    const actorId = req.authContext?.id ?? null;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : null;
    const value = req.body?.value;
    const mcpContext=getVerifiedMcpWriteContext(req,'settings.update_config');
    if(mcpContext){
      if(!reason||reason.length>2000||typeof req.body.reviewedSourceHash!=='string'||!/^[a-f0-9]{64}$/.test(req.body.reviewedSourceHash)||Object.keys(req.body).some(key=>!['value','reason','reviewedSourceHash'].includes(key)))throw new HttpError(400,'A reviewed change requires its reason and exact source.');
      const updated=await withSystemManagementConfigLock(async transaction=>{
        await beginMcpBusinessMutation(mcpContext,transaction);
        const config=await updateConfigValue({key,value,actorId,reason,reviewedSourceHash:req.body.reviewedSourceHash});
        await recordMcpBusinessReceipt(mcpContext,{status:200,data:{config}},transaction);
        return config;
      });
      res.json({config:updated});return;
    }
    if(Object.hasOwn(req.body??{},'reviewedSourceHash'))throw new HttpError(403,'Reviewed source bindings require a verified application connection.');
    const updated = await updateConfigValue({ key, value, actorId, reason });
    res.json({ config: updated });
  } catch (error) {
    handleError(res, error);
  }
};

export const discoverAndSaveTripAdvisorQueryId = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const discovered = await discoverTripAdvisorQueryId();
    const actorId = req.authContext?.id ?? null;
    const config = await updateConfigValue({
      key: 'TRIP_ADVISOR_QUERY_ID',
      value: discovered.queryId,
      actorId,
      reason: `Automatically discovered and validated via ${discovered.source}`,
    });
    res.json({ config, discovery: discovered });
  } catch (error) {
    handleError(res, error);
  }
};

export const getStripeTestListener = async (_req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    res.json({ listener: await getStripeTestListenerStatus() });
  } catch (error) {
    handleError(res, error);
  }
};

export const authenticateStripeTestListener = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const ok = await verifyPassword(req, req.body?.password);
    if (!ok) {
      res.status(403).json([{ message: 'Password confirmation is required to authenticate Stripe CLI.' }]);
      return;
    }
    res.json({ listener: await beginStripeCliAuthentication() });
  } catch (error) {
    handleError(res, error);
  }
};

export const startStripeTestWebhookListener = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const ok = await verifyPassword(req, req.body?.password);
    if (!ok) {
      res.status(403).json([{ message: 'Password confirmation is required to start the Stripe listener.' }]);
      return;
    }
    const actorId = req.authContext?.id ?? null;
    res.json({ listener: await startStripeTestListener(actorId) });
  } catch (error) {
    handleError(res, error);
  }
};

export const stopStripeTestWebhookListener = async (
  _req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    res.json({ listener: await stopStripeTestListener() });
  } catch (error) {
    handleError(res, error);
  }
};

export const revealConfigKey = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const key = req.params.key;
  if (!key) {
    res.status(400).json([{ message: 'Config key is required' }]);
    return;
  }

  try {
    const record = await ConfigKey.findByPk(key);
    if (!record) {
      res.status(404).json([{ message: `Config key ${key} not found` }]);
      return;
    }
    if (!record.isSecret) {
      res.status(400).json([{ message: 'Config key is not secret.' }]);
      return;
    }
    if (record.isRevealable === false) {
      res.status(403).json([{ message: 'This system-managed secret cannot be revealed.' }]);
      return;
    }

    const ok = await verifyPassword(req, req.body?.password);
    if (!ok) {
      res.status(403).json([{ message: 'Password confirmation is required to reveal secrets.' }]);
      return;
    }

    const payload = await revealConfigSecret(key);
    res.json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const getConfigHistoryByKey = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const key = req.params.key;
  if (!key) {
    res.status(400).json([{ message: 'Config key is required' }]);
    return;
  }
  try {
    const metadata=await getConfigDetail(key);
    const records = await getConfigHistory(key);
    const history = records.map((entry) => ({
      id: entry.id,
      key: entry.key,
      actorId: entry.actorId,
      oldValue: metadata.isSecret===true || entry.isSecret ? null : entry.oldValue,
      newValue: metadata.isSecret===true || entry.isSecret ? null : entry.newValue,
      isSecret: metadata.isSecret===true || entry.isSecret,
      reason: entry.reason,
      createdAt: entry.createdAt,
    }));
    res.json({ history });
  } catch (error) {
    handleError(res, error);
  }
};

export const restoreConfigDefaults = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const ok = await verifyPassword(req, req.body?.password);
    if (!ok) {
      res.status(403).json([{ message: 'Password confirmation is required to restore defaults.' }]);
      return;
    }

    const actorId = req.authContext?.id ?? null;
    const seededKeys = await restoreMissingConfigValues(actorId);
    res.json({ seededCount: seededKeys.length, seededKeys });
  } catch (error) {
    handleError(res, error);
  }
};

export const runConfigSeed = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const seedKey = typeof req.body?.seedKey === 'string' ? req.body.seedKey.trim() : '';
    if (!seedKey) {
      res.status(400).json([{ message: 'seedKey is required.' }]);
      return;
    }

    const accessControlKeys = new Set(Object.values(ACCESS_CONTROL_SEED_KEYS));
    if (!accessControlKeys.has(seedKey)) {
      res.status(400).json([{ message: 'Unsupported seed key.' }]);
      return;
    }

    const force = Boolean(req.body?.force);
    const actorId = req.authContext?.id ?? null;
    const result = await runAccessControlSeedByKey({
      seedKey: seedKey as typeof ACCESS_CONTROL_SEED_KEYS[keyof typeof ACCESS_CONTROL_SEED_KEYS],
      actorId,
      force,
      runType: force ? 'manual' : 'access-control',
    });
    res.json({ seedKey, result });
  } catch (error) {
    handleError(res, error);
  }
};

export const markConfigSeedRun = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const seedKey = typeof req.body?.seedKey === 'string' ? req.body.seedKey.trim() : '';
    if (!seedKey) {
      res.status(400).json([{ message: 'seedKey is required.' }]);
      return;
    }
    const actorId = req.authContext?.id ?? null;
    await recordSeedRun({
      seedKey,
      runType: 'manual-mark',
      seededBy: actorId,
      seededCount: 0,
      seedDetails: { note: 'Marked as completed without running.' },
    });
    res.json({ seedKey, status: 'marked' });
  } catch (error) {
    handleError(res, error);
  }
};

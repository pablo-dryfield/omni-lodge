import { parseEventRoutingRules } from '../config/eventRoutingConfig.js';
import { parseMcpRedirects } from '../config/mcpConfig.js';
import { parseCartFollowupConfig } from '../config/storefrontCartFollowupConfig.js';
import { parseAffiliateShortcuts } from '../config/affiliateLinkShortcuts.js';
import { parseGygProductMappings } from '../config/getYourGuideApiConfig.js';
import { parseBookingOriginRules } from '../config/bookingOriginReportConfig.js';
import { parseBookingQrRules } from './messageCenter/bookingQrPolicy.js';
import { parseWhatsAppRateCards } from '../config/whatsappPricingConfig.js';
import { parseStaffInviteSettings } from '../config/staffWhatsAppInvites.js';
import { parseWhatsAppGroups } from './messageCenter/whatsappGroupPolicy.js';
import { parseXperienceResaleSenders } from '../config/xperienceParserConfig.js';
import { validateSystemManagementValue, validateManagementOrigin } from '../config/systemManagementConfig.js';
import { parseCompetitorTracking, parseCompetitorPlatformSites } from '../config/competitorReviewConfig.js';
import { parseWalkInTicketTypes } from '../config/walkInTicketConfig.js';
import { parseTaskAutomationRules } from '../config/taskAutomationConfig.js';
import { parseMarketingProductScopes } from '../config/marketingProductConfig.js';
import { parseRezdyDefaultStartTimes } from '../config/rezdyParserConfig.js';
import {parseMetaAssets,parseMetaScopes} from '../config/metaApiConfig.js';
import { parseRecoveryOfferRules, RECOVERY_OFFER_CONFIG_KEY } from '../config/storefrontRecoveryOfferConfig.js';
import { isPersonalRecoveryPromotion } from './storefrontPromotionRules.js';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import type {Transaction} from 'sequelize';
import ConfigKey from '../models/ConfigKey.js';
import ConfigValue from '../models/ConfigValue.js';
import ConfigHistory from '../models/ConfigHistory.js';
import logger from '../utils/logger.js';
import type ConfigSeedRun from '../models/ConfigSeedRun.js';
import { CONFIG_DEFINITION_MAP, CONFIG_DEFINITIONS, type ConfigDefinition } from '../config/appConfigRegistry.js';
import { decryptSecret, encryptSecret } from './configEncryptionService.js';
import HttpError from '../errors/HttpError.js';
import { hasSeedRun, recordSeedRun, listSeedRuns } from './seedRunService.js';
import { Op } from 'sequelize';

const DEFAULT_SEED_KEY = 'defaults';
const AUTO_SEED_RUN_TYPE = 'auto';
const MANUAL_SEED_RUN_TYPE = 'manual';

type ConfigCacheEntry = {
  value: string | null;
  updatedAt: Date | null;
  updatedBy: number | null;
};

const configCache = new Map<string, ConfigCacheEntry>();
const managementConfigTransaction=new AsyncLocalStorage<Transaction>();
export async function withSystemManagementConfigLock<T>(run:(transaction:Transaction)=>Promise<T>):Promise<T>{
  const active=managementConfigTransaction.getStore();
  if(active)return run(active);
  const database=ConfigValue.sequelize;
  if(!database)throw new HttpError(503,'Configuration database unavailable.');
  return database.transaction(async transaction=>{
    await database.query("SELECT pg_advisory_xact_lock(hashtext('omnilodge.system-management.config'))",{transaction});
    return managementConfigTransaction.run(transaction,()=>run(transaction));
  });
}
let cacheLoaded = false;

const normalizeEnvValue = (value: string | undefined): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const coerceBoolean = (value: unknown): boolean | null => {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'y'].includes(normalized)) {
      return true;
    }
    if (['false', '0', 'no', 'n'].includes(normalized)) {
      return false;
    }
  }
  return null;
};

const coerceNumber = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const serializeValue = (definition: ConfigDefinition, value: unknown): string | null => {
  if (value === null || value === undefined) {
    return null;
  }

  switch (definition.valueType) {
    case 'boolean': {
      const normalized = coerceBoolean(value);
      return normalized === null ? null : normalized ? 'true' : 'false';
    }
    case 'number': {
      const normalized = coerceNumber(value);
      return normalized === null ? null : `${normalized}`;
    }
    case 'json': {
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
      }
      try {
        return JSON.stringify(value);
      } catch {
        return null;
      }
    }
    case 'enum':
    case 'string':
    default: {
      const asString = typeof value === 'string' ? value : String(value);
      const trimmed = asString.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
  }
};

const parseValue = (definition: ConfigDefinition, raw: string | null): unknown => {
  if (raw === null || raw === undefined) {
    return null;
  }

  switch (definition.valueType) {
    case 'boolean': {
      const normalized = coerceBoolean(raw);
      return normalized ?? definition.defaultValue ?? null;
    }
    case 'number': {
      const normalized = coerceNumber(raw);
      return normalized ?? definition.defaultValue ?? null;
    }
    case 'json': {
      try {
        return JSON.parse(raw);
      } catch {
        return definition.defaultValue ?? null;
      }
    }
    case 'enum':
    case 'string':
    default:
      return raw;
  }
};

const isTimezone = (value: string): boolean => {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const isHttpsUrlWithoutCredentials = (value: string): boolean => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:'
      && Boolean(parsed.hostname)
      && !parsed.username
      && !parsed.password;
  } catch {
    return false;
  }
};

const isBase64Encoded32ByteKey = (value: string): boolean => {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    return false;
  }
  const material = Buffer.from(value, 'base64');
  return material.length === 32 && material.toString('base64') === value;
};

const validateWhatsAppQueueKeyEntries = (
  definition: ConfigDefinition,
  raw: string,
  maxEntries: number,
): void => {
  const entries = raw
    .split(',')
    .map((entry) => entry.trim());
  if (entries.some((entry) => entry.length === 0)) {
    throw new HttpError(
      400,
      `${definition.key} must use key-id=base64-encoded-32-byte-key entries`,
    );
  }
  if (entries.length > maxEntries) {
    throw new HttpError(400, `${definition.key} supports at most ${maxEntries} keys`);
  }

  const keyIds = new Set<string>();
  for (const entry of entries) {
    const separator = entry.indexOf('=');
    const keyId = separator > 0 ? entry.slice(0, separator).trim() : '';
    const keyMaterial = separator > 0 ? entry.slice(separator + 1).trim() : '';
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(keyId) || !isBase64Encoded32ByteKey(keyMaterial)) {
      throw new HttpError(
        400,
        `${definition.key} must use key-id=base64-encoded-32-byte-key entries`,
      );
    }
    if (keyIds.has(keyId)) {
      throw new HttpError(400, `${definition.key} contains a duplicate key ID`);
    }
    keyIds.add(keyId);
  }
};

const validateValue = (definition: ConfigDefinition, raw: string | null): void => {
  if(raw!==null&&definition.validation?.format==='meta-api-assets'){
    try{parseMetaAssets(raw);}catch{throw new HttpError(400,'Enter a JSON list of valid Meta asset IDs.');}
  }
  if(raw!==null&&definition.validation?.format==='meta-api-scopes'){
    try{parseMetaScopes(raw);}catch{throw new HttpError(400,'Enter a JSON list of valid Meta permission names.');}
  }
  const rules = definition.validation ?? {};
  if (raw !== null && rules.format === 'getyourguide-product-mappings') {
    try { parseGygProductMappings(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid GetYourGuide mappings.'); }
  }
  if (raw !== null && rules.format === 'event-routing-rules') {
    try { parseEventRoutingRules(raw); }
    catch(error) { throw new HttpError(400,error instanceof Error?error.message:'Invalid event routing rules.'); }
  }
  if (raw !== null && rules.format === 'mcp-oauth-redirects') {
    try { parseMcpRedirects(raw); }
    catch(error) { throw new HttpError(400,error instanceof Error?error.message:'Invalid OAuth redirects.'); }
  }
  if (raw !== null && rules.format === 'booking-origin-report-rules') {
    try { parseBookingOriginRules(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid combined origin rules.'); }
  }
  if (raw !== null && rules.format === 'affiliate-link-shortcuts') {
    try { parseAffiliateShortcuts(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid affiliate link shortcuts.'); }
  }
  if (raw !== null && rules.format === 'booking-qr-rules') parseBookingQrRules(raw);
  if (raw !== null && rules.format === 'staff-whatsapp-invites') parseStaffInviteSettings(raw);
  if (raw !== null && rules.format === 'whatsapp-rate-cards') parseWhatsAppRateCards(raw);
  if (raw !== null && rules.format === 'whatsapp-weekday-groups') parseWhatsAppGroups(raw);
  if (raw !== null && rules.format === 'marketing-product-scopes') {
    try { parseMarketingProductScopes(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid marketing product scopes.'); }
  }
  if (raw !== null && rules.format === 'task-automation-rules') {
    try { parseTaskAutomationRules(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid task automation rules.'); }
  }
  if (raw !== null && rules.format === 'competitor-platform-sites') {
    try { parseCompetitorPlatformSites(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid competitor platform websites.'); }
  }
  if (raw !== null && rules.format === 'competitor-review-tracking') {
    try { parseCompetitorTracking(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid competitor tracking settings.'); }
  }
  if (raw !== null && rules.format === 'storefront-cart-followup') {
    try { parseCartFollowupConfig(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid cart follow-up settings.'); }
  }
  if (raw !== null && rules.format === 'storefront-recovery-offers') {
    try { parseRecoveryOfferRules(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid recovery offers.'); }
  }
  if (raw !== null && rules.format === 'walk-in-ticket-types') {
    try { parseWalkInTicketTypes(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid ticket types.'); }
  }
  if (raw !== null && rules.format === 'xperience-resale-senders') {
    try { parseXperienceResaleSenders(raw); } catch(error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid resale sender list.'); }
  }
  if (raw !== null && rules.format === 'rezdy-default-start-times') {
    try { parseRezdyDefaultStartTimes(raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid Rezdy default start times.'); }
  }
  if (raw !== null && rules.format === 'system-management-origin') {
    try { validateManagementOrigin(raw); } catch(error) { throw new HttpError(400,error instanceof Error?error.message:'Invalid management origin.'); }
  }
  if (raw !== null && rules.format === 'system-management') {
    try { validateSystemManagementValue(definition.key, raw); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid system policy'); }
  }
  if (rules.required && (!raw || raw.length === 0)) {
    throw new HttpError(400, `${definition.key} is required`);
  }

  if (raw == null) {
    return;
  }

  if (definition.valueType === 'enum' && definition.options) {
    if (!definition.options.includes(raw)) {
      throw new HttpError(400, `${definition.key} must be one of: ${definition.options.join(', ')}`);
    }
  }

  if (typeof rules.minLength === 'number' && raw.length < rules.minLength) {
    throw new HttpError(400, `${definition.key} must be at least ${rules.minLength} characters`);
  }

  if (typeof rules.maxLength === 'number' && raw.length > rules.maxLength) {
    throw new HttpError(400, `${definition.key} exceeds max length of ${rules.maxLength}`);
  }

  if (typeof rules.pattern === 'string') {
    const pattern = new RegExp(rules.pattern);
    if (!pattern.test(raw)) {
      const expected = typeof rules.patternDescription === 'string'
        ? rules.patternDescription
        : 'the required format';
      throw new HttpError(400, `${definition.key} must be ${expected}`);
    }
  }

  if (definition.valueType === 'number') {
    const numeric = coerceNumber(raw);
    if (numeric == null) {
      throw new HttpError(400, `${definition.key} must be a number`);
    }
    if (rules.integer === true && !Number.isSafeInteger(numeric)) {
      throw new HttpError(400, `${definition.key} must be an integer`);
    }
    if (typeof rules.min === 'number' && numeric < rules.min) {
      throw new HttpError(400, `${definition.key} must be >= ${rules.min}`);
    }
    if (typeof rules.max === 'number' && numeric > rules.max) {
      throw new HttpError(400, `${definition.key} must be <= ${rules.max}`);
    }
  }

  if (typeof rules.format === 'string') {
    if (rules.format === 'timezone' && !isTimezone(raw)) {
      throw new HttpError(400, `${definition.key} must be a valid IANA timezone`);
    }
    if (rules.format === 'cron') {
      const parts = raw.trim().split(/\s+/);
      if (parts.length < 5) {
        throw new HttpError(400, `${definition.key} must be a valid cron expression`);
      }
    }
    if (rules.format === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        throw new HttpError(400, `${definition.key} must use YYYY-MM-DD`);
      }
      const parsed = new Date(`${raw}T00:00:00Z`);
      if (Number.isNaN(parsed.getTime())) {
        throw new HttpError(400, `${definition.key} must be a valid date`);
      }
      const normalized = parsed.toISOString().slice(0, 10);
      if (normalized !== raw) {
        throw new HttpError(400, `${definition.key} must be a valid calendar date`);
      }
    }
    if (rules.format === 'iso-datetime') {
      const parsed = new Date(raw);
      const hasExplicitTimezone =
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw);
      if (!hasExplicitTimezone || Number.isNaN(parsed.getTime())) {
        throw new HttpError(400, `${definition.key} must be a valid ISO date and time`);
      }
    }
    if (rules.format === 'https-url' && !isHttpsUrlWithoutCredentials(raw)) {
      throw new HttpError(
        400,
        `${definition.key} must be a valid HTTPS URL without embedded credentials`,
      );
    }
    if (rules.format === 'base64-32-byte-key' && !isBase64Encoded32ByteKey(raw)) {
      throw new HttpError(400, `${definition.key} must be a base64-encoded 32-byte key`);
    }
    if (rules.format === 'whatsapp-queue-previous-keys') {
      validateWhatsAppQueueKeyEntries(definition, raw, 3);
    }
    if (rules.format === 'whatsapp-queue-keyring') {
      validateWhatsAppQueueKeyEntries(definition, raw, 4);
    }
  }
};

const resolveDefinition = (key: string): ConfigDefinition => {
  const definition = CONFIG_DEFINITION_MAP.get(key);
  if (!definition) {
    throw new HttpError(404, `Config key ${key} is not registered`);
  }
  return definition;
};

const resolveFallbackRaw = (definition: ConfigDefinition): string | null => {
  const envValue = normalizeEnvValue(process.env[definition.key]);
  if (envValue !== null) {
    return envValue;
  }
  if (definition.defaultValue === null || definition.defaultValue === undefined) {
    return null;
  }
  return serializeValue(definition, definition.defaultValue);
};

const buildValidationRules = (definition: ConfigDefinition): Record<string, unknown> | null => {
  const rules = definition.validation ? { ...definition.validation } : {};
  if (definition.options && definition.options.length > 0) {
    rules.options = definition.options;
  }
  return Object.keys(rules).length > 0 ? rules : null;
};

export const syncConfigDefinitions = async (): Promise<void> => {
  const existing = await ConfigKey.findAll();
  const existingMap = new Map(existing.map((entry) => [entry.key, entry]));
  const createdKeys: string[] = [];

  await Promise.all(
    CONFIG_DEFINITIONS.map(async (definition) => {
      const record = existingMap.get(definition.key);
      const defaultValue = serializeValue(definition, definition.defaultValue);
      const validationRules = buildValidationRules(definition);
      if (!record) {
        await ConfigKey.create({
          key: definition.key,
          label: definition.label,
          description: definition.description ?? null,
          category: definition.category,
          valueType: definition.valueType,
          defaultValue,
          validationRules,
          isSecret: Boolean(definition.isSecret),
          isEditable: definition.isEditable ?? true,
          isRevealable: definition.isRevealable ?? true,
          isSystemManaged: definition.isSystemManaged ?? false,
          impact: definition.impact ?? 'low',
        });
        createdKeys.push(definition.key);
        return;
      }

      const next = {
        label: definition.label,
        description: definition.description ?? null,
        category: definition.category,
        valueType: definition.valueType,
        defaultValue,
        validationRules,
        isSecret: Boolean(definition.isSecret),
        isEditable: definition.isEditable ?? true,
        isRevealable: definition.isRevealable ?? true,
        isSystemManaged: definition.isSystemManaged ?? false,
        impact: definition.impact ?? 'low',
      };
      await record.update(next);
    }),
  );

  if (createdKeys.length > 0) {
    logger.info(`[config] Registered ${createdKeys.length} new config keys`, { keys: createdKeys });
  }
};

export const seedConfigValues = async (): Promise<string[]> => {
  const existing = await ConfigValue.findAll();
  const existingMap = new Map(existing.map((entry) => [entry.key, entry]));
  const seededKeys: string[] = [];

  await Promise.all(
    CONFIG_DEFINITIONS.map(async (definition) => {
      const current = existingMap.get(definition.key);
      if (current) {
        return;
      }

      const seedValue = resolveFallbackRaw(definition);
      if (seedValue === null) {
        return;
      }

      if (definition.isSecret) {
        const encrypted = encryptSecret(seedValue);
        await ConfigValue.create({
          key: definition.key,
          value: null,
          encryptedValue: encrypted.encryptedValue,
          encryptionIv: encrypted.iv,
          encryptionTag: encrypted.tag,
        });
        seededKeys.push(definition.key);
      } else {
        await ConfigValue.create({
          key: definition.key,
          value: seedValue,
        });
        seededKeys.push(definition.key);
      }
    }),
  );

  if (seededKeys.length > 0) {
    logger.info(`[config] Seeded ${seededKeys.length} config values`, { keys: seededKeys });
  }

  return seededKeys;
};

export const refreshConfigCache = async (): Promise<void> => {
  try {
    const values = await ConfigValue.findAll();
    const nextCache = new Map<string, ConfigCacheEntry>();

    values.forEach((entry) => {
      const definition = CONFIG_DEFINITION_MAP.get(entry.key);
      let value: string | null = entry.value ?? null;
      if (definition?.isSecret) {
        if (entry.encryptedValue && entry.encryptionIv && entry.encryptionTag) {
          try {
            value = decryptSecret({
              encryptedValue: entry.encryptedValue,
              iv: entry.encryptionIv,
              tag: entry.encryptionTag,
            });
          } catch (error) {
            logger.error(`[config] Failed to decrypt ${entry.key}`, error);
            value = null;
          }
        } else {
          value = null;
        }
      }

      nextCache.set(entry.key, {
        value,
        updatedAt: entry.updatedAt ?? null,
        updatedBy: entry.updatedBy ?? null,
      });
    });

    configCache.clear();
    nextCache.forEach((entry, key) => configCache.set(key, entry));
    cacheLoaded = true;
  } catch (error) {
    if (cacheLoaded) {
      logger.warn('[config] Failed to refresh config cache. Retaining last known values.', error);
    } else {
      logger.warn('[config] Failed to refresh config cache. Falling back to environment values.', error);
      configCache.clear();
    }
  }
};

export const refreshConfigCacheKeys = async (keys: readonly string[]): Promise<void> => {
  const uniqueKeys = Array.from(new Set(keys));
  uniqueKeys.forEach(resolveDefinition);
  if (uniqueKeys.length === 0) {
    return;
  }

  const values = await ConfigValue.findAll({
    where: { key: { [Op.in]: uniqueKeys } },
    ...(managementConfigTransaction.getStore()?{transaction:managementConfigTransaction.getStore()}:{}),
  });
  const valueMap = new Map(values.map((entry) => [entry.key, entry]));
  for (const key of uniqueKeys) {
    const entry = valueMap.get(key);
    if (!entry) {
      configCache.delete(key);
      continue;
    }
    const definition = CONFIG_DEFINITION_MAP.get(key);
    let value = entry.value ?? null;
    if (definition?.isSecret) {
      value = entry.encryptedValue && entry.encryptionIv && entry.encryptionTag
        ? decryptSecret({
            encryptedValue: entry.encryptedValue,
            iv: entry.encryptionIv,
            tag: entry.encryptionTag,
          })
        : null;
    }
    configCache.set(key, {
      value,
      updatedAt: entry.updatedAt ?? null,
      updatedBy: entry.updatedBy ?? null,
    });
  }
};

export const initializeConfigRegistry = async (): Promise<void> => {
  await syncConfigDefinitions();

  const shouldAutoSeed = !(await hasSeedRun(DEFAULT_SEED_KEY, AUTO_SEED_RUN_TYPE));
  if (shouldAutoSeed) {
    const seededKeys = await seedConfigValues();
    await recordSeedRun({
      seedKey: DEFAULT_SEED_KEY,
      runType: AUTO_SEED_RUN_TYPE,
      seededCount: seededKeys.length,
      seedDetails: { keys: seededKeys },
    });
  }

  await refreshConfigCache();
};

export const restoreMissingConfigValues = async (actorId?: number | null): Promise<string[]> => {
  const seededKeys = await seedConfigValues();
  await recordSeedRun({
    seedKey: DEFAULT_SEED_KEY,
    runType: MANUAL_SEED_RUN_TYPE,
    seededBy: actorId ?? null,
    seededCount: seededKeys.length,
    seedDetails: { keys: seededKeys },
  });
  await refreshConfigCache();
  return seededKeys;
};

export const listConfigSeedRuns = async (limit = 5): Promise<ConfigSeedRun[]> => {
  return listSeedRuns(limit);
};

export const getConfigValueActor = (key: string): number | null => configCache.get(key)?.updatedBy ?? null;

export const getConfigValueRaw = (key: string): string | null => {
  const definition = resolveDefinition(key);
  if (configCache.has(key)) {
    return configCache.get(key)?.value ?? null;
  }
  return resolveFallbackRaw(definition);
};

export const hasConfigValueOverride = (key: string): boolean => {
  resolveDefinition(key);
  return configCache.has(key);
};

export const getConfigValue = (key: string): unknown => {
  const definition = resolveDefinition(key);
  const raw = getConfigValueRaw(key);
  return parseValue(definition, raw);
};

/** A transaction-bound, non-secret source snapshot for reviewed business actions.
 * Uses the same registry, parsing and bootstrap/default fallbacks as ordinary
 * configuration reads; it does not change the process cache or create overrides. */
export const readConfigValueSnapshot = async (key: string, transaction: Transaction, lock = false): Promise<{
  value: unknown; source: { key: string; stored: boolean; updatedAt: string | null; valueHash: string };
}> => {
  const definition = resolveDefinition(key);
  if (definition.isSecret) throw new HttpError(403, 'Transactional business snapshots cannot expose credentials.');
  const record = await ConfigValue.findByPk(key, { transaction, ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
  const raw = record ? record.value : resolveFallbackRaw(definition);
  return { value: parseValue(definition, raw), source: { key, stored: Boolean(record),
    updatedAt: record?.updatedAt?.toISOString() ?? null,
    valueHash: createHash('sha256').update(JSON.stringify(raw)).digest('hex') } };
};

const hasStoredConfigValue = (
  valueRecord: ConfigValue | null | undefined,
  isSecret: boolean,
): boolean => {
  if (!valueRecord) {
    return false;
  }
  if (isSecret) {
    return Boolean(
      valueRecord.encryptedValue
      && valueRecord.encryptionIv
      && valueRecord.encryptionTag,
    );
  }
  return valueRecord.value !== null && valueRecord.value !== undefined;
};

export const listConfigEntries = async (): Promise<Array<Record<string, unknown>>> => {
  const keys = await ConfigKey.findAll({ order: [['category', 'ASC'], ['label', 'ASC']] });
  const values = await ConfigValue.findAll();
  const valueMap = new Map(values.map((entry) => [entry.key, entry]));

  return keys.map((entry) => {
    const valueRecord = valueMap.get(entry.key);
    const isSecret = entry.isSecret || CONFIG_DEFINITION_MAP.get(entry.key)?.isSecret === true;
    const isSet = hasStoredConfigValue(valueRecord, isSecret);
    const isCleared = Boolean(valueRecord) && !isSet;
    const cacheEntry = configCache.get(entry.key);
    const rawValue = cacheEntry?.value ?? null;
    return {
      key: entry.key,
      label: entry.label,
      description: entry.description,
      category: entry.category,
      valueType: entry.valueType,
      defaultValue: isSecret ? null : entry.defaultValue,
      validationRules: entry.validationRules,
      isSecret,
      isEditable: entry.isEditable,
      isRevealable: entry.isRevealable,
      isSystemManaged: entry.isSystemManaged,
      impact: entry.impact,
      value: isSecret ? null : rawValue,
      maskedValue: isSecret && isSet ? '********' : null,
      isSet,
      isCleared,
      updatedAt: valueRecord?.updatedAt ?? null,
      updatedBy: valueRecord?.updatedBy ?? null,
    };
  });
};

export const getConfigDetail = async (key: string): Promise<Record<string, unknown>> => {
  const definition = resolveDefinition(key);
  const record = await ConfigKey.findByPk(key);
  if (!record) {
    throw new HttpError(404, `Config key ${key} not found`);
  }
  const valueRecord = await ConfigValue.findByPk(key);
  const isSecret=record.isSecret||definition.isSecret===true;
  const isSet = hasStoredConfigValue(valueRecord, isSecret);
  const isCleared = Boolean(valueRecord) && !isSet;
  const cacheEntry = configCache.get(key);
  const rawValue = cacheEntry?.value ?? null;
  return {
    key: record.key,
    label: record.label,
    description: record.description,
    category: record.category,
    valueType: record.valueType,
    defaultValue: isSecret ? null : record.defaultValue,
    validationRules: record.validationRules,
    isSecret,
    isEditable: record.isEditable,
    isRevealable: record.isRevealable,
    isSystemManaged: record.isSystemManaged,
    impact: record.impact,
    value: isSecret ? null : rawValue,
    maskedValue: isSecret && isSet ? '********' : null,
    isSet,
    isCleared,
    updatedAt: valueRecord?.updatedAt ?? null,
    updatedBy: valueRecord?.updatedBy ?? null,
    fallbackValue: isSecret || cacheLoaded || valueRecord ? null : resolveFallbackRaw(definition),
  };
};

const validateProposedConfigValue = async (definition:ConfigDefinition,value:unknown,transaction?:Transaction):Promise<string|null> => {
  const rawValue=serializeValue(definition,value);
  validateValue(definition,rawValue);
  if(definition.key===RECOVERY_OFFER_CONFIG_KEY&&rawValue!==null){
    const ids=[...new Set(parseRecoveryOfferRules(rawValue).rules.map(rule=>rule.promotionId))];
    if(ids.length){
      const {default:Promotions}=await import('../models/StorefrontPromotion.js');
      const selected=await Promotions.findAll({attributes:['metadata'],where:{id:{[Op.in]:ids}},
        ...(transaction?{transaction,lock:transaction.LOCK.SHARE}:{})});
      if(selected.some(row=>isPersonalRecoveryPromotion(row.metadata)))throw new HttpError(400,'Choose reusable coupons for the recovery rules.');
    }
  }
  return rawValue;
};

export type ReviewedConfigChange={
  sourceHash:string;
  before:{key:string;label:string;description:string|null;category:string;valueType:string;impact:string;value:string|null;effectiveValue:unknown;stored:boolean;updatedAt:string|null;updatedBy:number|null};
  change:{value:string|null;effectiveValue:unknown;storesExplicitUnset:boolean};
};
async function reviewedConfigSource(key:string,transaction:Transaction,exclusive:boolean){
  const definition=resolveDefinition(key);
  // Credentials are never materialized in a model preview, even if a stale
  // database definition incorrectly claims they are ordinary settings.
  if(definition.isSecret)throw new HttpError(403,'Credential changes require the native secure Control Panel workflow.');
  const record=await ConfigKey.findByPk(key,{transaction,lock:exclusive?transaction.LOCK.UPDATE:transaction.LOCK.SHARE});
  if(!record)throw new HttpError(404,`Config key ${key} not found`);
  if(record.isSecret)throw new HttpError(403,'Credential changes require the native secure Control Panel workflow.');
  if(!record.isEditable||definition.isEditable===false)throw new HttpError(403,`${key} cannot be modified`);
  const existing=await ConfigValue.findByPk(key,{transaction,lock:exclusive?transaction.LOCK.UPDATE:transaction.LOCK.SHARE});
  const raw=existing?existing.value:resolveFallbackRaw(definition);
  const before={key,label:record.label,description:record.description,category:record.category,valueType:record.valueType,impact:record.impact,
    value:raw,effectiveValue:parseValue(definition,raw),stored:Boolean(existing),updatedAt:existing?.updatedAt?.toISOString()??null,updatedBy:existing?.updatedBy??null};
  const sourceHash=createHash('sha256').update(JSON.stringify({before,definition,metadata:{defaultValue:record.defaultValue,
    validationRules:record.validationRules,isEditable:record.isEditable,isSecret:record.isSecret,isSystemManaged:record.isSystemManaged,updatedAt:record.updatedAt?.toISOString()??null}})).digest('hex');
  return {definition,record,existing,before,sourceHash};
}
/** Pure version-bound validation; it neither updates the process cache nor
 * creates an override/history entry. The normal registry validators are reused. */
export async function previewReviewedConfigChange(key:string,value:unknown):Promise<ReviewedConfigChange>{
  const database=ConfigValue.sequelize;
  if(!database)throw new HttpError(503,'Configuration database unavailable.');
  return database.transaction(async transaction=>{
    const source=await reviewedConfigSource(key,transaction,false);
    const raw=await validateProposedConfigValue(source.definition,value,transaction);
    if(source.existing&&source.existing.value===raw)throw new HttpError(409,'The requested configuration override is already saved.');
    return {sourceHash:source.sourceHash,before:source.before,change:{value:raw,effectiveValue:parseValue(source.definition,raw),storesExplicitUnset:raw===null}};
  });
}

export const updateConfigValue = async (params: {
  key: string;
  value: unknown;
  actorId: number | null;
  reason?: string | null;
  reviewedSourceHash?: string;
}): Promise<Record<string, unknown>> => {
  if(params.reviewedSourceHash!==undefined){
    const transaction=managementConfigTransaction.getStore();
    if(!transaction||!/^[a-f0-9]{64}$/.test(params.reviewedSourceHash))throw new HttpError(403,'A reviewed change requires its native configuration transaction.');
    const source=await reviewedConfigSource(params.key,transaction,true);
    if(source.sourceHash!==params.reviewedSourceHash)throw new HttpError(409,'This setting changed. Review a fresh preview before applying the action.');
    const raw=await validateProposedConfigValue(source.definition,params.value,transaction);
    if(source.existing&&source.existing.value===raw)throw new HttpError(409,'The requested configuration override is already saved.');
    const values={value:raw,encryptedValue:null,encryptionIv:null,encryptionTag:null,updatedBy:params.actorId};
    const saved=source.existing?await source.existing.update(values,{transaction}):await ConfigValue.create({key:params.key,...values},{transaction});
    await ConfigHistory.create({key:params.key,actorId:params.actorId,oldValue:source.existing?source.before.value:null,newValue:raw,isSecret:false,reason:params.reason??null},{transaction});
    const updatedAt=saved.updatedAt??new Date();
    transaction.afterCommit(()=>{configCache.set(params.key,{value:raw,updatedAt,updatedBy:params.actorId});});
    return {key:params.key,label:source.record.label,description:source.record.description,category:source.record.category,valueType:source.record.valueType,
      impact:source.record.impact,value:raw,isSecret:false,isEditable:true,isSet:raw!==null,isCleared:raw===null,updatedAt,updatedBy:params.actorId};
  }
  if(params.key.startsWith('SYSTEM_MANAGEMENT_') || ['AFFILIATE_TAG_ASSIGNMENTS','AFFILIATE_LINK_DESTINATIONS'].includes(params.key))return withSystemManagementConfigLock(async()=>{
    const transaction=managementConfigTransaction.getStore()!,definition=resolveDefinition(params.key);
    const record=await ConfigKey.findByPk(params.key,{transaction});
    if(!record?.isEditable)throw new HttpError(403,'This configuration key is not editable.');
    const rawValue=serializeValue(definition,params.value);validateValue(definition,rawValue);
    const existing=await ConfigValue.findByPk(params.key,{transaction,lock:transaction.LOCK.UPDATE});
    const previousRaw=existing?.value??null;
    const encrypted=definition.isSecret&&rawValue!==null?encryptSecret(rawValue):null;
    const values={value:definition.isSecret?null:rawValue,encryptedValue:encrypted?.encryptedValue??null,encryptionIv:encrypted?.iv??null,encryptionTag:encrypted?.tag??null,updatedBy:params.actorId};
    if(existing)await existing.update(values,{transaction});else await ConfigValue.create({key:params.key,...values},{transaction});
    await ConfigHistory.create({key:params.key,actorId:params.actorId,oldValue:definition.isSecret?null:previousRaw,newValue:definition.isSecret?null:rawValue,isSecret:Boolean(definition.isSecret),reason:params.reason??null},{transaction});
    transaction.afterCommit(()=>{configCache.set(params.key,{value:rawValue,updatedAt:new Date(),updatedBy:params.actorId});});
    return {...record.toJSON(),value:definition.isSecret?null:rawValue,isSet:rawValue!==null,isCleared:rawValue===null,maskedValue:definition.isSecret&&rawValue!==null?'********':null,updatedBy:params.actorId};
  });
  const definition = resolveDefinition(params.key);
  const record = await ConfigKey.findByPk(params.key);
  if (!record) {
    throw new HttpError(404, `Config key ${params.key} not found`);
  }
  if (!record.isEditable) {
    throw new HttpError(403, `${params.key} cannot be modified`);
  }

  const rawValue = await validateProposedConfigValue(definition,params.value);

  const existing = await ConfigValue.findByPk(params.key);
  const previousRaw = existing ? configCache.get(params.key)?.value ?? null : null;

  if (rawValue === null) {
    const tombstone = {
      value: null,
      encryptedValue: null,
      encryptionIv: null,
      encryptionTag: null,
      updatedBy: params.actorId ?? null,
    };
    if (existing) {
      await existing.update(tombstone);
    } else {
      await ConfigValue.create({ key: params.key, ...tombstone });
    }
  } else if (definition.isSecret) {
    const encrypted = encryptSecret(rawValue);
    if (existing) {
      await existing.update({
        value: null,
        encryptedValue: encrypted.encryptedValue,
        encryptionIv: encrypted.iv,
        encryptionTag: encrypted.tag,
        updatedBy: params.actorId ?? null,
      });
    } else {
      await ConfigValue.create({
        key: params.key,
        value: null,
        encryptedValue: encrypted.encryptedValue,
        encryptionIv: encrypted.iv,
        encryptionTag: encrypted.tag,
        updatedBy: params.actorId ?? null,
      });
    }
  } else if (existing) {
    await existing.update({
      value: rawValue,
      encryptedValue: null,
      encryptionIv: null,
      encryptionTag: null,
      updatedBy: params.actorId ?? null,
    });
  } else {
    await ConfigValue.create({
      key: params.key,
      value: rawValue,
      encryptedValue: null,
      encryptionIv: null,
      encryptionTag: null,
      updatedBy: params.actorId ?? null,
    });
  }

  await ConfigHistory.create({
    key: params.key,
    actorId: params.actorId ?? null,
    oldValue: definition.isSecret ? null : previousRaw,
    newValue: definition.isSecret ? null : rawValue,
    isSecret: Boolean(definition.isSecret),
    reason: params.reason ?? null,
  });

  configCache.set(params.key, {
    value: rawValue,
    updatedAt: new Date(),
    updatedBy: params.actorId ?? null,
  });

  return getConfigDetail(params.key);
};

export const revealConfigSecret = async (key: string): Promise<{ value: string | null }> => {
  const definition = resolveDefinition(key);
  if (!definition.isSecret) {
    throw new HttpError(400, `${key} is not a secret config`);
  }
  if (definition.isRevealable === false) {
    throw new HttpError(403, `${key} cannot be revealed`);
  }
  const record = await ConfigValue.findByPk(key);
  if (!record || !record.encryptedValue || !record.encryptionIv || !record.encryptionTag) {
    return { value: null };
  }
  const value = decryptSecret({
    encryptedValue: record.encryptedValue,
    iv: record.encryptionIv,
    tag: record.encryptionTag,
  });
  return { value };
};

export const updateSystemConfigValues = async (params: {
  values: Record<string, unknown>;
  expectedValues?: Record<string, unknown>;
  /** Internal renewal guard. Never populated from an HTTP request. */
  expectedSecretFingerprints?: Record<string, string>;
  actorId: number | null;
  reason: string;
}): Promise<void> => {
  const entries = Object.entries(params.values).map(([key, value]) => {
    const definition = resolveDefinition(key);
    if (!definition.isSystemManaged) {
      throw new HttpError(403, `${key} is not system-managed`);
    }
    const rawValue = serializeValue(definition, value);
    validateValue(definition, rawValue);
    return { key, definition, rawValue };
  });
  if (entries.length === 0) {
    return;
  }

  const database = ConfigValue.sequelize;
  if (!database) {
    throw new HttpError(503, 'Config database is unavailable');
  }

  await database.transaction(async (transaction) => {
    for (const entry of entries) {
      const keyRecord = await ConfigKey.findByPk(entry.key, { transaction });
      if (!keyRecord) {
        throw new HttpError(404, `Config key ${entry.key} not found`);
      }
      const existing = await ConfigValue.findByPk(entry.key, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const previousRaw = existing?.value ?? null;
      const expectedFingerprint=params.expectedSecretFingerprints?.[entry.key];
      if(expectedFingerprint!==undefined){
        if(!entry.definition.isSecret)throw new HttpError(400,'Secret comparison requires a secret key.');
        const effective=existing?(existing.encryptedValue?decryptSecret({encryptedValue:existing.encryptedValue,iv:existing.encryptionIv!,tag:existing.encryptionTag!}):''):(resolveFallbackRaw(entry.definition)??'');
        if(createHash('sha256').update(effective).digest('hex')!==expectedFingerprint)throw new HttpError(409,'Connection changed. Check the current connection before renewing.');
      }
      if(params.expectedValues&&Object.prototype.hasOwnProperty.call(params.expectedValues,entry.key)){
        const expectedRaw=serializeValue(entry.definition,params.expectedValues[entry.key]);
        if(entry.definition.isSecret)throw new HttpError(400,'Secret configuration cannot use a client-supplied comparison value.');
        const effective=existing?existing.value:serializeValue(entry.definition,entry.definition.defaultValue);
        if(effective!==expectedRaw)throw new HttpError(409,'Configuration changed. Refresh before saving.');
      }
      const storedValue = entry.rawValue === null
        ? {
            value: null,
            encryptedValue: null,
            encryptionIv: null,
            encryptionTag: null,
            updatedBy: params.actorId,
          }
        : entry.definition.isSecret
          ? (() => {
              const encrypted = encryptSecret(entry.rawValue as string);
              return {
                value: null,
                encryptedValue: encrypted.encryptedValue,
                encryptionIv: encrypted.iv,
                encryptionTag: encrypted.tag,
                updatedBy: params.actorId,
              };
            })()
          : {
              value: entry.rawValue,
              encryptedValue: null,
              encryptionIv: null,
              encryptionTag: null,
              updatedBy: params.actorId,
            };

      if (existing) {
        await existing.update(storedValue, { transaction });
      } else {
        await ConfigValue.create({ key: entry.key, ...storedValue }, { transaction });
      }
      await ConfigHistory.create({
        key: entry.key,
        actorId: params.actorId,
        oldValue: entry.definition.isSecret ? null : previousRaw,
        newValue: entry.definition.isSecret ? null : entry.rawValue,
        isSecret: Boolean(entry.definition.isSecret),
        reason: params.reason,
      }, { transaction });
    }
  });

  const updatedAt = new Date();
  for (const entry of entries) {
    configCache.set(entry.key, {
      value: entry.rawValue,
      updatedAt,
      updatedBy: params.actorId,
    });
  }
};

export const getConfigHistory = async (key: string): Promise<ConfigHistory[]> => {
  await resolveDefinition(key);
  return ConfigHistory.findAll({
    where: { key },
    order: [['created_at', 'DESC']],
    limit: 50,
  });
};

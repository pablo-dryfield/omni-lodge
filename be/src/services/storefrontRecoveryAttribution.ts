import { RECOVERY_TRACKING_DEFAULTS } from '../config/storefrontRecoveryTrackingConfig.js';
import { getConfigValue } from './configService.js';

type Attribution = Record<string, unknown> | null | undefined;
type Metadata = Record<string, unknown> | null | undefined;
export type RecoveryEmailStage = 'first' | 'followup';
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;
type Campaign = Record<typeof UTM_KEYS[number], string> & {
  stage: RecoveryEmailStage; linkVersion: string | null; recordedAt: string;
};

export const recoveryEmailTracking = (stage: RecoveryEmailStage) => {
  const value = (key: keyof typeof RECOVERY_TRACKING_DEFAULTS) => {
    const raw = getConfigValue(key);
    return typeof raw === 'string' && raw.trim() ? raw.trim() : RECOVERY_TRACKING_DEFAULTS[key];
  };
  return {
    utm_source: value('STOREFRONT_RECOVERY_UTM_SOURCE'),
    utm_medium: value('STOREFRONT_RECOVERY_UTM_MEDIUM'),
    utm_campaign: value('STOREFRONT_RECOVERY_UTM_CAMPAIGN'),
    utm_content: value(stage === 'first' ? 'STOREFRONT_RECOVERY_FIRST_UTM_CONTENT' : 'STOREFRONT_RECOVERY_FOLLOWUP_UTM_CONTENT'),
  };
};

export const tagRecoveryEmailUrl = (url: string, stage: RecoveryEmailStage): string => {
  const result = new URL(url);
  Object.entries(recoveryEmailTracking(stage)).forEach(([key, value]) => result.searchParams.set(key, value));
  return result.toString();
};

const campaigns = (metadata: Metadata): Campaign[] => Array.isArray(metadata?.recoveryEmailCampaigns)
  ? metadata.recoveryEmailCampaigns.filter((entry): entry is Campaign => Boolean(entry && typeof entry === 'object'
    && UTM_KEYS.every(key => typeof entry[key] === 'string') && ['first', 'followup'].includes(entry.stage))) : [];

// Store only the coupon-preview version, never another copy of the cart access token.
export const recoveryCampaignMetadata = (metadata: Metadata, url: string, stage: RecoveryEmailStage) => {
  const query = new URL(url).searchParams;
  const campaign: Campaign = {
    stage, linkVersion: query.get('rt')?.split('.')[1] ?? null, recordedAt: new Date().toISOString(),
    utm_source: query.get('utm_source') ?? '', utm_medium: query.get('utm_medium') ?? '',
    utm_campaign: query.get('utm_campaign') ?? '', utm_content: query.get('utm_content') ?? '',
  };
  return { recoveryEmailCampaigns: [...campaigns(metadata), campaign].slice(-10) };
};

export const verifiedRecoveryEmailTouch = (
  metadata: Metadata, baseToken: string | null, token: string,
  query: Record<string, unknown>, now = new Date(),
) => {
  if (!baseToken || !token || token.split('.')[0] !== baseToken || token.split('.').length > 2) return null;
  const version = token.split('.')[1] ?? null;
  const campaign = [...campaigns(metadata)].reverse().find(entry => entry.linkVersion === version
    && UTM_KEYS.every(key => query[key] === entry[key]));
  if (!campaign) return null;
  const prior = metadata?.recoveryEmailTouch as Record<string, unknown> | undefined;
  return { ...campaign, firstOpenedAt: typeof prior?.firstOpenedAt === 'string' ? prior.firstOpenedAt : now.toISOString(),
    lastOpenedAt: now.toISOString() };
};

// Optional post-booking attribution must come from the current browser's
// measured request. A recovery email alone cannot restore a previous grant.
const restorableAcquisition = (value: Attribution) =>
  value?.utm_campaign === 'post_booking' && ['success_page', 'email_confirmation'].includes(String(value.utm_source))
    && !value.gclid && !value.gbraid && !value.wbraid && !value.ad_id ? null : value ?? null;

export const recoveryAcquisitionAttribution = (incoming: Attribution, saved: Attribution, metadata: Metadata): Attribution => {
  const touch = metadata?.recoveryEmailTouch as Record<string, unknown> | undefined;
  if (!touch) return incoming;
  const hasSource = Object.entries(incoming ?? {}).some(([key, value]) => Boolean(value)
    && (/^utm_/.test(key) || ['gclid', 'gbraid', 'wbraid', 'ad_id', 'source', 'medium', 'campaign'].includes(key)));
  const recoveryCampaign = UTM_KEYS.every(key => incoming?.[key] === touch[key]);
  return !hasSource || recoveryCampaign ? restorableAcquisition(saved) : incoming;
};

export const recoveryOrderAttributionMetadata = (metadata: Metadata) => metadata?.recoveryEmailTouch ? {
  recoveryEmailAttribution: metadata.recoveryEmailTouch,
  originalAcquisitionAttribution: restorableAcquisition(metadata.recoveryAcquisitionAttribution as Attribution),
} : {};

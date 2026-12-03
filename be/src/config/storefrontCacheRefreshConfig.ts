import type { ConfigDefinition } from './appConfigRegistry.js';

export const CACHE_REFRESH_TARGETS = {
  production: 'https://krawlthroughkrakow.com/wp-json/ktk-storefront-cache/v1/refresh',
  staging: 'https://krawlthroughkrakow.com/staging/wp-json/ktk-storefront-cache/v1/refresh',
} as const;
export type CacheRefreshEnvironment = keyof typeof CACHE_REFRESH_TARGETS;
export const CACHE_REFRESH_ZONE = '4303f6a45f815c5570bb4bba5f86a423';
export const CACHE_REFRESH_CONFIG: ConfigDefinition[] = [
  ...(['production', 'staging'] as const).flatMap(environment => {
    const prefix = `STOREFRONT_CACHE_${environment.toUpperCase()}`;
    return [
      { key: `${prefix}_ENABLED`, label: `KTK ${environment} automatic product cache refresh`, category: 'Website cache refresh', valueType: 'boolean' as const, defaultValue: false, impact: 'high' as const,
        description: `Refresh only the KTK ${environment} catalogue and changed public product pages after public catalogue changes. Uses a signed WordPress notification followed by scoped Cloudflare purges. Does not change products, orders, checkout, forms or consent. Disabled until its dedicated signing secret and the zone-limited purge token are configured. Applies on the next one-minute worker tick.` },
      { key: `${prefix}_SIGNING_SECRET`, label: `KTK ${environment} cache refresh signing secret`, category: 'Website cache refresh', valueType: 'string' as const, defaultValue: null, isSecret: true, impact: 'high' as const,
        description: `Dedicated HMAC secret shared only with KTK ${environment} WordPress. Keep separate from enquiry, payment and other integration credentials. Applies on the next worker tick.`, validation: { minLength: 32, maxLength: 256 } },
    ];
  }),
  { key: 'STOREFRONT_CACHE_CLOUDFLARE_TOKEN', label: 'KTK Cloudflare cache purge token', category: 'Website cache refresh', valueType: 'string', defaultValue: null, isSecret: true, impact: 'high',
    description: 'Runtime API token restricted to Cache Purge for the krawlthroughkrakow.com zone only. The worker cannot edit DNS, rules or account settings. Never use a Global API key or the interactive MCP OAuth token. Applies on the next worker tick.', validation: { minLength: 20, maxLength: 512 } },
  { key: 'STOREFRONT_CACHE_POLL_SECONDS', label: 'KTK public catalogue check interval', category: 'Website cache refresh', valueType: 'number', defaultValue: 60, impact: 'low',
    description: 'Minimum seconds between background catalogue checks. Product saves also request an immediate check. Inventory quantities are excluded, so ordinary sales do not purge pages. Applies without restart.', validation: { integer: true, min: 30, max: 3600 } },
  { key: 'STOREFRONT_CACHE_MAX_FAILURES', label: 'KTK cache refresh failure limit', category: 'Website cache refresh', valueType: 'number', defaultValue: 5, impact: 'medium',
    description: 'Failed delivery attempts per content revision before pausing that target. Successful phases are retained. The next actual catalogue change starts a new revision. Applies on the next worker tick.', validation: { integer: true, min: 1, max: 10 } },
];

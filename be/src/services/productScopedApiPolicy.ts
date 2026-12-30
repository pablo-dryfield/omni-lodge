// A product-restricted account cannot opt into a company-wide endpoint by
// adding a menu permission or crafting a request. New endpoints are denied
// until their server-side isolation has been reviewed.
import { mcpOwnAccessRoute } from './mcp/ownAccessPolicy.js';
export const PRODUCT_SCOPED_PAGES = new Set([
  'dashboard', 'bookings', 'bookings-manifest', 'settings', 'settings-users', 'settings-products',
  'settings-product-prices', 'settings-product-addons', 'finance',
]);
export const PRODUCT_SCOPED_MODULES = new Set([
  'booking-management', 'booking-manifest', 'user-directory', 'product-catalog',
  'product-price-management', 'product-addon-management', 'finance-reports',
]);

export type ScopedApiRoute = { resource: string; module?: string; id?: number; passthrough?: boolean; action?: string };
export function productScopedApiRoute(method: string, path: string): ScopedApiRoute | null {
  if(mcpOwnAccessRoute(method,path))return {resource:'mcp-own-access',passthrough:true};
  // Partner routes independently authorize exact company membership on every operation.
  // Product-scoped users receive no company-wide partner administration rights.
  if (/^\/api\/partners(?:\/|$)/.test(path)) return { resource: 'partners', passthrough: true };
  const read = method === 'GET';
  if ((read && path === '/api/bookings/counter-reconciliation') ||
    (method === 'POST' && (path === '/api/bookings/counter-reconciliation/bulk' || /^\/api\/bookings\/counter-reconciliation\/[1-9]\d*$/.test(path)))) {
    if (!read && path !== '/api/bookings/counter-reconciliation/bulk' && !Number.isSafeInteger(Number(path.split('/').at(-1)))) return null;
    return { resource: 'counter-reconciliation', module: 'booking-management', passthrough: true, action: read ? 'view' : 'update' };
  }
  if (read && path === '/api/bookings/pending-external-refunds') {
    return { resource: 'pending-external-refunds', module: 'booking-management', passthrough: true };
  }
  if (['PATCH', 'DELETE'].includes(method) && /^\/api\/bookings\/[1-9]\d*\/addon-refund-actions\/[^/]+$/.test(path)) {
    return { resource: 'external-refund-action', module: 'booking-management', passthrough: true, action: 'update' };
  }
  const amendment = (read ? /^\/api\/bookings\/([1-9]\d*)\/amend-products$/
    : method === 'POST' ? /^\/api\/bookings\/([1-9]\d*)\/direct-actions\/amend$/ : null)?.exec(path);
  if (amendment && Number.isSafeInteger(Number(amendment[1]))) {
    return { resource: 'booking-amendment', module: 'booking-management', id: Number(amendment[1]), passthrough: true, action: 'update' };
  }
  const localAction = (read ? /^\/api\/bookings\/([1-9]\d*)\/local-actions\/preview$/
    : method === 'POST' ? /^\/api\/bookings\/([1-9]\d*)\/local-actions\/(?:amend|cancel)$/ : null)?.exec(path);
  if (localAction) {
    const id = Number(localAction[1]);
    return Number.isSafeInteger(id)
      ? { resource: 'booking-local-action', module: 'booking-management', id, passthrough: true, action: 'update' } : null;
  }
  const cancellation = method === 'POST' ? /^\/api\/bookings\/([1-9]\d*)\/direct-actions\/cancellation$/.exec(path) : null;
  if (cancellation) {
    const id = Number(cancellation[1]);
    // The controller additionally checks the current Food Tour management role,
    // Direct channel, actual product type, and refund eligibility before Stripe.
    return Number.isSafeInteger(id)
      ? { resource: 'booking-cancellation', module: 'booking-management', id, passthrough: true, action: 'update' }
      : null;
  }
  const refund = (method === 'GET' ? /^\/api\/bookings\/([1-9]\d*)\/partial-refund-preview$/
    : method === 'POST' ? /^\/api\/bookings\/([1-9]\d*)\/direct-actions\/partial-refund$/ : null)?.exec(path);
  if (refund) {
    const id = Number(refund[1]);
    // Both handlers validate the current management role, actual Food Tour
    // product assignment and supported channel before contacting Stripe.
    return Number.isSafeInteger(id)
      ? { resource: 'booking-refund', module: 'booking-management', id, passthrough: true, action: 'update' }
      : null;
  }
  if ((read && /^\/api\/bookings\/emails\/(?:mailbox|(?:gmail\/)?[^/]+\/preview)$/.test(path)) ||
    (method === 'POST' && /^\/api\/bookings\/emails\/(?:send|render-preview|[^/]+\/reprocess)$/.test(path))) {
    return { resource: 'booking-email', module: 'booking-management', passthrough: true,
      action: read || path.endsWith('/render-preview') ? 'view' : path.endsWith('/reprocess') ? 'update' : 'create' };
  }
  if ((path === '/api/email-templates' && ['GET', 'POST'].includes(method)) ||
    (method === 'PATCH' && /^\/api\/email-templates\/[1-9]\d*$/.test(path))) {
    return { resource: 'email-templates', module: 'booking-management', passthrough: true,
      action: read ? 'view' : method === 'POST' ? 'create' : 'update' };
  }
  // Self-service onboarding is not company administration. The controller
  // checks the action's type, active window and authenticated-user audience.
  const profileAction = method === 'POST'
    ? /^\/api\/required-actions\/actions\/([1-9]\d*)\/(?:profile-fields|prompted)$/.exec(path)
    : null;
  if (profileAction) {
    const id = Number(profileAction[1]);
    return Number.isSafeInteger(id) ? { resource: 'profile-requirement', id, passthrough: true } : null;
  }
  if (read && path === '/api/reports/home-preferences') return { resource: 'home' };
  if (read && ['/api/session', '/api/session/profile-photo', '/api/session/staff-free-entries', '/api/accessControl/me',
    '/api/required-actions/me', '/api/notifications', '/api/currencies/options'].includes(path)) {
    return { resource: 'personal', passthrough: true };
  }
  if (method === 'POST' && path === '/api/notifications/read-all') return { resource: 'personal', passthrough: true };
  if (read && path === '/api/finance/reports') return { resource: 'finance', module: 'finance-reports' };
  if (['POST', 'DELETE'].includes(method) && /^\/api\/products\/[1-9]\d*\/media$/.test(path)) {
    return { resource: 'product-media', module: 'product-catalog', passthrough: true, action: 'update' };
  }
  if (read && (path === '/api/bookings' || path === '/api/bookings/manifest' || /^\/api\/bookings\/[1-9]\d*\/details$/.test(path))) {
    return { resource: 'bookings', module: 'booking-management', passthrough: true };
  }
  const match = /^\/api\/(users|userTypes|productTypes|products|productPrices|productAddons|addons)(?:\/([1-9]\d*|active))?$/.exec(path);
  if (!match) return null;
  const resource = match[1];
  const suffix = match[2];
  const id = suffix && suffix !== 'active' ? Number(suffix) : undefined;
  if (id !== undefined && !Number.isSafeInteger(id)) return null;
  const modules: Record<string, string> = {
    users: 'user-directory', products: 'product-catalog', productPrices: 'product-price-management',
    productAddons: 'product-addon-management', addons: 'product-addon-management',
  };
  if (resource === 'users' && !['GET', 'POST', 'PUT'].includes(method)) return null; // Deactivate; never destroy history.
  if (resource === 'userTypes' && !read && !((method === 'POST' && !suffix) || (method === 'PUT' && id !== undefined))) return null;
  if (['productTypes', 'addons'].includes(resource) && !read) return null;
  if (suffix === 'active' && (!read || !['users', 'products'].includes(resource))) return null;
  if (!read && !['POST', 'PUT', 'DELETE'].includes(method)) return null;
  if (!read && ((method === 'POST' && id !== undefined) || (method !== 'POST' && id === undefined))) return null;
  if (resource === 'userTypes' && !read) return { resource, module: 'user-directory', action: method === 'POST' ? 'create' : 'update', ...(id ? { id } : {}) };
  return { resource, module: modules[resource], id, passthrough: resource === 'products' };
}

/** Empty/unassigned and shared roles never qualify for delegated management. */
export const isExclusiveProductScope = (candidate: number[], allowed: number[]): boolean =>
  candidate.length > 0 && candidate.every(id => allowed.includes(id));

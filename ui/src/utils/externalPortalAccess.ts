export const isExternalPortalRole = (role: string | null | undefined): boolean =>
  ['affiliate', 'partner'].includes(String(role ?? '').trim().toLowerCase());

export function externalPortalPageAllowed(role: string | null | undefined, pathname: string, linkedPartner: boolean): boolean {
  if (!isExternalPortalRole(role)) return true;
  const normalizedRole = String(role).trim().toLowerCase();
  const path = pathname.replace(/\/+$/, '');
  if (['/account', '/privacy-policy', '/data-deletion', '/terms', '/mcp/connect', '/mcp/connections'].includes(path)) return true;
  if(/^\/mcp\/actions\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(path))return true;
  if (path === '/affiliates') return normalizedRole === 'affiliate';
  return path === '/partners' && (normalizedRole === 'partner' || linkedPartner);
}

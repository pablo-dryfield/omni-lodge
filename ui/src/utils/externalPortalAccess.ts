export const isExternalPortalRole = (role: string | null | undefined): boolean =>
  ['affiliate', 'partner'].includes(String(role ?? '').trim().toLowerCase());

export function externalPortalPageAllowed(role: string | null | undefined, pathname: string, linkedPartner: boolean): boolean {
  if (!isExternalPortalRole(role)) return true;
  const normalizedRole = String(role).trim().toLowerCase();
  const path = pathname.replace(/\/+$/, '');
  if (['/account', '/privacy-policy', '/data-deletion', '/terms'].includes(path)) return true;
  if (path === '/affiliates') return normalizedRole === 'affiliate';
  return path === '/partners' && (normalizedRole === 'partner' || linkedPartner);
}

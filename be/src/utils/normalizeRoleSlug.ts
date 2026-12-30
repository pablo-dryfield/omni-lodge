/** Shared account-role spelling used by normal requests and MCP grants. */
export function normalizeRoleSlug(value?: string | null): string | null {
  if (!value) return null;
  const withHyphens = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  const collapsed = withHyphens.replace(/-/g, '');
  if (collapsed === 'administrator') return 'admin';
  if (collapsed === 'assistantmanager' || collapsed === 'assistmanager') return 'assistant-manager';
  if (collapsed === 'mgr' || collapsed === 'manager') return 'manager';
  return withHyphens;
}

import { MCP_CONFIG, parseMcpRedirects } from '../../config/mcpConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from '../configService.js';
import HttpError from '../../errors/HttpError.js';
export const MCP_SCOPES=['app:read','app:write','offline_access'];
export async function mcpSettings(requireEnabled=true){
  await refreshConfigCacheKeys(MCP_CONFIG.map(c=>c.key));
  const enabled=getConfigValue('MCP_INTEGRATION_ENABLED')===true;
  const companyId=String(getConfigValue('MCP_COMPANY_ID')??'');
  const configuredOrigin=String(getConfigValue('MCP_PUBLIC_ORIGIN')??'').replace(/\/$/,'');
  const url=new URL(configuredOrigin),origin=url.origin;
  if(url.pathname!=='/'||url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||process.env.NODE_ENV!=='production'&&url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw new HttpError(503,'Configure a valid public MCP origin.');
  if(requireEnabled&&(!enabled||!/^[a-f0-9-]{36}$/.test(companyId)))throw new HttpError(503,'The application MCP connection is suspended or not configured.');
  return {enabled,companyId,origin,resource:origin+'/api/mcp',issuer:origin+'/api/mcp/oauth',writes:getConfigValue('MCP_WRITES_ENABLED')===true,
    redirects:parseMcpRedirects(getConfigValue('MCP_OAUTH_ALLOWED_REDIRECTS')),
    accessMinutes:Number(getConfigValue('MCP_ACCESS_TOKEN_MINUTES')),refreshDays:Number(getConfigValue('MCP_REFRESH_TOKEN_DAYS')),
    approvalMinutes:Number(getConfigValue('MCP_APPROVAL_MINUTES')),maxClients:Number(getConfigValue('MCP_MAX_CLIENTS')),timeoutMs:Number(getConfigValue('MCP_OPERATION_TIMEOUT_MS')),
    delegationSeconds:Number(getConfigValue('MCP_DELEGATION_SECONDS')),responseBytes:Number(getConfigValue('MCP_RESPONSE_MAX_BYTES')),duplicateMinutes:Number(getConfigValue('MCP_DUPLICATE_WINDOW_MINUTES')),
    maintenanceMinutes:Number(getConfigValue('MCP_MAINTENANCE_INTERVAL_MINUTES')),staleMinutes:Number(getConfigValue('MCP_STALE_OPERATION_MINUTES')),authRetentionDays:Number(getConfigValue('MCP_AUTH_RETENTION_DAYS'))};
}

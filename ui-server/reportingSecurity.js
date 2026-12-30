import { createProxyMiddleware } from 'http-proxy-middleware';
import { stripInboundTelemetryCredential } from './telemetrySecurity.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const DEFAULT_PUBLIC_ORIGIN = 'https://omni-lodge.com';
const DEFAULT_DEVELOPMENT_ORIGIN = 'http://localhost:3005';

export const UI_CONTENT_SECURITY_POLICY = [
  "script-src 'self' 'wasm-unsafe-eval' https://connect.facebook.net https://static.cloudflareinsights.com/beacon.min.js https://static.cloudflareinsights.com/beacon.min.js/",
  "worker-src 'self'",
  "connect-src 'self' https://omni-lodge.com https://connect.facebook.net https://graph.facebook.com https://www.facebook.com https://web.facebook.com https://www.googleapis.com https://content.googleapis.com",
  "frame-src 'self' https://system.omni-lodge.com blob: data: https://www.facebook.com https://web.facebook.com",
  'report-uri /api/client-errors/browser-reports',
  'report-to csp-endpoint',
].join('; ');

const normalizeHostname = (value) => String(value || '')
  .toLowerCase()
  .replace(/^\[|\]$/g, '');

export const resolvePublicReportingOrigin = ({
  configuredOrigin,
  environment = 'production',
  developmentOrigin = DEFAULT_DEVELOPMENT_ORIGIN,
} = {}) => {
  const production = String(environment).toLowerCase() === 'production';
  const fallbackOrigin = production ? DEFAULT_PUBLIC_ORIGIN : developmentOrigin;
  try {
    const candidate = new URL(configuredOrigin || fallbackOrigin);
    const secure = candidate.protocol === 'https:';
    const localDevelopment = !production
      && candidate.protocol === 'http:'
      && LOOPBACK_HOSTS.has(normalizeHostname(candidate.hostname));
    if ((!secure && !localDevelopment) || candidate.username || candidate.password) {
      throw new Error('Unsafe reporting origin');
    }
    return candidate.origin;
  } catch {
    if (!production) {
      try {
        const localFallback = new URL(developmentOrigin || DEFAULT_DEVELOPMENT_ORIGIN);
        if (
          localFallback.protocol === 'http:'
          && LOOPBACK_HOSTS.has(normalizeHostname(localFallback.hostname))
          && !localFallback.username
          && !localFallback.password
        ) {
          return localFallback.origin;
        }
      } catch {
        // Fall through to the fixed loopback default.
      }
      return DEFAULT_DEVELOPMENT_ORIGIN;
    }
    return DEFAULT_PUBLIC_ORIGIN;
  }
};

export const buildBrowserReportUrl = (options = {}) =>
  new URL(
    '/api/client-errors/browser-reports',
    resolvePublicReportingOrigin(options),
  ).toString();


// Keep public OAuth metadata handling in this existing, allowlisted runtime
// module. New standalone runtime paths require a separate host-policy upgrade.
const MCP_METADATA_PATHS = new Set([
  '/.well-known/oauth-authorization-server/api/mcp/oauth',
  '/.well-known/oauth-protected-resource/api/mcp',
]);
export const isMcpMetadataPath = requestPath => MCP_METADATA_PATHS.has(requestPath.split('?')[0]);
export function createMcpMetadataProxy(onError, { target = 'http://127.0.0.1:3001' } = {}) {
  const endpoint = new URL(target);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.origin !== target) {
    throw new Error('Metadata proxy target must be an HTTP loopback origin.');
  }
  const proxy = createProxyMiddleware({
    target, changeOrigin: false, proxyTimeout: 10000,
    pathRewrite: (_path, req) => req.originalUrl.split('?')[0],
    on: {
      proxyReq: req => {
        req.removeHeader('authorization');
        req.removeHeader('cookie');
        stripInboundTelemetryCredential(req);
      },
      error: (error, req, res) => {
        try { onError?.(error, req, 502, 'mcp-metadata-proxy'); } catch { /* Reporting cannot prevent a bounded response. */ }
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ message: 'Connection metadata is temporarily unavailable.' }));
      },
    },
  });
  return (req, res, next) => {
    if (!isMcpMetadataPath(req.path)) return next();
    if (!['GET', 'HEAD'].includes(req.method)) {
      res.setHeader('Allow', 'GET, HEAD'); res.status(405).end(); return;
    }
    return proxy(req, res, next);
  };
}

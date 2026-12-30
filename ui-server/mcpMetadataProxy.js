import { createProxyMiddleware } from 'http-proxy-middleware';
import { stripInboundTelemetryCredential } from './telemetrySecurity.js';
const paths=new Set(['/.well-known/oauth-authorization-server/api/mcp/oauth','/.well-known/oauth-protected-resource/api/mcp']);
export const isMcpMetadataPath=path=>paths.has(path.split('?')[0]);
export function createMcpMetadataProxy(onError,{target='http://127.0.0.1:3001'}={}){
  const endpoint=new URL(target);if(endpoint.protocol!=='http:'||endpoint.hostname!=='127.0.0.1'||endpoint.origin!==target)throw new Error('Metadata proxy target must be an HTTP loopback origin.');
  const proxy=createProxyMiddleware({target,changeOrigin:false,proxyTimeout:10000,
    pathRewrite:(_path,req)=>req.originalUrl.split('?')[0],
    on:{proxyReq:req=>{req.removeHeader('authorization');req.removeHeader('cookie');stripInboundTelemetryCredential(req);},
      error:(error,req,res)=>{try{onError?.(error,req,502,'mcp-metadata-proxy');}catch{}if(!res.headersSent)res.writeHead(502,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({message:'Connection metadata is temporarily unavailable.'}));}}});
  return (req,res,next)=>{if(!isMcpMetadataPath(req.path))return next();if(!['GET','HEAD'].includes(req.method)){res.setHeader('Allow','GET, HEAD');res.status(405).end();return;}return proxy(req,res,next);};
}

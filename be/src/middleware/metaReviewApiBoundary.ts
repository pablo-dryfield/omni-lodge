import type {Response} from 'express';
import type {AuthenticatedRequest} from '../types/AuthenticatedRequest.js';
export function metaReviewerApiAllowed(method:string,url:string):boolean{
  const path=url.split('?')[0].replace(/\/+$/,'');
  if(method==='GET'&&['/api/meta-review/status','/api/meta-review/operations'].includes(path))return true;
  if(method==='GET'&&/^\/api\/meta-review\/operations\/[a-f0-9-]{36}$/.test(path))return true;
  if(method==='POST'&&(['/api/meta-review/prepare','/api/meta-review/challenges'].includes(path)||/^\/api\/meta-review\/operations\/[a-f0-9-]{36}\/execute$/.test(path)))return true;
  if(method==='POST'&&path==='/api/users/logout')return true;
  return method==='GET'&&['/api/session','/api/session/profile-photo','/api/accessControl/me','/api/required-actions/me'].includes(path);
}
export function enforceMetaReviewerApiBoundary(req:AuthenticatedRequest,res:Response):boolean{
  if(req.authContext?.roleSlug!=='meta-reviewer')return true;
  res.setHeader('Cache-Control','private, no-store');
  if(metaReviewerApiAllowed(req.method,req.originalUrl??''))return true;
  res.status(403).json([{message:'This account can access the restricted Meta review workspace only.'}]);return false;
}

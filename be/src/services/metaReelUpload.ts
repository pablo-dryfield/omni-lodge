import {createHash} from 'node:crypto';
import {promises as fs} from 'node:fs';
import type {ReadStream} from 'node:fs';
import {MetaApiError,type MetaApiRequest} from './metaApiPolicy.js';

/** A server-created, private materialization. HTTP callers cannot supply this. */
export type MetaReelFile={path:string;bytes:number;sha256:string};
export function validateReelUploadBody(body:Record<string,unknown>){
  if(body.upload_mode==='binary'){
    if(Object.keys(body).sort().join(',')!=='file_sha256,file_size,upload_mode'||!Number.isSafeInteger(body.file_size)||Number(body.file_size)<=0||typeof body.file_sha256!=='string'||!/^[a-f0-9]{64}$/.test(body.file_sha256))throw new MetaApiError(400,'Use the approved video size and SHA-256 for a binary Reel upload.');
    return;
  }
  if(Object.keys(body).length!==1||typeof body.file_url!=='string')throw new MetaApiError(400,'Choose an HTTPS final video URL or an approved Planner file.');
  try{const u=new URL(body.file_url);if(u.protocol!=='https:'||u.username||u.password||body.file_url.length>2000||/[\r\n]/.test(body.file_url))throw new Error();}
  catch{throw new MetaApiError(400,'Choose an HTTPS final video URL.');}
}
export function assertReelFileBinding(request:MetaApiRequest,file?:MetaReelFile){
  if(request.feature!=='pages'||request.presetId!=='upload-reel-file'){
    if(file)throw new MetaApiError(400,'Private video bytes are limited to the owned Page Reel upload.');
    return;
  }
  if(request.body.upload_mode!=='binary'){
    if(file)throw new MetaApiError(400,'A private upload cannot replace a URL upload preview.');
    return;
  }
  validateReelUploadBody(request.body);
  if(request.feature!=='pages'||request.presetId!=='upload-reel-file'||!file||file.bytes!==request.body.file_size||file.sha256!==request.body.file_sha256)throw new MetaApiError(409,'This binary upload must run through its approved Planner file.');
}
/** Hash and stream the same open file descriptor; never download a caller URL. */
export async function openReelFile(request:MetaApiRequest,file:MetaReelFile){
  assertReelFileBinding(request,file);
  const handle=await fs.open(file.path,'r');let stream:ReadStream|undefined;
  try{
    const before=await handle.stat();
    if(!before.isFile()||before.size!==file.bytes)throw new Error('size');
    const hash=createHash('sha256');
    for await(const chunk of handle.createReadStream({autoClose:false,start:0}))hash.update(chunk);
    const after=await handle.stat();
    if(hash.digest('hex')!==file.sha256||after.size!==before.size||after.mtimeMs!==before.mtimeMs)throw new Error('hash');
    stream=handle.createReadStream({autoClose:false,start:0});
    return {stream,close:async()=>{stream?.destroy();await handle.close();}};
  }catch{await handle.close();throw new MetaApiError(409,'The private video no longer matches the approved upload.');}
}

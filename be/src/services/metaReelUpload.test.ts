/** @jest-environment node */
import {createHash} from 'node:crypto';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import type {MetaApiConfig} from '../config/metaApiConfig.js';
import {parseMetaRequest,metaRequestDigest,type MetaApiRequest} from './metaApiPolicy.js';
import {performMetaGraphRequest} from './metaApiTransport.js';
import {validateReelUploadBody,type MetaReelFile} from './metaReelUpload.js';

const bytes=Buffer.from('approved synthetic private video bytes');
const sha256=createHash('sha256').update(bytes).digest('hex');
const config={pageId:'123',version:'v25.0',threadsVersion:'v1.0',appId:'',appSecret:'',threadsAppSecret:'',instagramAppSecret:'',webhookVerifyToken:'',tokens:{page:'synthetic-page-token-only'},timeoutMs:5000} as unknown as MetaApiConfig;
const request=()=>parseMetaRequest({feature:'pages',credential:'page',assetId:'123',method:'POST',path:'777/upload',presetId:'upload-reel-file',query:{},body:{upload_mode:'binary',file_size:bytes.length,file_sha256:sha256},reason:'Synthetic upload verification'});
let directory:string,file:MetaReelFile;
beforeEach(async()=>{directory=await fs.mkdtemp(path.join(os.tmpdir(),'omni-reel-test-'));file={path:path.join(directory,'private.mp4'),bytes:bytes.length,sha256};await fs.writeFile(file.path,bytes);});
afterEach(async()=>{expect(path.dirname(path.resolve(directory))).toBe(path.resolve(os.tmpdir()));expect(path.basename(directory)).toMatch(/^omni-reel-test-/);await fs.rm(directory,{recursive:true,force:true});});

test('streams exact approved bytes through real HTTP with the official binary headers',async()=>{
  let received=Buffer.alloc(0),calls=0;
  const server=http.createServer(async(req,res)=>{for await(const chunk of req)received=Buffer.concat([received,chunk]);expect(req.headers.offset).toBe('0');expect(req.headers.file_size).toBe(String(bytes.length));expect(req.headers['content-length']).toBe(String(bytes.length));expect(req.headers.file_url).toBeUndefined();res.setHeader('Content-Type','application/json');res.end(JSON.stringify({success:true}));});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const fetchImpl:typeof fetch=async(url,init)=>{calls++;expect(new URL(String(url)).hostname).toBe('rupload.facebook.com');expect(new URL(String(url)).pathname).toBe('/video-upload/v25.0/777');expect(new URL(String(url)).search).toBe('');expect((init?.headers as Record<string,string>).Authorization).toBe('OAuth synthetic-page-token-only');return fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port,init);};
    const result=await performMetaGraphRequest(config,request(),fetchImpl,file);expect(result.errorCode).toBeNull();expect(result.uncertain).toBe(false);expect(calls).toBe(1);expect(received).toEqual(bytes);
  }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});
test('metadata cannot substitute a local path, omit the private server binding or change its digest',async()=>{
  expect(()=>validateReelUploadBody({...request().body,path:'/etc/passwd'})).toThrow();
  await expect(performMetaGraphRequest(config,request(),jest.fn())).rejects.toThrow(/approved Planner/);
  await expect(performMetaGraphRequest(config,request(),jest.fn(),{...file,sha256:'a'.repeat(64)})).rejects.toThrow(/approved Planner/);
  const url={...request(),body:{file_url:'https://example.invalid/video.mp4'}};expect(metaRequestDigest(request())).not.toBe(metaRequestDigest(url));
});
test('a same-size private-file mutation fails before any provider request',async()=>{
  await fs.writeFile(file.path,Buffer.alloc(bytes.length,1));const network=jest.fn();const result=await performMetaGraphRequest(config,request(),network,file);expect(network).not.toHaveBeenCalled();expect(result.errorCode).toBe('invalid_upload');expect(result.uncertain).toBe(false);
});
test('a dropped upload or server error is uncertain and is never retried',async()=>{
  let calls=0;const failure:typeof fetch=async()=>{calls++;throw Error('Synthetic interrupted upload');};const result=await performMetaGraphRequest(config,request(),failure,file);expect(calls).toBe(1);expect(result.uncertain).toBe(true);
  const serverError=await performMetaGraphRequest(config,request(),async()=>new Response(JSON.stringify({error:{code:1,message:'Synthetic failure'}}),{status:503}),file);expect(serverError.uncertain).toBe(true);
});
test('URL uploads retain their existing contract; private bytes cannot replace their preview',async()=>{
  const url:MetaApiRequest={...request(),body:{file_url:'https://example.invalid/video.mp4'}};let calls=0;
  const result=await performMetaGraphRequest(config,url,async(_url,init)=>{calls++;expect((init?.headers as Record<string,string>).file_url).toBe(url.body.file_url);expect(init?.body).toBeUndefined();return new Response('{"success":true}',{status:200});});expect(calls).toBe(1);expect(result.errorCode).toBeNull();await expect(performMetaGraphRequest(config,url,jest.fn(),file)).rejects.toThrow(/replace a URL/);
});

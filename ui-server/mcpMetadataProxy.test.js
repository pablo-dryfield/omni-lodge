import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {createMcpMetadataProxy,isMcpMetadataPath} from './reportingSecurity.js';
test('only fixed public metadata is forwarded, with browser and private trust credentials removed',async()=>{
  let observed;
  const backend=http.createServer((req,res)=>{observed={url:req.url,headers:req.headers};res.setHeader('content-type','application/json');res.end(JSON.stringify({resource:'synthetic'}));});
  await new Promise(resolve=>backend.listen(0,'127.0.0.1',resolve));
  const app=express();app.use(createMcpMetadataProxy(undefined,{target:'http://127.0.0.1:'+backend.address().port}));app.use((_req,res)=>res.status(404).end());
  const frontend=app.listen(0,'127.0.0.1');await new Promise(resolve=>frontend.once('listening',resolve));
  try{
    const base='http://127.0.0.1:'+frontend.address().port,path='/.well-known/oauth-protected-resource/api/mcp';
    const result=await fetch(base+path+'?ignored=1',{headers:{authorization:'Bearer synthetic-only',cookie:'synthetic-only=1','x-omnilodge-internal-telemetry':'synthetic-only'}});
    assert.equal(result.status,200);assert.deepEqual(await result.json(),{resource:'synthetic'});assert.equal(observed.url,path);
    assert.equal(observed.headers.authorization,undefined);assert.equal(observed.headers.cookie,undefined);assert.equal(observed.headers['x-omnilodge-internal-telemetry'],undefined);
    assert.equal((await fetch(base+path,{method:'POST'})).status,405);
    assert.equal((await fetch(base+'/.well-known/anything-else')).status,404);
    assert.equal(isMcpMetadataPath(path+'/extra'),false);
    assert.throws(()=>createMcpMetadataProxy(undefined,{target:'https://attacker.invalid'}));
  }finally{frontend.closeAllConnections();backend.closeAllConnections();await Promise.all([new Promise(resolve=>frontend.close(resolve)),new Promise(resolve=>backend.close(resolve))]);}
});

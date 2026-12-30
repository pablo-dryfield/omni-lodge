import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const digest=value=>createHash('sha256').update(JSON.stringify(value,(_key,v)=>typeof v==='string'?v.replace(/\r\n/g,'\n'):v)).digest('hex').slice(0,20);
export function classifiedSurfaces(audit){
  const rows=[];
  const add=(kind,file,detail)=>rows.push({kind,file,key:`${kind}:${file}:${digest(detail)}`,detail});
  for(const r of audit.routes)add('endpoint',r.file,{method:r.method,path:r.path,paths:r.resolvedPaths,handlers:r.handlers,guards:r.inheritedGuards});
  for(const p of audit.pages)add('page',p.file,{path:p.path,index:p.index,components:p.elementComponents});
  for(const a of [...audit.uiActions,...audit.uiControls])add('ui',a.file,{component:a.component,tag:a.tag,attributes:a.attributes,handler:a.handler});
  for(const j of audit.jobs)add('job',j.file,{function:j.function,scheduler:j.scheduler,pattern:j.pattern,callbacks:j.callbacks});
  for(const c of audit.configuration)add('configuration',c.file,{key:c.key,properties:c.properties});
  for(const m of audit.models)add('model',m.file,{name:m.name,properties:m.properties});
  for(const r of audit.relationships)add('relationship',r.file,{model:r.model,relationship:r.relationship,target:r.target,options:r.options});
  for(const a of audit.nonExpressOperations)add('operations',a.file,{condition:a.condition});
  const unique=new Map();for(const r of rows){const found=unique.get(r.key);if(found)found.count++;else unique.set(r.key,{...r,count:1});}
  return [...unique.values()].sort((a,b)=>a.key.localeCompare(b.key));
}
export function compareClassification(actual,reviewed){
  const known=new Map(reviewed.map(r=>[r.key,r]));
  return actual.filter(r=>{const old=known.get(r.key);return !old||old.count!==r.count||!['eligible','protocol','restricted','ui-only','data-contract'].includes(old.classification)||typeof old.reason!=='string'||!old.reason||typeof old.resolution!=='string'||!old.resolution;});
}
async function main(){
  const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),temp=fs.mkdtempSync(path.join(os.tmpdir(),'omnilodge-mcp-audit-'));
  try{
    execFileSync(process.execPath,[path.join(root,'scripts/mcp/audit-application.mjs'),'--output',temp],{cwd:root,stdio:'pipe'});
    const audit=JSON.parse(fs.readFileSync(path.join(temp,'application-surface.json'),'utf8')),actual=classifiedSurfaces(audit),target=path.join(root,'docs/mcp/surface-classification.json');
    if(process.argv.includes('--record')){
      // Recording is an explicit development action. CI never runs this mode.
      // Preserve reviewed decisions for unchanged surfaces; new records remain
      // pending implementation and must not enable an MCP adapter by themselves.
      const previous=new Map(fs.existsSync(target)?JSON.parse(fs.readFileSync(target,'utf8')).surfaces.map(r=>[r.key,r]):[]);
      const routes=new Map(audit.routes.map(r=>[r.file+'|'+r.method+'|'+JSON.stringify(r.path),r]));
      const review=JSON.parse(fs.readFileSync(path.join(root,'docs/mcp/generated/coverage-review.json'),'utf8'));
      const decisions=new Map(review.routes.map(r=>[r.id,r]));
      const surfaces=actual.map(r=>{
        const old=previous.get(r.key);if(old&&old.count===r.count)return old;
        if(r.kind==='endpoint'){
          const route=routes.get(r.file+'|'+r.detail.method+'|'+JSON.stringify(r.detail.path)),decision=decisions.get(route?.id);
          if(!decision)throw new Error('Refresh the coverage review before recording '+r.file+' '+r.detail.method+' '+JSON.stringify(r.detail.path));
          return {...r,classification:decision.eligibility==='excluded'?'restricted':decision.eligibility,reason:decision.reason,resolution:decision.resolution,status:decision.status};
        }
        return {...r,classification:r.kind==='operations'?'restricted':['model','relationship','configuration'].includes(r.kind)?'data-contract':'ui-only',
          reason:r.kind==='operations'?'Separate host/database authority; no SQL, shell or credential bridge.':'Inventoried UI, scheduler or data contract; underlying business operations are classified in coverage.csv.',
          resolution:r.kind==='operations'?'Keep infrastructure control in its authenticated management interface.':'Map to the existing business capability; do not enable an endpoint from inventory alone.',status:'inventoried; semantic mapping pending'};
      });
      fs.writeFileSync(target,JSON.stringify({version:1,notice:'Classification is not implementation. Pending eligible functionality remains pending in coverage.csv.',surfaces},null,2)+'\n');
      console.log(`Recorded ${surfaces.length} classified application surfaces.`);return;
    }
    if(!fs.existsSync(target))throw new Error('Missing application surface classification.');
    const missing=compareClassification(actual,JSON.parse(fs.readFileSync(target,'utf8')).surfaces);
    if(missing.length){console.error('Unclassified or changed application surfaces:');for(const r of missing.slice(0,40))console.error(`${r.kind} ${r.file} ${JSON.stringify(r.detail).slice(0,200)}`);throw new Error(`${missing.length} surfaces need coverage classification and capability review.`);}
    console.log(`Verified ${actual.length} classified surfaces. This check does not claim pending adapters are implemented.`);
  }finally{
    const resolved=path.resolve(temp);if(path.dirname(resolved)!==path.resolve(os.tmpdir())||!path.basename(resolved).startsWith('omnilodge-mcp-audit-'))throw new Error('Unexpected temporary audit path');
    fs.rmSync(resolved,{recursive:true,force:true});
  }
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)main().catch(error=>{console.error(error.message);process.exitCode=1;});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const script=fileURLToPath(new URL('./audit-application.mjs',import.meta.url));
test('inventory resolves named exports, barrels, factories and scoped ordered middleware without broadening access',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'omnilodge-mcp-audit-'));
  const files={
    'be/src/app.ts':`import express from 'express'; import { finance } from './index.js'; import { publicRoutes, privateRoutes } from './dual.js'; import factory from './factory.js'; const app=express(); app.use('/finance',finance); app.use('/public',publicRoutes); app.use('/private',privateRoutes); app.use('/factory',factory);`,
    'be/src/index.ts':`export { default as finance } from './finance.js';`,
    'be/src/finance.ts':`import {Router} from 'express'; const router=Router(); router.get('/early',early); router.use('/admin',auth,admin); router.get('/normal',normal); router.get('/admin/secret',secret); router.use(auth); router.post('/late',late); export default router;`,
    'be/src/dual.ts':`import {Router} from 'express'; export const publicRoutes=Router(); export const privateRoutes=Router(); publicRoutes.get('/a',a); privateRoutes.get('/b',auth,b);`,
    'be/src/factory.ts':`import {Router} from 'express'; const createRouter=()=>{const r=Router(); r.get('/c',c); return r;}; export default createRouter();`,
    'management-ui/src/App.tsx':`const App=()=> <><Button onClick={save}>Save</Button><Select label="Mode" /></>;`,
    'ops/adapter/main.go':`package main\n func main(){http.HandleFunc("/health",handler)}`,
    'be/src/__tests__/fake.test.ts':`const router=Router();router.post('/not-real',fake);`,
  };
  try{
    execFileSync('git',['init','-q'],{cwd:root});
    for(const [file,text] of Object.entries(files)){fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});fs.writeFileSync(path.join(root,file),text);}
    execFileSync(process.execPath,[script,'--root',root],{encoding:'utf8'});
    const report=JSON.parse(fs.readFileSync(path.join(root,'docs/mcp/generated/application-surface.json'),'utf8'));
    const route=url=>report.routes.find(r=>r.resolvedPaths.includes(url));
    assert(route('/finance/early'));
    assert.deepEqual(route('/finance/early').inheritedGuards,[]);
    assert.deepEqual(route('/finance/normal').inheritedGuards,[]);
    assert.deepEqual(route('/finance/admin/secret').inheritedGuards,['auth','admin']);
    assert.deepEqual(route('/finance/late').inheritedGuards,['auth']);
    assert(route('/public/a'));assert(route('/private/b'));
    assert(!route('/private/a'));assert(!route('/public/b'));
    assert(route('/factory/c'));
    assert.equal(report.routes.length,7);
    assert.equal(report.uiActions.length,1);
    assert.equal(report.uiControls.length,1);
    assert.equal(report.nonExpressOperations.length,1);
    assert(report.supportingFiles.some(f=>f.file==='ops/adapter/main.go'));
    execFileSync(process.execPath,[script,'--root',root,'--check']);
    fs.appendFileSync(path.join(root,'ops/adapter/main.go'),'\n// changed');
    assert.throws(()=>execFileSync(process.execPath,[script,'--root',root,'--check'],{stdio:'pipe'}));
  }finally{assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));assert.match(path.basename(root),/^omnilodge-mcp-audit-/);fs.rmSync(root,{recursive:true,force:true});}
});

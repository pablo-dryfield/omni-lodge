import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifiedSurfaces,compareClassification} from './check-classification.mjs';
const base={routes:[],pages:[],uiActions:[],uiControls:[],jobs:[],configuration:[],models:[],relationships:[],nonExpressOperations:[]};
test('new actions, changed permissions and duplicate UI controls require explicit classification',()=>{
  const endpoint={file:'be/src/routes/example.ts',method:'POST',path:'/:id',resolvedPaths:['/api/example/:id'],handlers:['auth','update'],inheritedGuards:['requireRoles(owner)']};
  const a=classifiedSurfaces({...base,routes:[endpoint]});
  const reviewed=a.map(r=>({...r,classification:'eligible',reason:'Existing authorized business action',resolution:'Register its typed adapter and verify before enabling.'}));
  assert.equal(compareClassification(a,reviewed).length,0);
  assert.equal(compareClassification(classifiedSurfaces({...base,routes:[{...endpoint,inheritedGuards:[]}]}),reviewed).length,1);
  assert.equal(compareClassification(classifiedSurfaces({...base,routes:[endpoint,{...endpoint,path:'/new'}]}),reviewed).length,1);
  const control={file:'ui/src/pages/Example.tsx',component:'Example',tag:'Button',attributes:{onClick:'send'},handler:'send'};
  const old=classifiedSurfaces({...base,uiActions:[control]}).map(r=>({...r,classification:'ui-only',reason:'Mapped to send action',resolution:'Use the existing typed send capability'}));
  assert.equal(compareClassification(classifiedSurfaces({...base,uiActions:[control,control]}),old).length,1);
});

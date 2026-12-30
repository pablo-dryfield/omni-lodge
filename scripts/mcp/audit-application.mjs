import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const scriptRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const root=process.argv.includes('--root')?path.resolve(process.argv[process.argv.indexOf('--root')+1]):scriptRoot;
const require=createRequire(path.join(scriptRoot,'be/package.json')),ts=require('typescript');
const slash=s=>s.split(path.sep).join('/'),digest=s=>createHash('sha256').update(s).digest('hex');
const testFile=p=>/(?:^|\/)(?:__tests__|test|tests|integration-tests)\/|\.(?:test|spec)\.|_test\.go$/.test(p);
const generated=p=>/^(?:\.history|ui\/build|be\/dist|node_modules|docs\/mcp\/generated)\/|(?:^|\/)node_modules\//.test(p);
const tracked=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(p=>p&&!generated(p)&&fs.existsSync(path.join(root,p)));
const sourceFiles=tracked.filter(p=>/\.(?:tsx?|jsx?|mjs|cjs)$/.test(p)&&!testFile(p));
const modules=new Map(),routeMethods=new Set(['get','post','put','patch','delete','options','head','all']);
const inventories={files:[],supportingFiles:[],routes:[],mounts:[],pages:[],uiActions:[],uiControls:[],apiCalls:[],models:[],relationships:[],jobs:[],permissions:[],configuration:[],nonExpressOperations:[],handlers:[]};
const frontend=file=>/^(?:ui|management-ui)\//.test(file);
const line=(sf,node)=>sf.getLineAndCharacterOfPosition(node.getStart(sf)).line+1;
function resolveImport(from,spec){if(!spec.startsWith('.'))return null;const base=slash(path.normalize(path.join(path.dirname(from),spec))),stem=base.replace(/\.js$/,'');return [base,stem+'.ts',stem+'.tsx',stem+'.js',stem+'/index.ts',stem+'/index.tsx'].find(p=>sourceFiles.includes(p))??null;}
function symbol(node){return ts.isIdentifier(node)?node.text:ts.isPropertyAccessExpression(node)?node.name.text:ts.isElementAccessExpression(node)?node.argumentExpression?.text??'dynamic':null;}
function textValue(node,m,seen=new Set()){
  if(!node)return null;if(ts.isStringLiteralLike(node))return node.text;
  if(ts.isIdentifier(node)){if(seen.has(node.text))return null;seen.add(node.text);return textValue(m.constants.get(node.text),m,seen);}
  if(ts.isArrayLiteralExpression(node))return node.elements.flatMap(n=>{const v=textValue(n,m,new Set(seen));return Array.isArray(v)?v:v===null?[]:[v];});
  if(ts.isBinaryExpression(node)&&node.operatorToken.kind===ts.SyntaxKind.PlusToken){const a=textValue(node.left,m,new Set(seen)),b=textValue(node.right,m,new Set(seen));return typeof a==='string'&&typeof b==='string'?a+b:null;}
  if(ts.isTemplateExpression(node))return node.head.text+node.templateSpans.map(s=>{const v=textValue(s.expression,m,new Set(seen));return (typeof v==='string'?v:'{'+s.expression.getText(m.sf)+'}')+s.literal.text;}).join('');
  if(ts.isRegularExpressionLiteral(node))return {regexp:node.getText(m.sf)};
  return null;
}
function callsWithin(node){const names=new Set();function visit(n){if(ts.isCallExpression(n)){const name=symbol(n.expression);if(name)names.add(name);}ts.forEachChild(n,visit);}visit(node);return [...names].sort();}
function enclosingFunction(node){for(let n=node.parent;n;n=n.parent){if(ts.isFunctionDeclaration(n))return n.name?.text??'anonymous';if(ts.isVariableDeclaration(n)&&(ts.isArrowFunction(n.initializer??{})||ts.isFunctionExpression(n.initializer??{})))return n.name.getText();}return null;}
function guard(node,m,seen=new Set()){
  if(ts.isSpreadElement(node))return guard(node.expression,m,seen);
  if(ts.isIdentifier(node)){if(seen.has(node.text))return node.text;seen.add(node.text);const c=m.constants.get(node.text);return c?node.text+' => '+guard(c,m,seen):node.text;}
  if(ts.isArrayLiteralExpression(node))return '['+node.elements.map(n=>guard(n,m,new Set(seen))).join(', ')+']';
  if(ts.isCallExpression(node)){const n=symbol(node.expression)??'call';return n+'('+node.arguments.map(a=>{const v=textValue(a,m);return v!==null?JSON.stringify(v):ts.isIdentifier(a)?a.text:ts.isArrowFunction(a)||ts.isFunctionExpression(a)?'inline:'+callsWithin(a).join(','):'…';}).join(', ')+')';}
  return ts.isArrowFunction(node)||ts.isFunctionExpression(node)?'inline:'+callsWithin(node).join(','):node.kind===ts.SyntaxKind.NullKeyword?'null':ts.SyntaxKind[node.kind];
}
function attributes(node,m){const out={};for(const p of node.attributes.properties){if(!ts.isJsxAttribute(p))continue;const name=p.name.getText(m.sf);if(!p.initializer){out[name]=true;continue;}const e=ts.isJsxExpression(p.initializer)?p.initializer.expression:p.initializer;const v=textValue(e,m);out[name]=v??(e?{expression:ts.isIdentifier(e)?e.text:ts.SyntaxKind[e.kind],calls:callsWithin(e)}:null);}return out;}
for(const file of sourceFiles){
  const raw=fs.readFileSync(path.join(root,file),'utf8'),sf=ts.createSourceFile(file,raw,ts.ScriptTarget.Latest,true,/\.tsx$/.test(file)?ts.ScriptKind.TSX:/\.jsx$/.test(file)?ts.ScriptKind.JSX:/\.(?:mjs|cjs|js)$/.test(file)?ts.ScriptKind.JS:ts.ScriptKind.TS);
  const m={file,sf,raw,imports:new Map(),constants:new Map(),routers:new Set(),exports:new Map(),routerUses:[],routeRows:[],functions:new Map()};modules.set(file,m);
  const row={file,sha256:digest(raw),lines:sf.getLineAndCharacterOfPosition(raw.length).line+1,imports:[],exports:[]};inventories.files.push(row);
  function collect(n){
    if(ts.isImportDeclaration(n)&&ts.isStringLiteral(n.moduleSpecifier)){const spec=n.moduleSpecifier.text,target=resolveImport(file,spec),c=n.importClause;row.imports.push({specifier:spec,target,typeOnly:!!c?.isTypeOnly});if(c?.name)m.imports.set(c.name.text,{file:target,export:'default'});if(c?.namedBindings&&ts.isNamedImports(c.namedBindings))for(const e of c.namedBindings.elements)m.imports.set(e.name.text,{file:target,export:e.propertyName?.text??e.name.text});}
    if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer){m.constants.set(n.name.text,n.initializer);if(ts.isCallExpression(n.initializer)&&['Router','express'].includes(symbol(n.initializer.expression)))m.routers.add(n.name.text);}
    if(ts.isFunctionDeclaration(n)&&n.name)m.functions.set(n.name.text,n);
    if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&n.initializer&&(ts.isArrowFunction(n.initializer)||ts.isFunctionExpression(n.initializer)))m.functions.set(n.name.text,n.initializer);
    if(ts.isExportAssignment(n)&&ts.isIdentifier(n.expression))m.exports.set('default',n.expression.text);
    if(ts.isExportAssignment(n)&&ts.isCallExpression(n.expression)&&ts.isIdentifier(n.expression.expression))m.exports.set('default',n.expression.expression.text);
    if(ts.isFunctionDeclaration(n)&&n.modifiers?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword)&&n.name)m.exports.set(n.modifiers.some(x=>x.kind===ts.SyntaxKind.DefaultKeyword)?'default':n.name.text,n.name.text);
    if(ts.isExportDeclaration(n)&&n.exportClause&&ts.isNamedExports(n.exportClause))for(const e of n.exportClause.elements){const name=e.propertyName?.text??e.name.text;m.exports.set(e.name.text,n.moduleSpecifier&&ts.isStringLiteral(n.moduleSpecifier)?{file:resolveImport(file,n.moduleSpecifier.text),export:name}:name);}
    if(ts.isVariableStatement(n)&&n.modifiers?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword))for(const d of n.declarationList.declarations)if(ts.isIdentifier(d.name))m.exports.set(d.name.text,d.name.text);
    if(n.modifiers?.some(x=>x.kind===ts.SyntaxKind.ExportKeyword)&&n.name)row.exports.push(n.name.getText(sf));
    ts.forEachChild(n,collect);
  }collect(sf);
  function visit(n){
    if(ts.isCallExpression(n)){
      if(n.expression.kind===ts.SyntaxKind.ImportKeyword&&ts.isStringLiteral(n.arguments[0])){const spec=n.arguments[0].text;row.imports.push({specifier:spec,target:resolveImport(file,spec),typeOnly:false,dynamic:true});}
      const method=symbol(n.expression),object=ts.isPropertyAccessExpression(n.expression)?n.expression.expression:null,owner=object&&ts.isIdentifier(object)?object.text:null;
      if(owner&&m.routers.has(owner)&&(routeMethods.has(method)||method==='use')){
        const first=textValue(n.arguments[0],m),values=Array.isArray(first)?first:[first],isPath=typeof first==='string'||Array.isArray(first)||first?.regexp;
        if(method==='use'){
          const targets=n.arguments.slice(isPath?1:0).map(a=>{const id=ts.isIdentifier(a)?a.text:ts.isCallExpression(a)&&ts.isIdentifier(a.expression)?a.expression.text:null;return {symbol:id,import:id?m.imports.get(id)??null:null,guard:guard(a,m)};});
          const item={file,line:line(sf,n),position:n.getStart(sf),router:owner,paths:isPath?values:['/'],targets};m.routerUses.push(item);inventories.mounts.push(item);
        }else for(const value of values){const handlers=n.arguments.slice(1).map(a=>guard(a,m)),id=file+'#'+owner+':'+method.toUpperCase()+':'+JSON.stringify(value)+':'+digest(handlers.join('|')).slice(0,8),item={id,file,line:line(sf,n),position:n.getStart(sf),router:owner,method:method.toUpperCase(),path:value??{expression:n.arguments[0]?.getText(sf).slice(0,160)},handlers,handlerSymbols:n.arguments.slice(1).filter(ts.isIdentifier).map(a=>a.text),resolvedPaths:[],inheritedGuards:[]};m.routeRows.push(item);inventories.routes.push(item);}
      }
      if(frontend(file)&&(routeMethods.has(method)||['fetch','api','query','getRequest','postRequest','putRequest','deleteRequest','patchRequest'].includes(method))){const value=textValue(n.arguments[0],m);if(typeof value==='string'&&(/^(?:\/|https?:|\{)/.test(value)||/api|url/i.test(value))){let verb=['fetch','api','query'].includes(method)?'GET':method?.replace(/Request$/,'').toUpperCase();if(['fetch','api'].includes(method)&&ts.isObjectLiteralExpression(n.arguments[1]??{})){const p=n.arguments[1].properties.find(p=>p.name?.getText(sf)==='method');if(p&&ts.isPropertyAssignment(p))verb=textValue(p.initializer,m)??verb;}inventories.apiCalls.push({file,line:line(sf,n),function:enclosingFunction(n),method:verb,url:value});}}
      if(/authorizeModuleAction|hasModuleActionPermission|requireRoles|requireModule|requirePage|assert.*Access|assert.*Scope/.test(method??''))inventories.permissions.push({file,line:line(sf,n),function:enclosingFunction(n),call:guard(n,m)});
      if(/belongsTo|hasMany|hasOne|belongsToMany/.test(method??''))inventories.relationships.push({file,line:line(sf,n),model:object?.getText(sf),relationship:method,target:n.arguments[0]?.getText(sf),options:n.arguments[1]&&ts.isObjectLiteralExpression(n.arguments[1])?n.arguments[1].properties.map(p=>p.name?.getText(sf)).filter(Boolean):[]});
      if(/schedule|scheduleJob|setInterval/.test(method??'')&&(file.includes('/jobs/')||file.includes('cron')||file.includes('/services/')))inventories.jobs.push({file,line:line(sf,n),function:enclosingFunction(n),scheduler:method,pattern:typeof textValue(n.arguments[0],m)==='string'?textValue(n.arguments[0],m):null,callbacks:callsWithin(n)});
    }
    if(frontend(file)&&(ts.isJsxOpeningElement(n)||ts.isJsxSelfClosingElement(n))){const tag=n.tagName.getText(sf),a=attributes(n,m),base={file,line:line(sf,n),component:enclosingFunction(n),tag,attributes:a};
      const element=n.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.getText(sf)==='element');if(element?.initializer&&ts.isJsxExpression(element.initializer)){const expression=element.initializer.expression,components=[];if(expression){const collectComponents=c=>{if(ts.isJsxOpeningElement(c)||ts.isJsxSelfClosingElement(c))components.push(c.tagName.getText(sf));ts.forEachChild(c,collectComponents);};collectComponents(expression);}base.elementComponents=components;}
      if(tag==='Route'){const parents=[];for(let p=n.parent;p;p=p.parent)if(ts.isJsxElement(p)&&p.openingElement!==n&&p.openingElement.tagName.getText(sf)==='Route'){const v=attributes(p.openingElement,m).path;if(typeof v==='string')parents.unshift(v);}const pathValue=typeof a.path==='string'?a.path:null;inventories.pages.push({...base,path:pathValue===null?null:('/'+[...parents,pathValue].join('/')).replace(/\/+/g,'/'),index:a.index===true});}
      if(/(?:Button|ActionIcon|Menu\.Item|Anchor|form)$/.test(tag)||a.onClick||a.onSubmit){const p=n.parent,display=ts.isJsxElement(p)?p.children.filter(ts.isJsxText).map(x=>x.getText(sf).trim()).filter(Boolean).join(' ').slice(0,160):'';inventories.uiActions.push({...base,label:a['aria-label']??a.title??display,handler:a.onClick??a.onSubmit??null});}
      if(/Input|Select|Picker|Checkbox|Switch|Table|Filter|Tabs\.(?:Tab|Panel)/.test(tag))inventories.uiControls.push(base);
    }
    if(ts.isClassDeclaration(n)&&(file.includes('/models/')||n.heritageClauses?.some(h=>h.types.some(t=>/Model/.test(t.expression.getText(sf)))))){inventories.models.push({file,line:line(sf,n),name:n.name?.text??'anonymous',properties:n.members.filter(ts.isPropertyDeclaration).map(p=>({name:p.name.getText(sf),type:p.type?.getText(sf)??null,decorators:ts.getDecorators(p)?.map(d=>symbol(ts.isCallExpression(d.expression)?d.expression.expression:d.expression)).filter(Boolean)??[]}))});}
    if(ts.isObjectLiteralExpression(n)){const p=n.properties.find(p=>ts.isPropertyAssignment(p)&&p.name.getText(sf)==='key');if(p&&ts.isPropertyAssignment(p)){const key=textValue(p.initializer,m);if(typeof key==='string'&&/^[A-Z][A-Z0-9_]+$/.test(key)&&file.includes('/config/'))inventories.configuration.push({file,line:line(sf,n),key,properties:n.properties.map(p=>p.name?.getText(sf)).filter(Boolean)});}}
    ts.forEachChild(n,visit);
  }visit(sf);
  for(const [name,fn] of m.functions){const fields=new Set(),permissions=new Set(),calls=new Set();const walk=n=>{if(ts.isPropertyAccessExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&['req','request'].includes(n.expression.expression.getText(sf))&&['body','query','params'].includes(n.expression.name.text))fields.add(n.expression.name.text+'.'+n.name.text);if(ts.isVariableDeclaration(n)&&ts.isObjectBindingPattern(n.name)&&n.initializer&&ts.isPropertyAccessExpression(n.initializer)&&['req','request'].includes(n.initializer.expression.getText(sf))&&['body','query','params'].includes(n.initializer.name.text))for(const e of n.name.elements)fields.add(n.initializer.name.text+'.'+(e.propertyName??e.name).getText(sf));if(ts.isCallExpression(n)){const call=symbol(n.expression);if(call)calls.add(call);if(/require|authorize|assert.*Access|assert.*Scope|has.*Permission/.test(call??''))permissions.add(guard(n,m));}ts.forEachChild(n,walk);};walk(fn);inventories.handlers.push({file,line:line(sf,fn),name,fields:[...fields].sort(),permissions:[...permissions].sort(),calls:[...calls].sort(),importedCalls:[...calls].filter(c=>m.imports.has(c)).map(c=>({name:c,...m.imports.get(c)}))});}
}
for(const file of tracked.filter(p=>/^(?:be\/src|ui\/src|ui-server|management-server|management-ui|ios|ops)\//.test(p)&&!sourceFiles.includes(p)&&!testFile(p))){const raw=fs.readFileSync(path.join(root,file));inventories.supportingFiles.push({file,sha256:digest(raw),bytes:raw.length,kind:path.extname(file)});}
// Non-Express entrypoints are recorded explicitly, never treated as public business tools.
for(const m of modules.values())if(m.file.startsWith('management-server/'))for(const match of m.raw.matchAll(/(?:route|pathname|url\.pathname|req\.method|request\.method)\s*===?\s*["']([^"']+)["']/g))inventories.nonExpressOperations.push({file:m.file,line:m.raw.slice(0,match.index).split('\n').length,condition:match[0]});
for(const f of inventories.supportingFiles.filter(f=>f.file.endsWith('.go'))){const raw=fs.readFileSync(path.join(root,f.file),'utf8');for(const match of raw.matchAll(/(?:HandleFunc|Handle)\(\s*"([^"]+)"/g))inventories.nonExpressOperations.push({file:f.file,line:raw.slice(0,match.index).split('\n').length,condition:match[1]});}
const joinPath=(a,b)=>('/'+a+'/'+b).replace(/\/+/g,'/').replace(/\/$/,'')||'/';
function resolveRouterTarget(target,seen=new Set()){
  if(!target?.file||seen.has(target.file+'#'+target.export))return [];seen=new Set(seen);seen.add(target.file+'#'+target.export);const child=modules.get(target.file);if(!child)return [];
  const exported=child.exports.get(target.export)??(child.routers.has(target.export)?target.export:null);
  if(exported&&typeof exported==='object')return resolveRouterTarget(exported,seen);
  if(typeof exported==='string'&&child.routers.has(exported))return [{file:child.file,router:exported}];
  // A factory gate has conditional dynamic imports. Preserve that condition in the route metadata.
  if(typeof exported==='string'){const factory=child.functions.get(exported);if(factory){const targets=[];const walk=n=>{if(ts.isCallExpression(n)&&n.expression.kind===ts.SyntaxKind.ImportKeyword){const spec=textValue(n.arguments[0],child);if(typeof spec==='string')targets.push(...resolveRouterTarget({file:resolveImport(child.file,spec),export:'default'},seen));}if(ts.isReturnStatement(n)&&n.expression&&ts.isIdentifier(n.expression)&&child.routers.has(n.expression.text))targets.push({file:child.file,router:n.expression.text});ts.forEachChild(n,walk);};walk(factory);return targets.map(t=>({...t,condition:child.file+'#'+exported}));}}
  return [];
}
function matchingGuards(m,router,pathname,beforePosition){return m.routerUses.filter(u=>u.router===router&&u.position<=beforePosition&&u.paths.some(p=>typeof p==='string'&&(p==='/'||pathname===p||pathname.startsWith(p.replace(/\/$/,'')+'/')))).flatMap(u=>u.targets.filter(t=>!resolveRouterTarget(t.import).length).map(t=>t.guard));}
function follow(file,router,prefix,guards,seen){
  const key=file+'#'+router+'#'+prefix;if(seen.has(key)||seen.size>300)return;seen=new Set(seen);seen.add(key);const m=modules.get(file);if(!m)return;
  for(const row of m.routeRows.filter(r=>r.router===router)){if(typeof row.path!=='string')continue;const full=joinPath(prefix,row.path);if(!row.resolvedPaths.includes(full))row.resolvedPaths.push(full);row.inheritedGuards=[...new Set([...row.inheritedGuards,...guards,...matchingGuards(m,router,row.path,row.position)])];}
  for(const mount of m.routerUses.filter(u=>u.router===router))for(const base of mount.paths){if(typeof base!=='string')continue;for(const target of mount.targets)for(const child of resolveRouterTarget(target.import))follow(child.file,child.router,joinPath(prefix,base),[...guards,...matchingGuards(m,router,base,mount.position),...mount.targets.filter(t=>!resolveRouterTarget(t.import).length).map(t=>t.guard),...(child.condition?['conditional:'+child.condition]:[])],seen);}
}
const main=modules.get('be/src/app.ts');for(const router of main?.routers??[])follow(main.file,router,'',[],new Set());
for(const row of inventories.routes){const m=modules.get(row.file);row.handlerBindings=row.handlerSymbols.map(name=>({name,...m.imports.get(name)}));}
for(const row of inventories.routes){row.resolvedPaths.sort();if(!row.resolvedPaths.length)row.entrypoint='unresolved-or-standalone';}
for(const name of Object.keys(inventories))inventories[name].sort((a,b)=>JSON.stringify([a.file,a.line??0,a.id??'']).localeCompare(JSON.stringify([b.file,b.line??0,b.id??''])));
const applicationInputs=[...inventories.files,...inventories.supportingFiles].filter(f=>/^(?:be\/src|ui\/src|ui-server|management-server|management-ui|ios|ops)\//.test(f.file)).sort((a,b)=>a.file.localeCompare(b.file));
const report={version:1,sourceDigest:digest(applicationInputs.map(f=>f.file+':'+f.sha256).join('\n')),counts:Object.fromEntries(Object.entries(inventories).map(([k,v])=>[k,v.length])),limitations:['Static inventory is not a completed semantic/authorization audit.','Dynamic routers, inline business actions and standalone services require explicit classification.','No endpoint is AI-enabled merely because it appears in this inventory.'],...inventories};
const out=process.argv.includes('--output')?path.resolve(process.argv[process.argv.indexOf('--output')+1]):path.join(root,'docs/mcp/generated');
const serialized=JSON.stringify(report)+'\n';
if(process.argv.includes('--check')){if(!fs.existsSync(path.join(out,'application-surface.json'))||fs.readFileSync(path.join(out,'application-surface.json'),'utf8')!==serialized){console.error('Application surface changed. Regenerate and classify coverage before enabling new capabilities.');process.exitCode=1;}}
else{fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'application-surface.json'),serialized);const escape=v=>'"'+String(v??'').replace(/"/g,'""').replace(/[\r\n]+/g,' ')+'"';const rows=[['Module','Page','Action','Backend','Permission','MCP tool','Risk','Status','Tests','Source']];for(const r of report.routes)rows.push([r.file.replace(/.*\//,'').replace(/Routes\.[^.]+$/,''),'mapping pending',r.method+' '+(r.resolvedPaths.join(' | ')||JSON.stringify(r.path)),r.handlerSymbols.join(', '),[...r.inheritedGuards,...r.handlers].join('; '),'not registered','unclassified','inventory only','existing tests to map',r.file+':'+r.line]);fs.writeFileSync(path.join(out,'coverage-draft.csv'),rows.map(r=>r.map(escape).join(',')).join('\n')+'\n');}
console.log(JSON.stringify({sourceDigest:report.sourceDigest,...report.counts,mountedRoutes:report.routes.filter(r=>r.resolvedPaths.length).length,unresolvedRoutes:report.routes.filter(r=>!r.resolvedPaths.length).length,output:slash(path.relative(root,out))}));

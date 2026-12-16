'use strict';
// Development only. Use the parser bundled with Node 24. Never ship it to the browser.
const fs=require('node:fs'),path=require('node:path');
const source=process.binding('natives')['internal/deps/acorn/acorn/dist/acorn'];
if(!source)throw Error('需要含 Acorn 的 Node 24 来检查模块');
const acorn={};
require('node:vm').runInNewContext(source,{exports:acorn,module:{exports:acorn}});
const root=path.resolve(__dirname,'../src');
function analyze(code){
 const ast=acorn.parse(code,{sourceType:'module',ecmaVersion:'latest'});
 const refs=[],bindings=new Set(),writes=[],imports=new Set(),edges=[],exports=new Set();
 function declare(scope,node){
  if(!node)return;
  if(node.type==='Identifier')scope.add(node.name);
  else if(node.type==='RestElement')declare(scope,node.argument);
  else if(node.type==='AssignmentPattern')declare(scope,node.left);
  else if(node.type==='ArrayPattern')node.elements.forEach(n=>declare(scope,n));
  else if(node.type==='ObjectPattern')node.properties.forEach(n=>declare(scope,n.value||n.argument));
 }
 function visit(n,scopes,parent,key){
  if(!n||!n.type)return;
  let scope=scopes.at(-1);
  if(n.type==='ImportDeclaration'){
   edges.push(n.source.value);
   for(const sp of n.specifiers)imports.add(sp.local.name);
   return;
  }
  if(n.type==='ExportNamedDeclaration'){
   n.specifiers.forEach(sp=>exports.add(sp.exported.name));
   if(n.declaration)visit(n.declaration,scopes,n,'declaration');
   return;
  }
  if(n.type==='VariableDeclarator'){declare(scope,n.id);visit(n.init,scopes,n,'init');return;}
  if(n.type==='FunctionDeclaration'||n.type==='ClassDeclaration')declare(scope,n.id);
  if(/Function/.test(n.type)){
   const inner=new Set(['arguments']);declare(inner,n.id);
   n.params.forEach(p=>declare(inner,p));scopes=[...scopes,inner];
   for(const p of n.params)if(p.type==='AssignmentPattern')visit(p.right,scopes,p,'right');
   visit(n.body,scopes,n,'body');return;
  }
  if(n.type==='CatchClause'){const inner=new Set();declare(inner,n.param);visit(n.body,[...scopes,inner],n,'body');return;}
  if(['BlockStatement','ForStatement','ForOfStatement','ForInStatement'].includes(n.type))scopes=[...scopes,new Set()];
  if(n.type==='Identifier'){
   if((key==='property'||key==='key')&&!parent.computed || key==='label'||key==='id')return;
   const ref={name:n.name,node:n,scopes,short:parent.shorthand===true};
   refs.push(ref);
   if(parent.type==='UpdateExpression'||(parent.type==='AssignmentExpression'&&key==='left'))writes.push(ref);
   return;
  }
  for(const [k,v] of Object.entries(n)){
   if(Array.isArray(v))v.forEach(t=>visit(t,scopes,n,k));
   else if(v?.type)visit(v,scopes,n,k);
  }
 }
 visit(ast,[bindings]);
 const external=r=>!r.scopes.some(scope=>scope.has(r.name));
 return {code,bindings,imports,edges,exports,ast,writes:writes.filter(external),free:refs.filter(external),refs:refs.filter(r=>!r.scopes.slice(1).some(s=>s.has(r.name)))};
}
const read=file=>analyze(fs.readFileSync(path.join(root,file),'utf8'));
module.exports={root,read,analyze};

const standard = new Set(('Symbol String Set Promise Error Array Object Intl Number Math JSON Map Date '+
 'clearTimeout setTimeout globalThis Temporal undefined Boolean URL NaN console setInterval clearInterval '+
 'WeakMap AbortController fetch chrome location navigator').split(' '));
function violations(a,ui){
 const allowed=new Set([...standard,...(ui?['window','document','Blob','confirm']:['self','Function'])]);
 const missing=a.free.filter(r=>!a.imports.has(r.name)&&!allowed.has(r.name)).map(r=>r.name);
 const writes=a.writes.map(r=>r.name);
 return [...new Set([...missing,...writes])];
}
function audit(){
 const order=require('./regressions/module-order.json');
 const result={};
 for(const [entry,files] of Object.entries(order)){
  const ui=entry==='panel-entry.js';
  const visited=new Set();let edges=0;
  function walk(file){
   if(visited.has(file))return;
   if(!files.includes(file))throw Error('未登记模块 '+file);
   visited.add(file);
   const a=read(file),errors=violations(a,ui);
   if(errors.length)throw Error(file+' 存在未声明的引用或跨模块赋值 '+errors.join(', '));
   for(const n of a.ast.body.filter(n=>n.type==='ImportDeclaration')){
    const spec=n.source.value;
    if(!/^\.{1,2}\//.test(spec))throw Error('非本地模块 '+spec);
    const dest=path.posix.join(path.posix.dirname(file),spec);
    walk(dest);edges++;
    const dep=read(dest);
    for(const binding of n.specifiers){
     if(!dep.exports.has(binding.imported.name))throw Error(file+' 导入了不存在的名称 '+binding.imported.name);
    }
   }
  }
  walk(entry);
  if(files.some(x=>!visited.has(x)))throw Error(entry+' 存在未连接的模块');
  result[entry]={modules:visited.size,edges};
 }
 return result;
}
module.exports.audit=audit;
module.exports.violations=violations;
if(require.main===module)console.log(JSON.stringify(audit()));

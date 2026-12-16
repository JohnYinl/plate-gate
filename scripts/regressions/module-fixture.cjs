'use strict';
// Legacy VM fault injection only. The real module loader is exercised in the
// browser suites. The fixture never runs in an installed extension.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const graph=require('./module-order.json');
const root=path.join(__dirname,'../../src');
const cache=new Map();
function fixtureSource(file){
 return fs.readFileSync(path.join(root,file),'utf8').replace(/^(?:import |export \{).*$/gm,'');
}
function load(ctx,entry){
 for(const file of graph[entry]){
  if(file==='navigation.js')continue; // Real nav layout is covered by the browser test.
  if(!cache.has(file)){
   let code=fixtureSource(file);
   if(file==='background.js')code=code.replace(/initializeExtension\(\);\s*$/,'');
   if(file==='ui/panel-state.js')code+='\nfor(const key of Object.keys(panelState)) Object.defineProperty(globalThis,key,{get:()=>panelState[key],set:v=>panelState[key]=v});';
   cache.set(file,new vm.Script("'use strict';\n"+code,{filename:file}));
  }
  cache.get(file).runInContext(ctx);
 }
}
module.exports={fixtureSource,load};

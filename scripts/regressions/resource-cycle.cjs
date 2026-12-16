'use strict';
// Reusable experiment with a deterministic fake tab API; no real browser data.
const {harness}=require('./runtime-harness.cjs');
async function run(count=100){
 const h=harness(),sample=[];
 const metrics=()=>h.run(`({
   guards:typeof tabReloadTokens!=='undefined'?tabReloadTokens.size:tabReloadGeneration.size,
   owners:attachmentOwners.size,states:debuggerStateByTab.size,connections:attachedTabIds.size,
   children:childSessionsByTab.size,identities:nativeIdentityByTab.size,
   observations:timezoneObservations.size,operations:timezoneNativeOperations.size
 })`);
 sample.push({closed:0,...metrics()});
 for(let i=1;i<=count;i++){
  h.tabs.set(i,{id:i,url:'https://example.com/a',status:'complete'});
  const r=await h.run('ensureDebuggerAttached('+i+',{reloadOnAttach:false})');
  if(r.status!=='attached')throw Error('测试连接创建失败');
  h.tabs.delete(i);h.attached.delete(i);h.events.removed(i);
  await h.settle();
  if(i===1||i%25===0||i===count)sample.push({closed:i,...metrics()});
 }
 return sample;
}
module.exports={run};
if(require.main===module)run().then(rows=>console.log(JSON.stringify(rows)));

'use strict';
// The peer uses the same Chrome setting and scope as AdGuard, without installing AdGuard.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises');
module.exports=async function({profile,cdp,newPage,loaded,until,request,check}){
 const read=async()=> (await request({op:'webRtcControl'})).control;
 const choose=async globalMode=>{
  const {config,revision}=await request({op:'snapshot'});
  config.webRtcConfig={globalMode};
  await request({op:'commit',config,revision,webRtcConfirmed:true,retryWebRtc:true});
  return read();
 };
 const original=await read();
 assert.equal((await request({op:'snapshot'})).config.webRtcConfig.globalMode,'off');
 assert.notEqual(original.levelOfControl,'controlled_by_this_extension');
 const strict=await choose('strict');
 assert.equal(strict.policy,'disable_non_proxied_udp');
 assert.equal(strict.levelOfControl,'controlled_by_this_extension');
 const view=await newPage('chrome-extension://'+loaded.id+'/sidepanel.html');
 const ui=code=>cdp.evaluate(code,view.sid);
 await ui("document.querySelector('#fold-webrtc').open=true");
 const shows=label=>until(()=>ui("document.querySelector('#webrtc-live').textContent.includes("+JSON.stringify(label)+")"),'侧栏实时显示 '+label);
 await shows('PlateGate 管理');
 const {api}=await createPeer(profile,cdp,newPage);
 await api("set({scope:'regular',value:'default_public_interface_only'})");
 await shows('其他扩展管理');
 const blocked=await choose('strict');
 assert.equal(blocked.levelOfControl,'controlled_by_other_extensions');
 assert.equal(blocked.policy,'default_public_interface_only');
 assert.equal((await request({op:'snapshot'})).webRtcApplication.state,'blocked');
 const released=await choose('off');
 assert.equal(released.levelOfControl,'controlled_by_other_extensions');
 assert.equal((await api('get({})')).levelOfControl,'controlled_by_this_extension');
 await api("clear({scope:'regular'})");
 await shows('PlateGate 未接管');
 const restored=await read();
 assert.equal(restored.policy,original.policy);
 assert.equal(restored.levelOfControl,original.levelOfControl);
 const compatible=await choose('compatible');
 assert.equal(compatible.policy,'default_public_interface_only');
 assert.equal(compatible.levelOfControl,'controlled_by_this_extension');
 assert.equal((await choose('off')).policy,original.policy);
 check('WebRTC 双扩展控制权交接与侧栏实时更新',{original,strict,blocked,released,restored,compatible,peer:'本地测试扩展，模拟相同策略，未安装 AdGuard'});
};
async function createPeer(profile,cdp,open){
 const folder=await fs.mkdtemp(path.join(profile,'privacy-peer-'));
 await fs.writeFile(path.join(folder,'manifest.json'),JSON.stringify({name:'Local privacy test peer',version:'1.0',manifest_version:3,permissions:['privacy']}));
 await fs.writeFile(path.join(folder,'control.html'),'<!doctype html><title>Privacy test</title>');
 const peer=await cdp.call('Extensions.loadUnpacked',{path:folder});
 const url='chrome-extension://'+peer.id+'/control.html';
 const tab=await open(url);
 const api=code=>cdp.evaluate('chrome.privacy.network.webRTCIPHandlingPolicy.'+code,tab.sid);
 return {api,tab};
}
module.exports.prepareEarlierPeer=async (profile,cdp)=>{
 const {api,tab}=await createPeer(profile,cdp,async url=>{
  const {targetId}=await cdp.call('Target.createTarget',{url});
  const {sessionId:sid}=await cdp.call('Target.attachToTarget',{targetId,flatten:true});
  await require('./cdp-client.cjs').until(()=>cdp.evaluate('location.href==='+JSON.stringify(url)+' && document.readyState==="complete"',sid),'已有扩展启动');
  return {sid,targetId};
 });
 await api("set({scope:'regular',value:'default_public_interface_only'})");
 return async (request,check)=>{
  const state=await request({op:'snapshot'});
  assert.equal(state.config.webRtcConfig.globalMode,'off');
  const active=(await request({op:'webRtcControl'})).control;
  const owner=await api('get({})');
  assert.equal(owner.levelOfControl,'controlled_by_this_extension');
  assert.equal(active.policy,'default_public_interface_only');
  assert.notEqual(active.levelOfControl,'controlled_by_this_extension');
  await api("clear({scope:'regular'})");
  await cdp.call('Target.closeTarget',{targetId:tab.targetId});
  check('先启用另一扩展的兼容策略，再新装 PlateGate，原控制权不变',{active,owner});
 };
};

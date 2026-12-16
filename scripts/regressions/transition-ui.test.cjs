const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const {uiHarness}=require('./ui-harness.cjs');
for(const enabled of [false,true])test('UI same-value retry preserves independent pending and drafts: '+enabled,async()=>{
 const h=harness();h.local.extensionEnabled=!enabled;const prior={revision:0,state:'saved',reason:'independent page cache'};h.local.pendingApplication=structuredClone(prior);
 const u=uiHarness(h);await u.start();u.elements.get('timezone').value='Asia/Tokyo';await u.elements.get('timezone').fire('input');
 const restore=refuse(h,enabled?'set':'clear');u.elements.get('enabled').checked=enabled;await u.elements.get('enabled').fire('change');
 assert.equal(h.local.pendingApplication.reason,'EXTENSION_TRANSITION_FAILED');const b=u.elements.get('apply-pending');assert.equal(b.disabled,false);assert.match(b.textContent,enabled?/重试开启/:/重试关闭/);
 let confirmation='';u.ctx.confirm=s=>{confirmation=s;return false;};await b.click();assert.equal(h.local.configRevision,1);assert.match(confirmation,enabled?/已保存的开启/:/已保存的关闭/);assert.match(confirmation,/不提交草稿/);
 restore();u.ctx.confirm=()=>true;await b.click();assert.equal(h.local.extensionEnabled,enabled);assert.equal(h.local.configRevision,2);assert.deepEqual(h.local.pendingApplication,prior);assert.equal(u.elements.get('timezone').value,'Asia/Tokyo');assert.equal(u.run('dirty.has("environment")'),true);assert.equal(b.disabled,!enabled);
});
test('ordinary page pending still uses applyPending without changing switch revision',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();u.elements.get('timezone').value='Asia/Tokyo';await u.elements.get('timezone').fire('input');await u.elements.get('save-environment').click();
 assert.ok(h.local.pendingApplication);const revision=h.local.configRevision;await u.elements.get('apply-pending').click();assert.equal(h.local.pendingApplication,null);assert.equal(h.local.configRevision,revision);assert.equal(h.local.extensionEnabled,true);
});
function refuse(h,method){const api=h.chrome.privacy.network.webRTCIPHandlingPolicy,original=api[method];api[method]=(o,cb)=>{h.chrome.runtime.lastError={message:'controlled privacy refusal'};cb();h.chrome.runtime.lastError=null;};return ()=>api[method]=original;}
test('production UI retries saved disable through its actual action button, including repeated failure',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const restore=refuse(h,'clear');
 u.elements.get('enabled').checked=false;await u.elements.get('enabled').fire('change');
 assert.equal(h.local.extensionEnabled,false);assert.equal(h.local.pendingApplication.reason,'EXTENSION_TRANSITION_FAILED');assert.equal(u.run('uiState.revision'),1);
 const button=u.elements.get('apply-pending');assert.equal(button.disabled,false,'saved-off transition must remain reachable');assert.match(button.textContent,/重试关闭/);assert.match(u.elements.get('pending').textContent,/未能关闭扩展/);
 await button.click();assert.equal(h.local.configRevision,2);assert.equal(button.disabled,false,'failed retry finally must restore eligibility');
 restore();await button.click();assert.equal(h.local.extensionEnabled,false);assert.equal(h.local.configRevision,3);assert.equal(h.local.pendingApplication,null);assert.equal(button.disabled,true);assert.match(u.elements.get('notice').textContent,/旧页面JS.*手动刷新/);
});

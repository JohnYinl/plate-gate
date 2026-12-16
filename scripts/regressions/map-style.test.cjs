const {test}=require('node:test'),assert=require('node:assert/strict');
const {harness}=require('./background.test.cjs');const {uiHarness}=require('./ui-harness.cjs');
test('style buttons persist only UI preference and preserve inactive manual drafts',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();
 u.elements.get("fold-map").open=true;await u.elements.get("fold-map").fire("toggle");
 const before=JSON.stringify(u.run('uiState'));u.elements.get('manual-lat').value='12.34';u.elements.get('manual-enabled').checked=false;
 assert.ok(u.elements.get('map-style-bright'));assert.ok(u.elements.get('map-style-liberty'));assert.ok(u.elements.get('map-style-3d'));assert.equal(u.elements.has('map-style-positron'),false);
 const sent=[];u.elements.get('map-frame').contentWindow.postMessage=d=>sent.push(structuredClone(d));
 await u.elements.get('map-style-bright').click();await u.run('mapStyleWrite');
 assert.equal((await h.chrome.storage.local.get('mapStylePreference')).mapStylePreference,'bright');assert.equal(u.elements.get('map-style-bright').getAttribute('aria-pressed'),'true');
 assert.equal(u.elements.get('manual-lat').value,'12.34');assert.equal(u.elements.get('manual-enabled').checked,false);assert.equal(JSON.stringify(u.run('uiState')),before);assert.equal(u.run('dirty.size'),0);
 assert.ok(sent.some(x=>x.type==='mapStyle'&&x.style==='bright'));const count=sent.length;await u.elements.get('map-style-bright').click();assert.equal(sent.length,count);
 const v=uiHarness(h);await v.start();assert.equal(v.run('mapStylePreference'),'bright');
});
test('missing, retired Positron and invalid preferences restore Liberty without configuration writes',async()=>{
 for(const x of [undefined,'positron','dark','fiord','https://evil.test',{},null]){const h=harness();if(x!==undefined)await h.chrome.storage.local.set({mapStylePreference:x});const u=uiHarness(h);await u.start();assert.equal(u.run('mapStylePreference'),'liberty');assert.equal(u.elements.get('map-style-liberty').getAttribute('aria-pressed'),'true');}
});

test('rapid style writes serialize and stale failure cannot overwrite final selection',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const local=u.ctx.chrome.storage.local,original=local.set;let release,started;const gate=new Promise(r=>started=r);let calls=0;
 local.set=async d=>{if('mapStylePreference'in d&&++calls===1){started();await new Promise(r=>release=r);throw Error('storage blocked');}return original(d);};
 await u.elements.get('map-style-bright').click();await gate;await u.elements.get('map-style-3d').click();release();await u.run('mapStyleWrite');
 assert.equal((await local.get('mapStylePreference')).mapStylePreference,'3d');assert.equal(u.elements.get('map-style-3d').getAttribute('aria-pressed'),'true');assert.equal(u.elements.get('map-style-save-retry').hidden,true);
 local.set=async()=>{throw Error('storage blocked');};await u.elements.get('map-style-liberty').click();await u.run('mapStyleWrite');assert.equal(u.elements.get('map-style-save-retry').hidden,false);
 local.set=original;await u.elements.get('map-style-save-retry').click();assert.equal((await local.get('mapStylePreference')).mapStylePreference,'liberty');assert.equal(u.elements.get('map-style-save-retry').hidden,true);
});
test('failed late preference restore preserves newer saved 3D success feedback',async()=>{
 const h=harness(),u=uiHarness(h),local=u.ctx.chrome.storage.local,original=local.get;let release,started;const gate=new Promise(r=>started=r);
 local.get=async k=>{if(k==='mapStylePreference'){started();await new Promise(r=>release=r);throw Error('read blocked');}return original(k);};
 const loading=u.start();await gate;await u.elements.get('map-style-3d').click();await u.run('mapStyleWrite');
 const status=u.elements.get('map-style-status');assert.equal(status.textContent,'已记住地图风格（仅界面偏好）');
 release();await loading;
 assert.equal(status.textContent,'已记住地图风格（仅界面偏好）');assert.equal(u.run('mapStylePreference'),'3d');
 assert.equal((await original('mapStylePreference')).mapStylePreference,'3d');assert.equal(u.elements.get('map-style-3d').getAttribute('aria-pressed'),'true');assert.equal(u.elements.get('map-style-save-retry').hidden,true);
});
test('initial preference read failure still reports Liberty fallback',async()=>{
 const h=harness(),u=uiHarness(h),local=u.ctx.chrome.storage.local,original=local.get;
 local.get=async k=>{if(k==='mapStylePreference')throw Error('read blocked');return original(k);};
 await u.start();assert.equal(u.elements.get('map-style-status').textContent,'无法读取风格偏好，暂用 Liberty。');assert.equal(u.run('mapStylePreference'),'liberty');assert.equal(u.elements.get('map-style-liberty').getAttribute('aria-pressed'),'true');
});
test('late preference restore cannot overwrite a newer user click',async()=>{
 const h=harness(),u=uiHarness(h),local=u.ctx.chrome.storage.local,original=local.get;let release,started;const gate=new Promise(r=>started=r);
 local.get=async k=>{if(k==='mapStylePreference'){started();await new Promise(r=>release=r);return {mapStylePreference:'bright'};}return original(k);};
 const loading=u.start();await gate;await u.elements.get('map-style-3d').click();release();await loading;await u.run('mapStyleWrite');assert.equal(u.run('mapStylePreference'),'3d');
});

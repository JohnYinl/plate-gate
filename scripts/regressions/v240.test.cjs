const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const {uiHarness}=require('./ui-harness.cjs');
const wire=(h,r)=>new Promise(resolve=>h.events.message({action:'v2',...r},{},resolve));
const clone=v=>JSON.parse(JSON.stringify(v));
function workerWire(h){
 const original={...h.chrome.debugger},s={native:new Set(),attaches:[],detaches:[],commands:[],targets:['advanced-worker'],refuse:false};
 h.chrome.debugger.getTargets=async()=>[...await original.getTargets(),...s.targets.map(id=>({id,type:'worker',url:'https://example.com/'+id,attached:s.native.has(id)}))];
 h.chrome.debugger.attach=(t,v,cb)=>{if(!t.targetId)return original.attach(t,v,cb);s.attaches.push(t.targetId);const done=()=>{s.native.add(t.targetId);cb();};if(s.holdAttach){s.releaseAttach=done;s.holdAttach=false;}else done();};
 h.chrome.debugger.detach=(t,cb)=>{if(!t.targetId)return original.detach(t,cb);s.detaches.push(t.targetId);if(s.refuse){h.chrome.runtime.lastError={message:'Cannot attach to this target.'};cb();h.chrome.runtime.lastError=null;}else{s.native.delete(t.targetId);cb();}};
 h.chrome.debugger.sendCommand=(t,m,p,cb)=>{s.commands.push({t,m,p});if(t.targetId)return cb({});return original.sendCommand(t,m,p,cb);};return s;
}
test('240 运行切片：默认无独立attach和timer，意外Shared flat释放，显式开沿direct路径',async()=>{
 const h=harness(),s=workerWire(h);let timers=0;h.run('globalThis.timerCalls=0;setInterval=()=>{timerCalls++;return 1;}');
 await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');await h.settle();await h.run('scanUnattachedWorkerTargets()');
 assert.deepEqual(s.attaches,[],'默认不得独立attach');assert.equal(h.run('timerCalls'),0,'默认不得无效轮询');
 h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:'accidental-shared',targetInfo:{type:'shared_worker',url:'https://example.com/shared.js'},waitingForDebugger:true});await h.settle();
 assert.equal(h.run('childSessionsByTab.get(1).has("accidental-shared")'),false);assert.ok(s.commands.some(c=>c.m==='Target.detachFromTarget'&&c.p.sessionId==='accidental-shared'));assert.equal(s.commands.some(c=>c.t.sessionId==='accidental-shared'&&c.m.startsWith('Emulation.')),false);
 const snap=await wire(h,{op:'snapshot'});snap.config.workerConfig.sharedWorkerEnabled=true;
 assert.equal((await wire(h,{op:'commit',revision:snap.revision,config:snap.config,workerConfirmed:true})).status,'ok');await h.settle();await h.run('scanUnattachedWorkerTargets()');
 assert.deepEqual(s.attaches,['advanced-worker']);assert.equal(h.run('timerCalls'),1);assert.ok(s.commands.some(c=>c.t.targetId==='advanced-worker'&&c.m==='Emulation.setLocaleOverride'));
 const state=(await wire(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state;assert.equal(state.workerControl.enabled,true);assert.match(state.workerControl.label,/独立Worker.*含SharedWorker/);
 const diag=(await wire(h,{op:'diagnosticSnapshot'})).snapshot;assert.equal(diag.workerControl.enabled,true);assert.equal(JSON.stringify(diag).includes('advanced-worker'),false);
});
test('240 关闭切片：保存关闭取消扫描，拒绝保留owner债务和错误，同值关闭可重试',async()=>{
 const h=harness(),s=workerWire(h);await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');let snap=await wire(h,{op:'snapshot'});snap.config.workerConfig.sharedWorkerEnabled=true;await wire(h,{op:'commit',revision:0,config:snap.config,workerConfirmed:true});await h.settle();
 const owner=h.run('directWorkerOwners.get("advanced-worker")');assert.ok(owner);h.local.pendingApplication={revision:1,state:'saved',reason:'independent-page-intent'};s.refuse=true;
 snap=await wire(h,{op:'snapshot'});snap.config.workerConfig.sharedWorkerEnabled=false;const off=await wire(h,{op:'commit',revision:snap.revision,config:snap.config,workerConfirmed:true});
 assert.equal(off.status,'error');assert.equal(off.saved,true);assert.equal(h.local.workerConfig.sharedWorkerEnabled,false);assert.equal(h.run('workerTargetScanTimer'),null);assert.equal(owner.cancelled,true);assert.equal(h.run('directWorkerOwners.get("advanced-worker")'),owner);assert.equal(h.local.workerApplication.state,'error');assert.equal(h.local.pendingApplication.reason,'independent-page-intent');
 const attempts=s.detaches.length;await h.run('scanUnattachedWorkerTargets()');await h.run('ensureWorkerTargetScanner()');await h.settle();assert.equal(s.detaches.length,attempts,'不能高频重试清理');assert.equal(s.attaches.length,1);
 s.refuse=false;snap=await wire(h,{op:'snapshot'});const retry=await wire(h,{op:'commit',revision:snap.revision,config:snap.config,workerConfirmed:true});assert.equal(retry.status,'ok');assert.equal(h.run('directWorkerOwners.size'),0);assert.equal(h.local.workerApplication.state,'inactive');assert.equal(h.local.pendingApplication.reason,'independent-page-intent');assert.equal(h.reloads().length,0);
});
test('240 迟到切片：高级关闭后的迟到attach不配置、不复活，清理拒绝独立可重试',async()=>{
 for(const refuse of [false,true]){
 const h=harness(),s=workerWire(h);s.targets=[];await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');let snap=await wire(h,{op:'snapshot'});snap.config.workerConfig.sharedWorkerEnabled=true;await wire(h,{op:'commit',revision:0,config:snap.config,workerConfirmed:true});await h.settle();
 s.targets=['late-advanced'];s.holdAttach=true;const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();assert.equal(typeof s.releaseAttach,'function');
 h.local.pendingApplication={revision:1,state:'saved',reason:'independent-page-intent'};snap=await wire(h,{op:'snapshot'});snap.config.workerConfig.sharedWorkerEnabled=false;await wire(h,{op:'commit',revision:snap.revision,config:snap.config,workerConfirmed:true});s.refuse=refuse;s.releaseAttach();await scan;await h.settle();
 assert.equal(s.commands.some(c=>c.t.targetId==='late-advanced'),false);assert.equal(h.run('workerTargetScanTimer'),null);assert.equal(h.local.pendingApplication.reason,'independent-page-intent');
 if(refuse){assert.equal(h.local.workerApplication.state,'error');assert.equal(h.run('directWorkerOwners.size'),1);s.refuse=false;snap=await wire(h,{op:'snapshot'});assert.equal((await wire(h,{op:'commit',revision:snap.revision,config:snap.config,workerConfirmed:true})).status,'ok');}
 assert.equal(h.run('directWorkerOwners.size'),0);h.events.debugEvent({targetId:'late-advanced'},'Inspector.targetReloadedAfterCrash',{});await h.settle();await h.run('scanUnattachedWorkerTargets()');assert.equal(s.attaches.length,1);assert.equal(h.reloads().length,0);
 }
});
test('240 UI切片：独立高级确认、撤销、失败重试和导入有效diff贯通真实后台',async()=>{
 const h=harness(),s=workerWire(h);await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);assert.ok(e('worker-enabled'),'需要独立高级分区');assert.equal(e('worker-enabled').checked,false);
 e('language').value='unsaved-language';await e('language').fire('input');e('worker-enabled').checked=true;await e('worker-enabled').fire('change');await e('save-worker').fire('click');assert.equal((await wire(h,{op:'snapshot'})).config.workerConfig.sharedWorkerEnabled,false);assert.match(e('state-worker').textContent,/确认/);
 await e('undo-worker').fire('click');assert.equal(e('worker-enabled').checked,false);assert.equal(e('language').value,'unsaved-language');
 e('worker-enabled').checked=true;await e('worker-enabled').fire('change');e('worker-confirm').checked=true;await e('save-worker').fire('click');await h.settle();assert.equal(h.local.workerConfig.sharedWorkerEnabled,true);assert.equal(e('language').value,'unsaved-language');assert.equal(h.local.languageConfig.enabled,false);assert.match(e('state-worker').textContent,/扫描前.*原生.*终止/);
 s.refuse=true;e('worker-enabled').checked=false;await e('worker-enabled').fire('change');await e('save-worker').fire('click');assert.equal(h.local.workerConfig.sharedWorkerEnabled,false);assert.match(e('state-worker').textContent,/失败/);assert.equal(e('save-worker').disabled,false);s.refuse=false;await e('save-worker').fire('click');assert.equal(h.run('directWorkerOwners.size'),0);assert.equal(h.local.workerApplication.state,'inactive');
 const doc=(await wire(h,{op:'export'})).document;doc.config.workerConfig.sharedWorkerEnabled=true;e('import-text').value=JSON.stringify(doc);await e('import-text').fire('input');await e('preview-import').fire('click');assert.equal(u.run('effectiveImportConfig().workerConfig.sharedWorkerEnabled'),false);assert.match(e('import-effect').textContent,/后台脚本保护.*未授权/);await e('confirm-import').fire('click');assert.equal(h.local.workerConfig.sharedWorkerEnabled,false);
 await e('preview-import').fire('click');e('import-worker').checked=true;await e('import-worker').fire('change');assert.equal(u.run('effectiveImportConfig().workerConfig.sharedWorkerEnabled'),true);assert.ok(e('import-diff').children.some(d=>d.children[0]?.textContent.includes('workerConfig')));await e('confirm-import').fire('click');assert.equal(h.local.workerConfig.sharedWorkerEnabled,true);assert.equal(e('language').value,'unsaved-language');
 await e('import-text').fire('input');assert.equal(e('import-worker').checked,false);assert.equal(h.reloads().length,0);
});
test('240 自动导航切片：首次接管和complete不补刷、不误报首屏，repair仍一次安全刷新',async()=>{
 for(const event of ['updated','activated']){
 const h=harness();h.local.pendingApplication={revision:0,state:'saved',reason:'independent-page-intent'};if(event==='updated')await h.update({status:'loading'});else{h.events.activated({tabId:1});await h.settle();}
 await h.update({status:'complete'});assert.equal(h.reloads().length,0,'自动附加不可补刷');assert.equal(h.run('pendingSpoofReloadTabs.size'),0);assert.equal(await h.run('hasSpoofReady(1,"https://example.com/a")'),false,'complete晚于attach不证明首脚本受控');
 const u=uiHarness(h);await u.start();const state=(await wire(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state;assert.equal(state.firstLoad.state,'unconfirmed');assert.match(u.elements.get('effect-reason').textContent,/首次加载.*旧设置.*刷新/);assert.equal(h.local.pendingApplication.reason,'independent-page-intent');
 assert.equal((await wire(h,{op:'repair',tabId:1,url:h.tabs.get(1).url})).status,'ok');assert.equal(h.reloads().length,1);await h.update({status:'complete'});assert.equal(await h.run('hasSpoofReady(1,"https://example.com/a")'),true);
 }
});
test('240 早接管切片：原生created和beforeNavigate入口尽早接管但不承诺首次首脚本',async()=>{
 const h=harness();assert.equal(typeof h.events.created,'function');assert.equal(typeof h.events.beforeNavigate,'function');assert.ok(h.chrome.runtime.getManifest().permissions.includes('webNavigation'));
 h.tabs.set(2,{id:2,url:'chrome://newtab/',status:'complete'});h.events.created({...h.tabs.get(2)});await h.settle();assert.equal(h.attached.has(2),false);h.events.beforeNavigate({tabId:2,frameId:0,url:'https://example.com/new'});await h.settle();assert.equal(h.attached.has(2),false,'未匹配真实标签地址不可套用未来配置');
 h.tabs.set(2,{id:2,url:'https://example.com/new',status:'loading'});h.events.beforeNavigate({tabId:2,frameId:0,url:'https://example.com/new'});await h.settle();assert.equal(h.attached.has(2),true);h.tabs.get(2).status='complete';h.events.updated(2,{status:'complete'},{...h.tabs.get(2)});await h.settle();assert.equal(h.reloads().length,0);assert.equal(await h.run('hasSpoofReady(2,"https://example.com/new")'),false);
 h.tabs.set(3,{id:3,url:'https://example.com/created',status:'loading'});h.events.created({...h.tabs.get(3)});await h.settle();assert.equal(h.attached.has(3),true);assert.equal(h.reloads().length,0);
 // A session configured before notification of a same-host navigation is a controlled prerequisite, not website measurement.
 h.tabs.get(2).url='https://example.com/next';h.tabs.get(2).status='loading';h.events.beforeNavigate({tabId:2,frameId:0,url:h.tabs.get(2).url});await h.settle();h.events.updated(2,{status:'loading',url:h.tabs.get(2).url},{...h.tabs.get(2)});await h.settle();h.tabs.get(2).status='complete';h.events.updated(2,{status:'complete'},{...h.tabs.get(2)});await h.settle();assert.equal(await h.run('hasSpoofReady(2,"https://example.com/next")'),true);assert.equal(h.reloads().length,0);
});
test('240 导航围栏切片：迟到attach遇重定向不可把旧配置或首屏证据套给新目标',async()=>{
 for(const excluded of [true,false]){
 const h=harness();h.tabs.get(1).status='loading';const original={...h.chrome.debugger};let release;const commands=[];
 h.chrome.debugger.attach=(t,v,cb)=>{if(!release){release=()=>original.attach(t,v,cb);return;}return original.attach(t,v,cb);};
 h.chrome.debugger.sendCommand=(t,m,p,cb)=>{commands.push({t,m,p,url:h.tabs.get(1).url});return original.sendCommand(t,m,p,cb);};
 h.events.created({...h.tabs.get(1)});await h.settle();assert.equal(typeof release,'function');
 if(excluded)h.local.excludedDomains=['redirect.example'];h.tabs.get(1).url='https://redirect.example/new';h.events.beforeNavigate({tabId:1,frameId:0,url:h.tabs.get(1).url});await h.settle();release();await h.settle();
 assert.equal(h.attached.has(1),!excluded);if(excluded)assert.equal(commands.some(c=>c.m.startsWith('Emulation.')),false,'迟到旧attach不可对已排除目标配置');
 h.tabs.get(1).status='complete';h.events.updated(1,{status:'complete'},{...h.tabs.get(1),url:'https://example.com/a'});await h.settle();assert.equal(await h.run('hasSpoofReady(1,"https://example.com/a")'),false);assert.equal(h.reloads().length,0);
 }
});
test('240 恢复切片：冷启动IP变化不刷新，未确认首屏有真实主动应用入口',async()=>{
 const h=harness();h.attached.add(1);h.local.lastLocation={latitude:1,longitude:2,timezone:'UTC'};h.run('fetch=async()=>({ok:true,json:async()=>({latitude:35,longitude:139,timezone:"Asia/Tokyo"})})');await h.run('initializeExtension()');await h.settle();assert.equal(h.local.lastIPLocation.timezone,'Asia/Tokyo');assert.equal(h.reloads().length,0,'冷启动即使IP变化也不得刷新');
 const u=uiHarness(h);await u.start();assert.equal(h.local.pendingApplication,undefined);assert.equal(u.elements.get('apply-pending').disabled,false,'未确认首屏不能只给死掉的主动应用入口');await u.elements.get('apply-pending').fire('click');assert.equal(h.reloads().length,1);
});
test('240 证据失效切片：自动错目标恢复或能力失败不能保留旧首屏就绪标记',async()=>{
 for(const kind of ['wrong-target','capability-failure']){
 const h=harness();h.attached.add(1);h.run('attachedTabIds.add(1)');await h.run('setSpoofReady(1,"https://example.com/a")');const original=h.chrome.debugger.sendCommand;
 h.chrome.debugger.sendCommand=(t,m,p,cb)=>{if(kind==='wrong-target'&&m==='Runtime.evaluate'&&p.expression==='location.href')return cb({result:{value:'https://wrong.example/'}});if(kind==='capability-failure'&&m==='Emulation.setTimezoneOverride'){h.chrome.runtime.lastError={message:'真实能力拒绝'};cb();h.chrome.runtime.lastError=null;return;}return original(t,m,p,cb);};
 h.events.activated({tabId:1});await h.settle();await h.update({status:'complete'});assert.equal(await h.run('hasSpoofReady(1,"https://example.com/a")'),false);assert.equal(h.reloads().length,0);assert.equal((await wire(h,{op:'status',tabId:1,url:h.tabs.get(1).url})).state.firstLoad.state,'unconfirmed');
 }
});
test('240 首屏回包切片：迟到策略读取不得复活旧URL标记，升级旧标记不视为证明',async()=>{
 const legacy=harness({spoofReadyTabs:{1:{url:'https://example.com/a',ts:1}}});assert.equal(await legacy.run('hasSpoofReady(1,"https://example.com/a")'),false,'旧版complete生成的标记缺少新合同证明');
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');const get=h.chrome.storage.local.get;let release,held=false;
 h.chrome.storage.local.get=async keys=>{const data=await get(keys);if(!held&&Array.isArray(keys)&&keys.length===2&&keys.includes('siteScopeConfig')){held=true;return new Promise(r=>release=()=>r(data));}return data;};
 h.tabs.get(1).url='https://example.com/first';h.tabs.get(1).status='loading';h.events.beforeNavigate({tabId:1,frameId:0,url:h.tabs.get(1).url});await h.settle();assert.equal(typeof release,'function');
 h.tabs.get(1).url='https://new.example/last';h.events.beforeNavigate({tabId:1,frameId:0,url:h.tabs.get(1).url});await h.settle();release();await h.settle();assert.equal(await h.run('hasSpoofReady(1,"https://example.com/first")'),false);assert.equal(h.reloads().length,0);
});
test('240 扫描调度围栏切片：关闭期间迟到enabled读取不得重建无效timer',async()=>{
 const h=harness(),s=workerWire(h);s.targets=[];await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');let c=await wire(h,{op:'snapshot'});c.config.workerConfig.sharedWorkerEnabled=true;await wire(h,{op:'commit',revision:0,config:c.config,workerConfirmed:true});await h.settle();
 const get=h.chrome.storage.local.get;let release,held=false;h.chrome.storage.local.get=async keys=>{const d=await get(keys);if(keys==='extensionEnabled'&&!held){held=true;return new Promise(r=>release=()=>r(d));}return d;};
 const scheduling=h.run('ensureWorkerTargetScanner()');await h.settle();assert.equal(typeof release,'function');c=await wire(h,{op:'snapshot'});c.config.workerConfig.sharedWorkerEnabled=false;await wire(h,{op:'commit',revision:c.revision,config:c.config,workerConfirmed:true});release();await scheduling;await h.settle();assert.equal(h.run('workerTargetScanTimer'),null);assert.deepEqual(s.attaches,[]);
});
test('240 高级反馈切片：迟到清理失败通过storage事件展示本区错误且保留其他草稿',async()=>{
 const h=harness(),s=workerWire(h);s.targets=[];await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');const u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('worker-enabled').checked=true;await e('worker-enabled').fire('change');e('worker-confirm').checked=true;await e('save-worker').fire('click');await h.settle();
 s.targets=['ui-late'];s.holdAttach=true;const scan=h.run('scanUnattachedWorkerTargets()');await h.settle();e('worker-enabled').checked=false;await e('worker-enabled').fire('change');await e('save-worker').fire('click');
 e('language').value='newer-draft';await e('language').fire('input');const set=h.chrome.storage.local.set;h.chrome.storage.local.set=async values=>{await set(values);if(values.workerApplication)await u.change({workerApplication:{newValue:clone(values.workerApplication)}});};s.refuse=true;s.releaseAttach();await scan;await h.settle();assert.match(e('state-worker').textContent,/WORKER_CLEANUP_FAILED/);assert.equal(e('state-worker').className,'state-error');assert.equal(e('language').value,'newer-draft');assert.equal(e('save-worker').disabled,false);s.refuse=false;await e('save-worker').fire('click');assert.equal(h.run('directWorkerOwners.size'),0);
});
test('240 验收补充：高级分区冲突比较与跨区保存保留独立基线',async()=>{
 const h=harness(),u=uiHarness(h);await u.start();const e=id=>u.elements.get(id);e('worker-enabled').checked=true;await e('worker-enabled').fire('change');e('worker-confirm').checked=true;
 h.local.workerConfig={sharedWorkerEnabled:true};h.local.configRevision=1;await u.change({configRevision:{newValue:1}});e('conflict-section').value='worker';await e('conflict-section').fire('change');assert.ok(e('conflict-diff').children.some(d=>d.children[0]?.textContent.includes('sharedWorkerEnabled')));
 await e('save-worker').fire('click');assert.equal(h.local.configRevision,1,'过期草稿必须被后台拒绝');await e('conflict-adopt').fire('click');assert.equal(e('worker-enabled').checked,true);
 e('worker-enabled').checked=false;await e('worker-enabled').fire('change');e('scope-domains').value='another.example';await e('scope-domains').fire('input');await e('save-scope').fire('click');assert.equal(e('worker-enabled').checked,false);assert.equal(u.run('dirty.has("worker")'),true);await e('save-worker').fire('click');assert.equal(h.local.workerConfig.sharedWorkerEnabled,false);assert.deepEqual(h.local.siteScopeConfig.domains,['another.example']);
});
test('240 验收补充：旧存储真实初始化默认不扫描，默认合法iframe与Dedicated仍配置',async()=>{
 const h=harness(),s=workerWire(h);await h.run('initializeExtension()');await h.settle();assert.deepEqual(s.attaches,[]);assert.equal(h.run('workerTargetScanTimer'),null);assert.equal((await wire(h,{op:'snapshot'})).config.workerConfig.sharedWorkerEnabled,false);
 for(const type of ['iframe','worker']){const id='default-'+type;h.events.debugEvent({tabId:1},'Target.attachedToTarget',{sessionId:id,targetInfo:{type,url:'https://example.com/child'},waitingForDebugger:true});await h.settle();assert.ok(s.commands.some(c=>c.t.sessionId===id&&c.m==='Emulation.setTimezoneOverride'));assert.ok(s.commands.some(c=>c.t.sessionId===id&&c.m==='Runtime.runIfWaitingForDebugger'));}
 assert.deepEqual(s.attaches,[]);assert.equal(h.reloads().length,0);
});
test('241 版本切片：manifest、侧栏与说明为2.4.1，保留schema4和原权限',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'../../src');const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));assert.equal(manifest.version,'2.11.0');assert.deepEqual(manifest.permissions,['storage','alarms','debugger','scripting','tabs','webNavigation','privacy','notifications','declarativeNetRequest','sidePanel']);assert.match(fs.readFileSync(path.join(root,'sidepanel.html'),'utf8'),/PlateGate · 地域切换 2\.11\.0/);assert.match(fs.readFileSync(path.join(root,'README.md'),'utf8'),/schemaVersion":5/);
});
test('240 配置切片：默认和严格旧文档关闭独立Worker，新schema4严格往返',async()=>{
 const h=harness();const s=await wire(h,{op:'snapshot'});assert.ok(s.config.workerConfig,'缺少独立Worker默认配置');assert.deepEqual(clone(s.config.workerConfig),{sharedWorkerEnabled:false});
 const {document:doc}=await wire(h,{op:'export'});assert.equal(doc.schemaVersion,5);
 const preview=async d=>wire(h,{op:'previewImport',text:JSON.stringify(d)});
 assert.equal((await preview(doc)).status,'ok');
 for(const version of [2,3]){const old=clone(doc);old.schemaVersion=version;delete old.config.timezoneConfig.nativeEnhancement;delete old.config.workerConfig;if(version===2)old.config.proxyConfig={enabled:false,scheme:'http',host:'localhost',port:8080,bypassList:[]};const r=await preview(old);assert.equal(r.status,'ok');assert.equal(r.preview.config.workerConfig.sharedWorkerEnabled,false);old.config.workerConfig={sharedWorkerEnabled:true};assert.equal((await preview(old)).status,'error');}
 for(const w of [undefined,{},true,{sharedWorkerEnabled:'true'},{sharedWorkerEnabled:false,unknown:true}]){const bad=clone(doc);if(w===undefined)delete bad.config.workerConfig;else bad.config.workerConfig=w;assert.equal((await preview(bad)).status,'error');}
 doc.config.workerConfig.sharedWorkerEnabled=true;let r=await preview(doc);assert.match(r.preview.warnings.join(' '),/扫描前.*原生.*终止/);
 r=await wire(h,{op:'commit',revision:0,config:doc.config});assert.equal(r.status,'ok');assert.equal(r.config.workerConfig.sharedWorkerEnabled,false,'后台必须拒绝默默开启');
 r=await wire(h,{op:'commit',revision:0,config:doc.config,workerConfirmed:true});assert.equal(r.status,'ok');assert.equal(r.config.workerConfig.sharedWorkerEnabled,true);
 assert.equal((await wire(h,{op:'export'})).document.config.workerConfig.sharedWorkerEnabled,true);
});

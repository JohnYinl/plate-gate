const {test}=require('node:test');
const assert=require('node:assert/strict');
const {harness}=require('./runtime-harness.cjs');
const {uiHarness}=require('./ui-harness.cjs');
const text=el=>el?[el.textContent,...el.children.map(text)].join(' '):'';
test('完整收口：页面行已同步但全局应用失败时报告必须展示原始全局错误',async()=>{
 const h=harness();h.local.extensionEnabled=false;
 const u=uiHarness(h);await u.start();
 await h.run(`(async()=>{const r=await beginApplication('commit',0,[applicationRow({id:1,url:'https://example.com/a'},'synced','ENGINE_SYNCED_NO_RELOAD')]);await failApplicationReport(r,'EXPECTED_GLOBAL_FAILURE');})()`);
 const report=await h.run('getApplicationReport()');assert.equal(report.globalError,'EXPECTED_GLOBAL_FAILURE');assert.equal(report.rows[0].status,'synced');
 await u.elements.get('read-application-report').fire('click');
 const rendered=text(u.elements.get('application-meta'))+' '+text(u.elements.get('application-rows'));
 assert.match(rendered,/EXPECTED_GLOBAL_FAILURE/,'生产报告已有globalError，不能只画成功的页面行而漏报');
 assert.equal(u.elements.get('application-meta').className,'state-error');
 assert.equal(u.elements.get('application-rows').children.length,1,'原页面行继续保留');
});

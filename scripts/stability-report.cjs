'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..','reports'),version=require('../src/manifest.json').version;
const out=path.join(root,'compatibility-'+version);
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const source=read(path.join(out,'native.json')).源文件SHA256;
const median=arr=>{
 const a=arr.slice().sort((a,b)=>a-b);
 return Number(((a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2).toFixed(2));
};
const summary={},series={};
for(const browser of ['chrome','edge']){
 const file=path.join(root,'soak-'+browser+'-'+version,'native.json');
 const report=read(file);
 assert.deepEqual(report.源文件SHA256,source);
 assert.equal(report.版本,version);
 assert.ok(report.测试期间源码未变&&report.临时根目录已清理);
 assert.equal(report.结果.length,1);
 const item=report.结果[0];
 assert.equal(item.浏览器,browser);
 assert.ok(item.断言通过&&item.临时配置已清理);
 const log=item.samples,rows=phase=>log.filter(x=>x.phase===phase);
 const releases=rows('released'),idle=rows('sleep'),wake=rows('wake'),steady=rows('checkpoint'),load=rows('load');
 const {seconds,rounds,batches,pages}=item.检查.at(-1).结果;
 assert.ok(seconds>=1800&&rounds>=5&&pages===9*batches+rounds);
 assert.equal(load.length,batches);
 assert.equal(rows('drain').length+steady.length,batches);
 assert.equal(steady.length,8);
 assert.ok(steady.every(r=>r.round===4&&r.retainedKiB>0));
 assert.equal(load.filter(r=>r.round===4).length,80);
 for(const list of [releases,idle,wake]){
  assert.equal(list.length,rounds);
  list.forEach((r,i)=>assert.equal(r.round,i+1));
 }
 assert.ok(wake.every(r=>r.workerReplaced&&r.deliveryMs>0));
 const keys=Object.keys(log[0].counters);
 assert.equal(keys.length,15);
 for(const r of log.filter(r=>r.counters)){
  assert.deepEqual(Object.keys(r.counters).sort(),keys.slice().sort());
  assert.equal(r.committed,r.pages);
  assert.equal(r.attached,r.pages);
  assert.equal(r.attached,r.counters.connections);
  assert.equal(r.pages,({baseline:0,released:0,load:10,checkpoint:1,drain:1})[r.phase]);
  assert.ok(r.privateMiB>0&&r.workerHeapKiB>0);
 }
 for(const r of releases){
  assert.ok(r.retainedKiB>0);
  for(const k of keys)assert.ok(r.counters[k]===0||(k==='reloadGuards'&&r.counters[k]<=log[0].counters[k]));
 }
 const span=(a,k)=>({median:median(a.map(r=>r[k])),max:Math.max(...a.map(r=>r[k]))});
 const trend=k=>({first5:median(releases.slice(0,5).map(r=>r[k])),last5:median(releases.slice(-5).map(r=>r[k])),...span(releases,k)});
 summary[browser]={version:item.版本,seconds,rounds,batches,pages,idleMs:span(idle,'idleMs'),deliveryMs:span(wake,'deliveryMs'),
  releasedHeapKiB:trend('retainedKiB'),releasedPrivateMiB:trend('privateMiB'),loadPrivateMiB:span(load,'privateMiB'),
  checkpointsKiB:steady.map(r=>r.retainedKiB),releaseMax:Object.fromEntries(keys.map(k=>[k,Math.max(...releases.map(r=>r.counters[k]))]))};
 series[browser]=log.filter(r=>r.counters).map(r=>[r.s,r.privateMiB,r.retainedKiB,r.phase]);
 fs.copyFileSync(file,path.join(out,'soak-'+browser+'.json'));
}
fs.writeFileSync(path.join(out,'stability.json'),JSON.stringify(summary,null,2)+'\n');
const template=fs.readFileSync(path.join(__dirname,'stability.html'),'utf8');
fs.writeFileSync(path.join(out,'stability.html'),template.replace('/*DATA*/',JSON.stringify(series)).replace('/*VERSION*/',version));
console.log(JSON.stringify(summary,null,2));

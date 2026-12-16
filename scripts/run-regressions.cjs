'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),version=JSON.parse(fs.readFileSync(path.join(root,'src/manifest.json'))).version;
const folder=path.join(root,'reports','compatibility-'+version);
function hashes(){const out={};for(const name of fs.readdirSync(path.join(root,'src'),{recursive:true}).sort()){const file=path.join(root,'src',name);if(fs.statSync(file).isFile())out[name.split(path.sep).join('/')]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');}return out;}
const before=hashes(),started=new Date().toISOString();
const result=spawnSync(process.execPath,['--test','--test-timeout=10000','--test-reporter=tap','scripts/regressions/all.test.cjs'],{cwd:root,encoding:'utf8',timeout:90000,maxBuffer:16*1024*1024,windowsHide:true});
const tap=(result.stdout||'')+(result.stderr||'');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'regressions.tap'),tap);
const read=name=>Number(tap.match(new RegExp('^# '+name+' (\\d+)$','m'))?.[1]??NaN);
const counts={总数:read('tests'),通过:read('pass'),失败:read('fail'),取消:read('cancelled'),跳过:read('skipped'),待办:read('todo')};
const unchanged=JSON.stringify(before)===JSON.stringify(hashes());
const ok=result.status===0&&counts.总数>=330&&counts.通过===counts.总数&&counts.失败===0&&counts.取消===0&&counts.跳过===0&&counts.待办===0&&unchanged;
fs.writeFileSync(path.join(folder,'regressions.json'),JSON.stringify({版本:version,开始:started,结束:new Date().toISOString(),Node:process.version,计数:counts,断言通过:ok,源文件SHA256:before,测试期间源码未变:unchanged,TAP_SHA256:createHash('sha256').update(tap).digest('hex')},null,2)+'\n');
console.log('回归验收：'+counts.通过+'/'+counts.总数+' 通过；失败 '+counts.失败+'，取消 '+counts.取消+'，跳过 '+counts.跳过+'。');console.log('完整记录：reports/compatibility-'+version+'/regressions.tap');
if(!ok){console.error('回归未通过；请查看完整记录。');if(result.error)console.error(result.error.message);process.exitCode=1;}

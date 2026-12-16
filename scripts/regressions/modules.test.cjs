'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {audit,violations,analyze,root}=require('../module-audit.cjs');
const {harness}=require('./runtime-harness.cjs');

test('Both native entry points form complete, statically checked import graphs',()=>{
 const result=audit();
 assert.equal(result['background.js'].modules,25);
 assert.equal(result['panel-entry.js'].modules,15);
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
 assert.equal(manifest.background.type,'module');
 const html=fs.readFileSync(path.join(root,'sidepanel.html'),'utf8');
 assert.deepEqual([...html.matchAll(/<script [^>]+>/g)].map(m=>m[0]),['<script type="module" src="panel-entry.js">']);
});
test('Module audit rejects undeclared access and imported assignment, permits lexical shadowing',()=>{
 assert.deepEqual(violations(analyze('function f(){ return other(); }'),false),['other']);
 assert.deepEqual(violations(analyze('import {state} from "./x.js"; state++'),true),['state']);
 assert.deepEqual(violations(analyze('const a={name:1}; function f({other}){return other(a.name)}'),true),[]);
});
test('Closing 100 tabs releases session, reload, timezone and child records',async()=>{
 const rows=await require('./resource-cycle.cjs').run();
 for(const {closed,...metrics} of rows){
  assert.ok(Object.values(metrics).every(v=>v===0),'after '+closed+': '+JSON.stringify(metrics));
 }
});
test('Reload cancellation is permanent even when a tab ID is reused',()=>{
 const h=harness();
 h.run('globalThis.first=captureReloadGuard(1);globalThis.other=captureReloadGuard(2);cancelTabReloads(1)');
 assert.equal(h.run('first()'),false);assert.equal(h.run('other()'),true);
 h.run('globalThis.next=captureReloadGuard(1)');
 assert.equal(h.run('first()'),false);assert.equal(h.run('next()'),true);
 h.run('cancelTabReloads(1);cancelTabReloads(2)');
 assert.equal(h.run('tabReloadTokens.size'),0);
});
test('A late target_closed after tab removal cannot retain the old debugger state',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 h.tabs.delete(1);h.attached.delete(1);h.events.removed(1);h.events.detach({tabId:1},'target_closed');
 await h.settle();
 assert.equal(h.run('debuggerStateByTab.has(1)||attachmentOwners.has(1)||tabReloadTokens.has(1)'),false);
});
test('Resource summary includes only nonnegative integer counts and no page identity',async()=>{
 const h=harness();await h.run('ensureDebuggerAttached(1,{reloadOnAttach:false})');
 const {resources}=await h.run('diagnosticSnapshot()');
 assert.equal(resources.connections,1);assert.equal(resources.owners,1);
 assert.ok(Object.values(resources).every(v=>Number.isSafeInteger(v)&&v>=0));
 assert.doesNotMatch(JSON.stringify(resources),/example.com/);
});

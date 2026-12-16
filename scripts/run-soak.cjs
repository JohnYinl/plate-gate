'use strict';
const {spawn}=require('node:child_process');
const path=require('node:path');
for(const name of ['chrome','edge']){
 const child=spawn(process.execPath,[path.join(__dirname,'timezone-browser.cjs'),name],{
  stdio:'inherit',windowsHide:true,env:{...process.env,RG_SOAK:'1',RG_PERF:'0'}
 });
 child.on('error',error=>{console.error(error);process.exitCode=1});
 child.on('close',code=>{if(code!==0)process.exitCode=1});
}

const {OBAdapter}=require('/app/server/dist/memory/ob.js');
const fs=require('node:fs'),assert=require('node:assert/strict'),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const adapter=new OBAdapter({root:'/tmp/standstill',python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER},'test','synthetic');
(async()=>{
 await adapter.health();
 const child=adapter.process;
 child.kill('SIGSTOP');
 await sleep(300);
 const state=()=>fs.existsSync('/proc/'+child.pid)?fs.readFileSync('/proc/'+child.pid+'/status','utf8').match(/^State:.+$/m)[0]:'exited';
 const start=Date.now();
 try{
  console.log('before',state());
  await assert.rejects(adapter.health(),/OB unavailable/);
  console.log('request rejected_ms',Date.now()-start,state());
  await sleep(8000);
  console.log('after grace_ms',Date.now()-start,state());
  if(state()!=='exited'){
   await assert.rejects(adapter.health(),/OB stopping/);
   console.log('OB stopping; cannot restart without external intervention');
   process.exitCode=1;
  }
 }finally{
  if(state()!=='exited'){console.log('harness sends SIGCONT');child.kill('SIGCONT')}
  const guard=setTimeout(()=>child.kill('SIGKILL'),4000);
  await adapter.close();clearTimeout(guard);
  console.log('cleanup',state())
 }
})().catch(e=>{console.error(e);process.exitCode=1})

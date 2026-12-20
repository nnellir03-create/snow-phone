// Only an isolated runtime with fresh, empty tmpfs mounts.
import {mkdirSync,readFileSync,writeFileSync,existsSync,readdirSync} from 'node:fs';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import {request} from 'node:http';
import {openAuthority} from '../server/dist/business/authority.js';
import {ConfigRepository} from '../server/dist/b2/repository.js';
import assert from 'node:assert/strict';
const key=randomBytes(32).toString('hex'),origin='https://private.example';
for(const dir of ['/state','/journal','/run/sp-activity','/run/secrets','/run/sp-edge']){
 assert.ok(readFileSync('/proc/self/mountinfo','utf8').includes(' '+dir+' rw,'));
 assert.equal(readdirSync(dir).length,0);
}
const env={...process.env,SP_SCOPE:'prod',SP_FOREGROUND:'chat-v1',SP_BACKGROUND:'private-v1',SP_OWNER_BUDGET:'settings-v1',
 SP_PAGE_ACTIVITY:'unix',SP_PRIVATE_MODE:'unix',SP_PRIVATE_ORIGIN:origin,SP_QWEN_LINK:'tailnet-v1',
 HOME:'/state/home',SNOW_PHONE_BUSINESS_ROOT:'/state/business',SNOW_PHONE_MEMORY_ROOT:'/state/memory',SNOW_PHONE_OB_SERVER:'/ob/src/server.py',SNOW_PHONE_OB_PYTHON:'/venv/bin/python'};
const exec=(cmd,...args)=>execFileSync(cmd,args,{env,stdio:'inherit'});
writeFileSync('/run/secrets/sp-edge',key,{mode:0o400});
exec('python','deploy/start.py','init');
const a=await openAuthority(env.SNOW_PHONE_BUSINESS_ROOT);
a.repo.save('char','sample',0,{name:'Sample',permissions:{11:true,12:true,13:true}},randomUUID(),randomUUID());a.repo.close();
const models=new ConfigRepository('/state/home/.local/share/snow-phone/config/language-model.sqlite3');
const base='https://provider.example/v1/';
models.approve(base,0);
models.activate(models.save({base,protocol:'openai-compatible',model:'synthetic',label:'test',key:'synthetic-credential',parameters:{}},1),2);models.close();
exec('node','deploy/owner-checkpoint.mjs','init');
exec('node','deploy/owner-control.mjs','init');
const control=spawn('node',['deploy/owner-control.mjs'],{env,stdio:'inherit'});
const socketPath='/run/sp-edge/app.sock';
async function send(path,headers={},body,code=200,method){
 const res=await new Promise((ok,no)=>{
  const req=request({socketPath,path,method:method??(body===undefined?'GET':'POST'),headers:{host:'private.example','x-sp-edge':key,origin,
   ...body?{'content-type':'application/json'}:{},...headers}},res=>{
    let text='';res.on('data',b=>text+=b);res.on('end',()=>ok({text,headers:res.headers,status:res.statusCode}));
  });req.on('error',no);req.end(body?JSON.stringify(body):undefined);
 });
 assert.equal(res.status,code,path+' status '+res.status);return res;
}
try{
 for(let i=0;i<100&&!existsSync('/run/sp-activity/activity.sock');i++)await wait(50);
 for(let pass=0;pass<2;pass++){
  const child=spawn('python',['deploy/start.py','serve'],{env,stdio:'inherit'}),exit=once(child,'exit');
  try{
   let html;
   for(let i=0;i<180&&child.exitCode===null;i++){
    try{html=(await send('/')).text;break}catch(e){if(!['ENOENT','ECONNREFUSED'].includes(e.code))throw e}
    await wait(100);
   }
   assert.ok(html?.includes('SnowPhoneModelClient.ownerBudget=true;'));
   const id=JSON.parse(html.match(/SnowPhoneModelClient.watchPage\(("[^"]+")\)/)[1]);
   exec('node','deploy/health.mjs');
   const api='/api/v1/b2/',budget=api+'background-budget';
   await send(budget,{},undefined,401);
   const session=await send(api+'settings-session',{'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'},null);
   const headers={cookie:session.headers['set-cookie'][0].split(';')[0],'x-snow-csrf':JSON.parse(session.text).csrf};
   await send(budget,{cookie:headers.cookie},{disable:true},403);
   const call=async(path,body,method)=>JSON.parse((await send(api+'app-tools/'+path,headers,body,200,method)).text);
   const identity={roleRef:'sample',clientInstanceId:randomUUID()};
   if(!pass){
     await call('enabled',{enabled:true},'PUT');
     const reference=await call('bindings',identity);
     const {challengeId}=await call('permissions/challenges',{reference,permission:'calendar.read'});
     const grant=await call('permissions',{challengeId},'PUT');
     await call('permissions/current',{reference:grant.reference,tool:'create_calendar_event'});
   }else{
     const saved=await call('bindings/resume',identity);
     assert.deepEqual(Object.keys(saved.permissions),['calendar.read']);
     await call('permissions/revoke',{reference:saved.reference});
     assert.equal((await call('bindings/resume',identity)).reference,null);
     console.log('PRIVATE restart, new session and revoke verified');
   }
   const b=JSON.parse((await send(budget,headers)).text);
   assert.equal(b.enabled,!!pass);assert.equal(b.used,0);
   assert.equal(b.roles[0].id,'sample');
   const allow={roles:['sample'],scope:b.scope,version:b.version,config:b.config,money:20000,perRequest:10000,calls:2,expires:Date.now()+3600000,confirmed:true,resume:false};
   await send(budget,headers,{...allow,roles:['notauthorized']},422);
   const requestAccess=process.env.TEST_SWITCHES?{config:b.config,version:b.version,scope:b.scope,access:[{role:'sample',tasks:['memory']}],unlimited:true,confirmed:true,resume:false}:allow;
   if(pass&&process.env.TEST_SWITCHES){assert.equal(b.unlimited,true);assert.deepEqual(b.access,{sample:['memory']});assert.equal(b.roles[0].organize,true)}
   assert.equal(JSON.parse((await send(budget,headers,pass?{disable:true}:requestAccess)).text).enabled,!pass);
   await send(api+'page-activity',headers,{type:'beat',id,seq:1},204);
   await send(api+'page-activity',headers,{type:'close',id,seq:2},204);
   assert.equal(JSON.parse(readFileSync('/run/sp-activity/lease')).body.offline,!pass);
  }finally{child.kill('SIGTERM');const [code]=await exit;assert.equal(code,0)}
  exec('node','deploy/owner-checkpoint.mjs','verify');
 }
 console.log('Owner settings, CSRF, drain, independent verification, restart and revocation passed');
}finally{control.kill('SIGTERM')}

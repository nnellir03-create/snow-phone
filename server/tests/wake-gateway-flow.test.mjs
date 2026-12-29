import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {request} from 'node:http';
import {registerHooks} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {setImmediate as settle,setTimeout as wait} from 'node:timers/promises';
import {ConfigRepository} from '../dist/b2/repository.js';
import {mock} from './sdk-provider.mjs';

// Replace only the provider transport. The gateway opens and retires its own
// account hosts, registers the timer and supplies the device credential store.
let provider;
export const foreground=()=>({transport:(url,input)=>provider(url,input)});
async function loadGateway(){
  const gateway=new URL('../dist/core/account-gateway.js',import.meta.url).href;
  const hooks=registerHooks({resolve(specifier,context,next){
    if(context.parentURL===gateway&&specifier==='./foreground.js')return {shortCircuit:true,url:import.meta.url};
    return next(specifier,context);
  }});
  try{return (await import(gateway)).accountGateway;}finally{hooks.deregister();}
}

for(const fixed of [true,false])test('the account gateway timer delivers one private follow-up with its own credential after all sockets close, fixed='+fixed,{timeout:20000},async t=>{
  const now=Date.parse('2031-05-08T10:00:00Z'),zone='UTC',role='synthetic';
  t.mock.timers.enable({apis:['Date','setInterval'],now});
  const root=await mkdtemp(join(tmpdir(),'wake-gateway-'));
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const origin='https://phone.example',host='phone.example',base='https://provider.example/v1/',protocol='openai-compatible';
  const front='foreground-fixture-only',back='background-fixture-only',note='Ask about the rehearsal.',follow='How was rehearsal?';
  const calls=[],accountGateway=await loadGateway();
  let gateway,code,cookie='',headers={};
  t.after(async()=>{await gateway?.close();await rm(root,{recursive:true,force:true,maxRetries:4});});
  provider=async(url,input)=>{
    assert.equal(url.href,base+'chat/completions');
    assert.equal(input.beforeSend(),true);
    const body=JSON.parse(input.body),chat=body.stream===true;
    calls.push({chat,correctKey:input.headers.Authorization==='Bearer '+(chat?front:back),hasNote:input.body.toString().includes(note)});
    const output=chat?{id:'schedule-follow-up',name:'finish_private_reply',args:{reply:['See you soon.'],
      wakeControl:{action:'schedule',afterMinutes:1,note}}}:{text:JSON.stringify({decision:'send',text:follow,
      wakeControl:{action:'mode',mode:'silent',minutes:60,reason:'No other interruptions'}})};
    return new Response(mock(protocol,chat,chat,false,output),
      {headers:{'content-type':chat?'text/event-stream':'application/json'}});
  };
  async function open(){
    gateway=await accountGateway({root,deliver:async(_,__,value)=>{code=value;},
      proxy:{origin,path:socketPath,isHealth:()=>false,accept:r=>r.headers.host===host}});
    await gateway.listen({path:socketPath});
  }
  async function send(path,body,extra={},method=body?'POST':'GET'){
    const response=await new Promise((resolve,reject)=>{
      const req=request({path,socketPath,agent:false,method,headers:{origin,host,cookie,...headers,...extra,
        ...(body&&{'content-type':'application/json'})}},res=>{
        let data='';
        res.setEncoding('utf8');
        res.on('data',part=>data+=part);
        res.on('end',()=>resolve({status:res.statusCode,data,cookie:res.headers['set-cookie']?.[0].split(';')[0]}));
      });
      req.on('error',reject);
      req.end(JSON.stringify(body));
    });
    if(response.status!==200)assert.fail(path+' returned '+response.status+' '+JSON.parse(response.data).error);
    return response;
  }
  const api=async(...args)=>JSON.parse((await send(...args)).data);
  await open();
  const login={username:'wakefixture',password:randomUUID()},email='wake@example.org';
  await send('/api/accounts/code',{email,purpose:'register'});
  await send('/api/accounts/register',{email,...login,code});
  const account=(await send('/api/accounts/login',login)).cookie;
  cookie=account;
  const {id}=await api('/api/accounts/state',{});
  async function connect(){
    cookie=account;
    headers={'x-sp-account':id};
    const session=await send('/api/v1/b2/settings-session',{},{
      'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'});
    cookie+='; '+session.cookie;
    headers['x-snow-csrf']=JSON.parse(session.data).csrf;
  }
  await connect();
  const page='/api/v1/business/page',wake='/api/v1/b2/wake-v2';
  const {generation,sequence}=await api(page);
  const settings=(await api('/api/v1/business/remaining-apps')).apps.find(app=>app.id==='settings');
  const turnId=randomUUID(),message=randomUUID(),text='I am going to rehearsal.';
  const operation=(type,body)=>({type,body:{operationId:randomUUID(),...body}});
  await api(page,{generation,sequence,changes:[
    operation('profile',{kind:'char',id:role,expectedRevision:0,profile:{id:role,name:'Synthetic',permissions:{0:true}}}),
    operation('app',{command:{action:'edit',kind:'app',id:'settings',revision:settings?.revision??0,
      value:{...settings?.value,toggle0:fixed,interval:1440,behavior4:true}}}),
    operation('messages',{role,command:{action:'append',messages:[{id:message,
      profile:{id:message,role,turnId,text,author:'user',createdAt:now}}]}})
  ]},{'x-snow-phone-generation':generation},'PUT');
  // A page timer can fire while this account has no active language model.
  const beforePoll=await api(page);
  assert.deepEqual(await api('/api/v1/b2/account-organize',{openedAt:now,after:0}),{ok:true});
  assert.deepEqual(await api(page),beforePoll);
  assert.deepEqual(calls,[]);
  const models=new ConfigRepository(join(root,id,'models.sqlite3'),true);
  let device;
  try{
    models.approve(base,0);
    const model=models.save({base,key:front,label:'Synthetic',protocol,model:'fixture',parameters:{}},1);
    models.activate(model,2);
    device={'x-sp-device':Buffer.from(JSON.stringify([{id:model,base,protocol,key:front}])).toString('base64')};
  }finally{models.close();}
  const {revision,roleRevision}=await api(wake,{role});
  const configured=await api(wake,{role,revision,roleRevision,key:back,settings:{enabled:true,background:true,zone,quietStart:'',quietEnd:''},
    grants:{enabled:true,rhythm:true,plan:true}},device);
  assert.equal(configured.hasKey,true);
  assert.equal(JSON.stringify(configured).includes(back),false);
  const ref=await api('/api/v1/business/memory/bind',{role,channel:randomUUID(),order:1},{'x-snow-phone-generation':generation});
  const chat=await send('/api/v1/b2/private-chat',{memory:{...ref,message},turnId,attemptId:randomUUID(),stream:true,chatSource:{role,id:message},
    personal:{mcp:true},input:{current:{id:turnId,text},history:[]},context:{maxReplies:2}},device);
  assert.match(chat.data,/event: done/);
  assert.deepEqual((await api(wake,{role})).view.pending.map(p=>[p.at,p.note]),[[now+60000,note]]);
  await api('/api/v1/b2/timed-work',{openedAt:now,zone});
  const advance=async()=>{t.mock.timers.tick(30000);await settle();};
  // No browser, HTTP connection or explicit worker invocation is needed from here.
  await settle();
  const connections=()=>new Promise((resolve,reject)=>gateway.server.getConnections((err,n)=>err?reject(err):resolve(n)));
  assert.equal(await connections(),0);
  await advance();await advance();
  assert.deepEqual(calls,[{chat:true,correctKey:true,hasNote:false}]);
  await advance();
  for(let n=0;n<100&&calls.length<2;n++)await wait(10);
  assert.equal(await connections(),0);
  assert.deepEqual(calls,[{chat:true,correctKey:true,hasNote:false},{chat:false,correctKey:true,hasNote:true}]);
  const messages=async()=> (await api('/api/v1/business/messages?role='+role)).items.map(item=>item.profile);
  const delivered=async()=> (await messages()).filter(item=>item.kind==='proactive').map(item=>item.text);
  assert.deepEqual(await delivered(),[follow]);
  const report=await api(wake,{role});
  assert.deepEqual(report.view.pending,[]);
  assert.equal(report.usage.requests,1);
  assert.equal(report.view.mode,'silent');
  await gateway.close();
  await open();
  await advance();
  await connect();
  assert.deepEqual(await delivered(),[follow]);
  assert.equal((await api(wake,{role})).usage.requests,1);
  assert.equal(calls.length,2);
});

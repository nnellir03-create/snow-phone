import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {env} from './production.test.mjs';
import {hosts} from '../dist/business/wake-repository.js';
import {calendar} from '../dist/core/daily-input.js';
import {seed,model,append} from './managed-fixture.mjs';
import {createCore} from '../dist/core/app.js';
import {ManagedBudget} from '../dist/business/managed-budget.js';
import {productionHost,productionRequested,providerTransport} from '../dist/core/production-host.js';
import {evidence} from '../dist/core/isolated-host.js';
import {openAuthority} from '../dist/business/authority.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {createHash,randomUUID} from 'node:crypto';
import {writeFileSync,mkdirSync,existsSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:https';
import {getCACertificates,setDefaultCACertificates} from 'node:tls';
import {setTimeout as delay} from 'node:timers/promises';
const stamp=Date.UTC(2026,11,18,13,1);
export async function fixture(t,now=stamp,install=false,permissions={0:true,11:true,12:true,13:true},agent=false){
  const clock=()=>now;
  const a=await seed(true,clock);
  const {repo,models,root,live,authority}=a;
  const base='https://provider.example/v1/';
  models.approve(base,3);
  models.activate(models.save({...model(),base,model:'approved-1',label:'isolated'},4),5);
  if(permissions){
    const row=repo.get('char','a');
    repo.save('char','a',row.revision,{permissions},randomUUID(),randomUUID());
  }
  const snapshot=models.snapshot();
  const g=new ManagedBudget(repo,models,clock,undefined,undefined,()=>false);
  // New synthetic ledger, never reset a deployed ledger.
  repo.transaction(()=>g.db.exec('DELETE FROM managed_policy'));
  // Keep the schedule-only fixture out of both quiet hours and the diary window.
  let offset=new Date(now).getUTCHours()-13;
  const zone=offset===0?'UTC':'Etc/GMT'+(offset>0?'+':'')+offset;
  const p={...a.p,zone,money:install?17:a.p.money,base,model:snapshot.model,config:snapshot.revision,tariff:{...a.p.tariff,kind:'request'}};
  for(const x of [{money:null},{tariff:{...p.tariff,confirmed:false}},{tariff:{...p.tariff,perRequest:0}}])
    assert.throws(()=>g.preview({...p,...x}));
  if(agent){
    p.tasks=['idle'];p.roles={a:['idle']};p.agent={a:{read:'calendar.read',send:true}};
    hosts.set(repo.enableWake(),{now:()=>now-120000,desktop:()=>'a'});
    repo.life.fromPage(randomUUID(),[{domain:'calendar',id:'tea',role:'a',action:'save',expectedRevision:0,
      payload:{title:'Offline tea',date:calendar(zone)(now).schedule,time:'14:00',note:'PRIVATE_NOTE'}}]);
  }
  if(!install)g.update(0,p);
  append(repo,'a',now-1000);
  const policy=install?g.preview(p):g.read().p;
  const control=join(root,'approval'),state=join(root,'proof'),socket=join(root,'p.sock');
  for(const d of [control,state])mkdirSync(d,{mode:0o700});
  const journal=join(root,'fixture-journal');mkdirSync(journal,{mode:0o700});
  const paths={control,state,socket,journal};
  const approval=join(control,'approval.json'),seal=join(state,'clean.json');
  const grant={id:randomUUID(),policy,desktop:'a',configId:snapshot.id,offline:['a'],revision:1,pages:0,observed:now,until:now+6000};
  writeFileSync(approval,JSON.stringify(grant),{mode:0o400});
  writeFileSync(seal,JSON.stringify({id:grant.id,drained:true,install,floor:0,evidence:evidence(g)}),{mode:0o600});
  checkpoint(journal,approval);
  const key=join(root,'k'),cert=join(root,'cert');
  execFileSync('openssl',['req','-x509','-nodes','-newkey','rsa:2048','-days','1','-subj','/CN=provider.example',
    '-addext','subjectAltName=DNS:provider.example','-keyout',key,'-out',cert],{stdio:'ignore'});
  const old=getCACertificates('default');
  setDefaultCACertificates([readFileSync(cert,'utf8')]);
  const requests=[];
  const server=createServer({key:readFileSync(key),cert:readFileSync(cert)},async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    requests.push({path:req.url,headers:req.headers,body:JSON.parse(body)});
    res.setHeader('content-type','application/json');
    const content=body.includes('trigger')?'{"decision":"send","text":"Hello"}':body.includes("Read the saved messages")?"[]":['00','05','08','11','14','17','20','23'].map(h=>h+':00 walk '+h).join('\n');
    res.end(JSON.stringify({choices:[{message:{content}}],usage:{prompt_tokens:8,completion_tokens:3,total_tokens:11}}));
  });
  await new Promise(resolve=>server.listen(socket,resolve));
  t.after(()=>{server.close();setDefaultCACertificates(old);if(g.db.isOpen){repo.close();models.close()}});
  const open=()=>productionHost(authority,models,live,paths,clock);
  const url=new URL('chat/completions',base);
  const request={method:'POST',headers:{Authorization:'Bearer '+snapshot.key,Cookie:'never','X-Forwarded-For':'never'},
    body:Buffer.from(JSON.stringify({model:snapshot.model})),signal:AbortSignal.timeout(5000)};
  return {...a,server,clock,paths,grant,cert,approval,seal,open,requests,snapshot,url,request,advance:ms=>now+=ms};
}
test('TLS over Unix only, exact target, no forwarded credentials, no repeat, no dispatch after revoke',async t=>{
  const a=await fixture(t),h=a.open(),{managed:g,transport}=h.options;
  assert.throws(a.open);
  assert.equal(g.grant('b','memory'),undefined);
  for(const target of ['https://wrong.example/','http://provider.example/','https://provider.example/v1/chat/completions?q=1'])
    await assert.rejects(transport(new URL(target),a.request));
  assert.equal(a.requests.length,0);
  const ticket=g.ticket('a','memory','one',a.snapshot,512);
  a.repo.transaction(()=>ticket.reserve(200));
  const send=ticket.wrap(transport);
  assert.equal((await send(a.url,a.request)).status,200);
  await assert.rejects(send(a.url,a.request));
  assert.equal(a.requests.length,1);
  assert.equal(a.requests[0].headers.cookie,undefined);
  assert.equal(a.requests[0].headers['x-forwarded-for'],undefined);
  const row=g.db.prepare('SELECT * FROM managed_calls').get();
  assert.equal(row.state,'settled');assert.equal(row.charged,17);
  unlinkSync(a.approval);
  assert.equal(ticket.current(),false);
  await assert.rejects(transport(a.url,a.request));
  assert.equal(a.requests.length,1);
  h.stop();h.close();
});
test('unknown usage holds full fee and blocks the next task; crash marker fences recovery',async t=>{
  const a=await fixture(t),h=a.open(),g=h.options.managed;
  const ticket=g.ticket('a','memory','lost',a.snapshot,512);
  a.repo.transaction(()=>ticket.reserve(100));
  await ticket.wrap(async()=>Response.json({}))(a.url,a.request);
  assert.equal(ticket.current(),false);
  assert.equal(g.db.prepare('SELECT charged FROM managed_calls').get().charged,17);
  assert.throws(()=>a.repo.transaction(()=>g.ticket('a','memory','next',a.snapshot,512).reserve(100)));
  a.advance(90001);
  assert.equal(g.grant('a','memory'),undefined);
  assert.throws(a.open);
});
test('no browser: registered daily scheduler reaches TLS mock, drains and reopens with intact ledger',async t=>{
  const a=await fixture(t),h=a.open();
  const app=createCore({...h.options,authority:a.authority,repository:a.models,bootstrap:randomUUID(),port:18500,managedClose:h.close});
  app.addHook('preClose',async()=>h.stop());
  try{
    await app.ready();
    for(let i=0;i<100&&!a.requests.length;i++)await delay(25);
    await delay(100);
    assert.ok(a.requests.length>0);
    assert.equal(h.options.managed.db.prepare("SELECT count(*) n FROM managed_calls WHERE state='settled'").get().n,a.requests.length);
  }finally{await app.close()}
  assert.ok(!existsSync(join(a.paths.state,'running')));
  const other=await openAuthority(a.live),models=new ConfigRepository(a.file);
  try{
    publish(a,{revision:2});
    const restarted=productionHost(other,models,a.live,a.paths,a.clock);
    const g=restarted.options.managed;
    const row=g.db.prepare('SELECT * FROM managed_calls').get();
    assert.throws(()=>other.repo.transaction(()=>g.ticket('a',row.task,row.token,models.snapshot(),512).reserve(200)));
    restarted.stop();restarted.close();
  }finally{other.repo.close();models.close()}
});
test('stale observations stop dispatch, explicit renewal and subsequent withdrawal',async t=>{
  const a=await fixture(t),h=a.open(),g=h.options.managed;
  const renew=(offline,revision=2,pages=0)=>{
    a.advance(1);
    unlinkSync(a.approval);
    writeFileSync(a.approval,JSON.stringify({...a.grant,offline,revision,pages,observed:a.clock(),until:a.clock()+6000}),{mode:0o400});
    checkpoint(a.paths.journal,a.approval);
  };
  assert.ok(g.grant('a','memory'));
  a.advance(6000);
  assert.equal(g.grant('a','memory'),undefined);
  renew(['a'],1);assert.equal(g.grant('a','memory'),undefined);
  renew(['a'],2,1);assert.equal(g.grant('a','memory'),undefined);
  renew(['a'],2);assert.equal(g.grant('a','memory'),undefined);
  renew(['a'],3);assert.ok(g.grant('a','memory'));
  renew([],3);assert.equal(g.grant('a','memory'),undefined);
  renew(['a'],3);assert.equal(g.grant('a','memory'),undefined);
  h.stop();h.close();
});
test('mismatched external checkpoint stops before any request',async t=>{
  const a=await fixture(t);
  append(a.repo,'a',a.clock());
  assert.throws(a.open,/reconciliation/);
  assert.equal(a.requests.length,0);
});

test('idle wake and automatic F1 extraction share one capped ledger, revoked role stays silent',async t=>{
  const a=await fixture(t),h=a.open(),g=h.options.managed;
  let wake;
  h.options.wake.attach=w=>wake=w;
  const app=createCore({...h.options,authority:a.authority,repository:a.models,bootstrap:randomUUID(),port:18501,managedClose:h.close});
  app.addHook('preClose',async()=>h.stop());
  try{
    await app.ready();
    for(let i=0;i<100&&!a.requests.length;i++)await delay(25);
    await delay(100);
    append(a.repo,'a',a.clock());append(a.repo,'b',a.clock());
    a.advance(61000);
    unlinkSync(a.approval);
    writeFileSync(a.approval,JSON.stringify({...a.grant,revision:2,observed:a.clock(),until:a.clock()+6000}),{mode:0o400});
    checkpoint(a.paths.journal,a.approval);
    await wake.tick();await wake.tick();
    assert.equal(g.db.prepare("SELECT count(*) n FROM wake_runs WHERE state='saved' AND role='a'").get().n,1);
    const {MemoryExtractor}=await import('../dist/memory/jobs.js');
    const m=new MemoryExtractor(a.models,h.options.transport,g);
    assert.equal(m.allowed('b'),false);
    const data=[{author:'user',text:'Synthetic fact'}];
    const scoped={role:'a',job:randomUUID(),check(){}};
    assert.deepEqual(await m.extract(data,scoped),[]);
    await assert.rejects(m.extract(data,scoped));
    assert.equal(g.db.prepare("SELECT count(*) n FROM managed_calls WHERE role='b'").get().n,0);
    assert.equal(g.db.prepare("SELECT count(*) n FROM managed_calls WHERE state='settled' AND task='memory'").get().n,1);
    assert.equal(a.requests.length,3);
  }finally{await app.close()}
});

test('sealed first activation and daily monetary ceiling survive restart',async t=>{
  const a=await fixture(t,stamp,true);
  const h=a.open(),g=h.options.managed;
  const ticket=g.ticket('a','schedule','only',a.snapshot,512);
  a.repo.transaction(()=>ticket.reserve(100));
  await ticket.wrap(h.options.transport)(a.url,a.request);
  assert.equal(ticket.current(),true);
  h.stop();h.close();
  publish(a,{revision:2});
  const second=a.open(),reopened=second.options.managed;
  assert.throws(()=>a.repo.transaction(()=>reopened.ticket('a','diary','second',a.snapshot,512).reserve(100)),/Budget exhausted/);
  assert.equal(a.requests.length,1);
  second.stop();second.close();
});

test('in-flight activity revocation aborts transport, retains reservation and rejects commit',async t=>{
  const a=await fixture(t),h=a.open(),g=h.options.managed;
  const ticket=g.ticket('a','memory','in-flight',a.snapshot,512);
  a.repo.transaction(()=>ticket.reserve(100));
  await assert.rejects(ticket.wrap(async(_url,req)=>{
    unlinkSync(a.approval);
    await delay(1500,undefined,{signal:req.signal});
    return Response.json({});
  })(a.url,a.request),{name:'AbortError'});
  assert.equal(ticket.current(),false);
  assert.equal(g.db.prepare("SELECT charged FROM managed_calls WHERE state='unknown'").get().charged,17);
  h.stop();h.close();
});
test('missing or malformed external floor cannot be treated as fresh consent',async t=>{
  const a=await fixture(t);
  const record=JSON.parse(readFileSync(a.seal));
  for(const floor of [undefined,null,-1,1.5,'0']){
    writeFileSync(a.seal,JSON.stringify({...record,floor}));
    assert.throws(a.open,/Missing independent approval/);
    assert.equal(existsSync(join(a.paths.state,'running')),false);
  }
  assert.equal(a.requests.length,0);
});
test('activity during TLS handshake prevents the first HTTP byte',async t=>{
  const a=await fixture(t),h=a.open(),g=h.options.managed;
  let connected=false,bytes=0;
  a.server.once('connection',()=>{connected=true;publish(a,{pages:1})});
  a.server.once('secureConnection',socket=>socket.on('data',chunk=>{bytes+=chunk.length}));
  const ticket=g.ticket('a','memory','handshake',a.snapshot,512);
  a.repo.transaction(()=>ticket.reserve(200));
  await assert.rejects(ticket.wrap(h.options.transport)(a.url,a.request));
  await delay(50);
  assert.equal(connected,true);
  assert.equal(bytes,0);
  assert.equal(a.requests.length,0);
  assert.equal(ticket.current(),false);
  assert.equal(g.db.prepare("SELECT charged FROM managed_calls WHERE state='unknown'").get().charged,17);
  h.stop();h.close();
});
function checkpoint(journal,file){
  const value=JSON.parse(readFileSync(file));
  const {observed,until,revision}=value;
  const raw=JSON.stringify({...value,serial:observed});
  unlinkSync(file);
  writeFileSync(file,raw,{mode:0o400});
  const sealPath=journal==='/run/sp-journal'?'/run/sp-seal/clean.json':join(journal,'../proof/clean.json');
  const seal=createHash('sha256').update(readFileSync(sealPath)).digest('hex');
  writeFileSync(join(journal,'tip.json'),JSON.stringify({seal,grant:createHash('sha256').update(raw).digest('hex'),
    observed,until,revision,serial:observed}),{mode:0o600});
}
function publish(a,changes){
  a.advance(1);
  unlinkSync(a.approval);
  writeFileSync(a.approval,JSON.stringify({...a.grant,observed:a.clock(),until:a.clock()+6000,...changes}),{mode:0o400});
    checkpoint(a.paths.journal,a.approval);
}
test('clean restart never reopens withdrawn consent, expired observation fails closed',async t=>{
  const a=await fixture(t),h=a.open(),g=h.options.managed;
  publish(a,{revision:2});assert.ok(g.grant('a','memory'));
  publish(a,{revision:2,pages:1});assert.equal(g.grant('a','memory'),undefined);
  publish(a,{revision:2});assert.equal(g.grant('a','memory'),undefined);
  h.stop();h.close();
  assert.throws(a.open,/Unconfirmed budget seal/);
  checkpoint(a.paths.journal,a.approval);
  const next=a.open(),gate=next.options.managed;
  assert.equal(gate.grant('a','memory'),undefined);
  publish(a,{revision:3});assert.ok(gate.grant('a','memory'));
  next.stop();next.close();
  a.advance(6001);
  assert.throws(a.open);
});
for(const change of ['online','expired','withdrawn','revision']){
  test('last send boundary denies '+change,async t=>{
    const a=await fixture(t),h=a.open(),g=h.options.managed;
    const ticket=g.ticket('a','memory','boundary',a.snapshot,512);
    a.repo.transaction(()=>ticket.reserve(200));
    let entered=0;
    const send=ticket.wrap((url,req)=>{
      entered++;
      if(change==='expired')a.advance(6001);
      else publish(a,change==='online'?{pages:1}:change==='withdrawn'?{offline:[]}:{revision:2});
      return h.options.transport(url,req);
    });
    const result=await Promise.allSettled([send(a.url,a.request)]);
    assert.equal(entered,1);
    assert.equal(a.requests.length,0);
    assert.equal(result[0].status,'rejected');
    assert.equal(ticket.current(),false);
    await assert.rejects(send(a.url,a.request));
    assert.equal(entered,1);
    assert.equal(g.db.prepare("SELECT charged FROM managed_calls WHERE state='unknown' AND token='boundary'").get().charged,17);
    assert.throws(()=>a.repo.transaction(()=>g.ticket('a','memory','again',a.snapshot,512).reserve(200)));
    h.stop();h.close();
  });
}
import {spawn} from 'node:child_process';
import {copyFileSync} from 'node:fs';
import {request as http} from 'node:http';
import {once} from 'node:events';

test('production process on private socket, automatic polling, SIGTERM and second boot',async t=>{
  assert.equal(process.platform,'linux');
  assert.ok(readFileSync('/proc/self/mountinfo','utf8').includes(' /run rw,'));
  const agent=process.env.F307_PROCESS==='1';
  const a=await fixture(t,Date.now(),false,undefined,agent);
  a.repo.close();a.models.close();
  const home=join(a.root,'.local/share/snow-phone/config');
  mkdirSync(home,{recursive:true});
  copyFileSync(a.file,join(home,'language-model.sqlite3'));
  for(const dir of ['sp-edge','secrets','sp-out','sp-consent','sp-seal','sp-journal'])mkdirSync('/run/'+dir,{mode:0o700});
  const edge='c'.repeat(64);
  writeFileSync('/run/secrets/sp-edge',edge,{mode:0o400});
  writeFileSync('/run/sp-seal/clean.json',readFileSync(a.seal),{mode:0o600});

  const relay=(await import('node:net')).createServer(conn=>{
    const upstream=net.connect(a.paths.socket);
    conn.pipe(upstream).pipe(conn);
    conn.on('error',()=>upstream.destroy());upstream.on('error',()=>conn.destroy());
  });
  const net=await import('node:net');
  await new Promise(r=>relay.listen('/run/sp-out/provider.sock',r));
  t.after(()=>relay.close());
  mkdirSync('/run/sp-activity',{mode:0o700});
  const sensor=(await import('node:http')).createServer((req,res)=>{req.resume();res.writeHead(204).end()});
  await new Promise(resolve=>sensor.listen('/run/sp-activity/activity.sock',resolve));
  (await import('node:fs')).chmodSync('/run/sp-activity/activity.sock',0o600);
  t.after(()=>sensor.close());
  const socketPath='/run/sp-edge/app.sock';
  const {listen}=await import('../../deploy/foreground.mjs');
  const {EndpointPolicy}=await import('../dist/upstream.js');
  const dir='/run/sp-foreground';
  mkdirSync(dir,{mode:0o700});
  let front=0;
  const catalog=createServer({key:readFileSync(join(a.root,'k')),cert:readFileSync(a.cert)},(req,res)=>{
    assert.equal(req.url,'/v1/models');assert.equal(req.headers.authorization,'Bearer synthetic-foreground');
    front++;res.end(JSON.stringify({data:[{id:'sample'}]}));
  });
  const route=join(a.root,'foreground.sock');
  await new Promise(resolve=>catalog.listen(route,resolve));
  const broker=listen(dir,new EndpointPolicy(async()=>[{address:'8.8.8.8'}]),()=>net.connect(route));
  await once(broker,'listening');t.after(()=>{broker.close();catalog.close()});
  const post=(path,headers,body)=>new Promise((resolve,reject)=>{
    const req=http({socketPath,path:'/api/v1/b2/'+path,method:'POST',headers:{
      host:'private.example','x-sp-edge':edge,origin:'https://private.example',...headers
    }},res=>{
      let raw='';res.on('data',x=>raw+=x);res.on('end',()=>res.statusCode===200?
        resolve({value:JSON.parse(raw),headers:res.headers}):reject(Error(path+' '+res.statusCode)));
    });
    req.on('error',reject);req.end(body&&JSON.stringify(body));
  });
  async function checkForeground(){
    const opened=await post('settings-session',{'sec-fetch-site':'same-origin','sec-fetch-mode':'same-origin','sec-fetch-dest':'empty','x-snow-phone-settings':'1'});
    const reply=await post('voice/catalog',{'content-type':'application/json',cookie:opened.headers['set-cookie'][0].split(';')[0],
      'x-snow-csrf':opened.value.csrf},{protocol:'openai-compatible-stt',base:'https://provider.example/v1/',
        key:'synthetic-foreground',capability:'stt',revision:0,mode:'models'});
    assert.equal(reply.value.items[0].id,'sample');
    assert.equal(front,1);
  }
  const get=proof=>new Promise((resolve,reject)=>{
    const req=http({socketPath,path:'/',headers:{host:'private.example','x-sp-edge':proof}},res=>{
      res.resume();resolve(res.statusCode);
    });
    req.on('error',reject);req.end();
  });
  // Online, replay with same revision, new authorization, deduplicated restart.
  const split=process.env.SNOW_PHONE_TEST_DUAL==='yes';
  for(let cycle=0;cycle<6;cycle++){
    const online=cycle===0||cycle===4;
    if(cycle)unlinkSync('/run/sp-consent/approval.json');
    const observed=Date.now();
    writeFileSync('/run/sp-consent/approval.json',JSON.stringify({...a.grant,...(split||cycle>=4?{foreground:false,offline:online?[]:["a"]}:{}),pages:online?1:0,revision:Math.max(1,cycle),observed,until:observed+6000}),{mode:0o400});
    checkpoint('/run/sp-journal','/run/sp-consent/approval.json');
    const child=spawn(process.execPath,['server/dist/core/index.js'],{stdio:'inherit',env:{
      ...env,...(split||cycle>=4?{SP_FOREGROUND:"chat-v1",SP_PAGE_ACTIVITY:"unix",SP_QWEN_LINK:"tailnet-v1"}:{}),HOME:a.root,PATH:process.env.PATH,NODE_EXTRA_CA_CERTS:a.cert,
      SNOW_PHONE_BUSINESS_ROOT:a.live,SNOW_PHONE_MEMORY_ROOT:join(a.root,'vault'),
      SNOW_PHONE_OB_SERVER:process.env.SNOW_PHONE_OB_SERVER,SNOW_PHONE_OB_PYTHON:process.env.SNOW_PHONE_OB_PYTHON}});
    const exited=once(child,'exit');
    try{
      for(let i=0;i<150&&child.exitCode===null;i++){
        if(existsSync(socketPath)&&await get(edge).catch(()=>0)===200&&(cycle<2||a.requests.length))break;
        await delay(50);
      }
      assert.equal(child.exitCode,null);
      assert.equal(await get(edge),200);
      if(cycle===4)await checkForeground();
      assert.ok([401,403].includes(await get('0'.repeat(64))));
      await delay(300);
      assert.equal(a.requests.length,cycle<2?0:1);
    }finally{
      child.kill('SIGTERM');
      const timer=setTimeout(()=>child.kill('SIGKILL'),12000);
      const [code]=await exited;clearTimeout(timer);
      assert.equal(code,0);
    }
    assert.equal(existsSync('/run/sp-seal/running'),false);
    assert.equal(JSON.parse(readFileSync('/run/sp-seal/clean.json')).floor,Math.max(1,cycle));
    assert.equal(a.requests.length,cycle<2?0:1);
  }
  if(agent){
    const input=a.requests[0].body;
    assert.equal(input.tools,undefined);
    const data=JSON.parse(input.messages.at(-1).content);
    assert.equal(data.authorizedContext.value.data.events[0].title,'Offline tea');
    assert.doesNotMatch(JSON.stringify(data),/PRIVATE_NOTE/);
    const {repo}=await openAuthority(a.live);
    try{
      const runs=repo.db.prepare('SELECT state,role FROM wake_runs').all();
      assert.deepEqual(runs.map(r=>[r.role,r.state]),[['a','saved']]);
      const charges=repo.db.prepare('SELECT role,task,state,charged FROM managed_calls').all();
      assert.deepEqual(charges.map(c=>[c.role,c.task,c.state,c.charged]),[['a','idle','settled',17]]);
      const messages=repo.db.prepare("SELECT role_id,payload FROM messages WHERE author='char'").all();
      assert.equal(messages.length,1);assert.equal(messages[0].role_id,'a');
      assert.equal(JSON.parse(messages[0].payload).text,'Hello');
    }finally{repo.close();}
  }
});
test('offline operator scope never replaces individual role consent',async t=>{
  const a=await fixture(t,stamp,false,null);
  publish(a,{foreground:false,revision:2});
  const h=a.open(),gate=h.options.managed;
  try{
    const edit=permissions=>{
      const row=a.repo.get('char','a');
      a.repo.save('char','a',row.revision,{permissions},randomUUID(),randomUUID());
    };
    for(const task of ['habit','event','idle','schedule','diary','memory'])assert.equal(gate.grant('a',task),undefined);
    edit({0:true,11:true,12:false,13:true});
    for(const task of ['habit','event','idle','schedule','memory'])assert.ok(gate.grant('a',task));
    assert.equal(gate.grant('a','diary'),undefined);
    assert.equal(gate.grant('b','schedule'),undefined);
    const token=gate.ticket('a','memory','permission-revoked',a.snapshot,128);
    edit({0:false,11:false,12:true,13:false});
    assert.ok(gate.grant('a','diary'));
    assert.equal(gate.grant('a','idle'),undefined);
    assert.equal(gate.grant('a','schedule'),undefined);
    assert.equal(token.current(),false);
    edit({13:true});
    assert.equal(token.current(),false);
    assert.throws(()=>a.repo.transaction(()=>token.reserve(64)));
    assert.equal(a.requests.length,0);
  }finally{h.stop();h.close()}
});

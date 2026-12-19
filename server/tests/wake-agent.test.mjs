import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {seed,append,mock} from './managed-fixture.mjs';
import {isolatedHost} from '../dist/core/isolated-host.js';
import {createCore} from '../dist/core/app.js';
import {MemoryWriter} from '../dist/memory/jobs.js';

const cases=['send','skip','revoke','role','disabled','no-write','budget','abnormal','race','unknown','cancel','quiet','missing','off','inflight','restore','queued','regrant','no-memory'];
if(process.env.F307_OB==='1')cases.push('ob');
for(const mode of cases)test('F307 '+mode,async t=>{
  let now=Date.UTC(2026,11,18,13,1),worker;
  const a=await seed(true,()=>now),db=a.repo.db;
  const config={root:join(a.root,'vault'),server:process.env.SNOW_PHONE_OB_SERVER,python:process.env.SNOW_PHONE_OB_PYTHON};
  const permissions=enabled=>a.repo.save('char','a',a.repo.get('char','a').revision,
    {permissions:{0:enabled,13:mode!=='no-memory'}},randomUUID(),randomUUID());
  if(mode!=='missing')permissions(mode!=='off');
  const policy={...a.p,tasks:['idle'],roles:{a:['idle'],b:['idle']},calls:mode==='budget'?0:3};
  const agent={a:{read:['ob','no-memory'].includes(mode)?'memory.read':'calendar.read',send:mode!=='no-write'}};
  if(mode!=='disabled')policy.agent=agent;
  a.gate.update(1,policy);
  assert.throws(()=>a.gate.preview({...policy,agent:{a:{read:'wallet.gift',send:true}}}));
  const save=(role,title,revision=0)=>a.repo.life.fromPage(randomUUID(),[{role,id:'day-'+role,domain:'calendar',
    action:'save',expectedRevision:revision,payload:{date:'2026-12-18',time:'14:00',title,note:'SECRET_NOTE'}}]);
  save('a','Tea');save('b','PRIVATE_OTHER');
  if(mode==='ob'){
    const writer=new MemoryWriter(a.repo,config,{async extract(rows){return rows.map(m=>({title:'Meeting',domain:'event',content:m.text,importance:6,sources:[m.id]}));}});
    for(const role of ['a','b']){
      a.repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id:randomUUID(),profile:{role,author:'user',
        text:'xyzzylarch '+(role==='a'?'Cedar':'PRIVATE_OTHER'),createdAt:now-1000,turnId:randomUUID()}}]});
    }
    writer.initialize();
    for(const role of ['a','b']){
      const value={...writer.permissions(role).value,organize:true,write:true,review:false};
      a.repo.transaction(()=>db.prepare('UPDATE memory_settings SET value=? WHERE role_id=?').run(JSON.stringify(value),role));
      await writer.execute(role,writer.enqueue(role));
    }
    await writer.shutdown();
  }
  await a.save();
  const inputs=[];
  const endpoint=await mock(async(kind,key,res)=>{
    if(mode==='revoke'){a.gate.update(2,{...policy,agent:{}});a.gate.update(3,policy);}
    if(mode==='inflight'||mode==='restore')permissions(false);
    if(mode==='restore')permissions(true);
    if(mode==='race')save('a','New',1);
    if(mode==='cancel')worker.setEnabled(false);
    const content=mode==='abnormal'?'{"decision":"transfer"}':mode==='skip'?'{"decision":"skip"}':'{"decision":"send","text":"Tea?"}';
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({choices:[{message:{content}}],usage:mode==='unknown'?undefined:{prompt_tokens:8,completion_tokens:3,total_tokens:11}}));
  });
  const h=isolatedHost(a.authority,a.models,a.live,a.proof,[endpoint.port,endpoint.port],()=>now);
  h.options.wake.attach=w=>{worker=w;};
  const bootstrap=randomUUID();
  const app=createCore({...h.options,transport:(url,req)=>{
    inputs.push(JSON.parse(Buffer.from(req.body).toString()));return h.options.transport(url,req);
  },managedClose:h.close,authority:a.authority,repository:a.models,port:18456,bootstrap,memoryConfig:mode==='ob'?config:undefined});
  t.after(async()=>{endpoint.server.closeAllConnections();endpoint.server.close();await app.close();});
  await app.ready();await worker.tick();
  if(mode==='quiet')now+=10*3600000;
  if(mode==='ob'){
    if(process.env.F307_WARM==='1'){
      const headers={host:'127.0.0.1:18456',origin:'http://127.0.0.1:18456','x-snow-phone-generation':a.authority.generation};
      const auth=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{...headers,authorization:'Bearer '+bootstrap}});
      assert.equal(auth.statusCode,200);
      const session={...headers,cookie:auth.headers['set-cookie'].split(';')[0],'x-snow-csrf':auth.json().csrf};
      const post=async(path,payload)=>{
        const response=await app.inject({method:'POST',url:'/api/v1/business/memory/'+path,headers:session,payload});
        assert.equal(response.statusCode,200);return response.json();
      };
      const ref=await post('bind',{role:'a',channel:randomUUID(),order:1});
      const view=await post('action',{ref,operation:{action:'view'}});
      assert.ok(view.items.some(item=>item.text.includes('Cedar')));
    }
    for(let i=0;i<9;i++)append(a.repo,'a',now);
    a.repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id:randomUUID(),profile:{
      role:'a',author:'user',text:'xyzzylarch',createdAt:now,turnId:randomUUID()}}]});
  }else append(a.repo,mode==='role'?'b':'a',now);
  if(mode==='regrant'){a.gate.update(2,{...policy,agent:{}});a.gate.update(3,policy);}
  if(mode==='queued'){permissions(false);permissions(true);}
  now+=60000;
  await Promise.all([worker.tick(),worker.tick()]);await worker.tick();
  const n=['budget','role','quiet','no-write','missing','off','queued','regrant','no-memory'].includes(mode)?0:1;
  const rows=db.prepare('SELECT state FROM wake_runs').all();
  assert.equal(inputs.length,n,JSON.stringify(rows));
  assert.equal(endpoint.counts.wake??0,n);
  const ledger=db.prepare('SELECT * FROM managed_calls').all();
  assert.equal(ledger.length,n);
  const saved=['send','disabled','ob'].includes(mode);
  const writes=db.prepare("SELECT * FROM messages WHERE author='char'").all();
  assert.equal(writes.length,Number(saved),JSON.stringify(rows));
  if(!n)return;
  if(mode==='inflight'||mode==='restore')assert.equal(rows[0].state,'discarded');
  assert.equal(ledger[0].role,'a');assert.ok(ledger[0].charged>0);
  if(mode==='skip')assert.equal(rows[0].state,'skip');
  if(saved){assert.equal(writes[0].role_id,'a');assert.equal(JSON.parse(writes[0].payload).text,'Tea?');}
  const data=JSON.parse(inputs[0].messages.at(-1).content);
  assert.doesNotMatch(JSON.stringify(data),/PRIVATE_OTHER|SECRET_NOTE/);
  assert.equal(inputs[0].tools,undefined);
  if(mode==='disabled')assert.equal(data.authorizedContext,undefined);
  else if(mode==='ob')assert.equal(JSON.stringify(data.authorizedContext).split('Cedar').length,2);
  else assert.equal(data.authorizedContext.value.data.events[0].title,'Tea');
});

import {MemoryService} from '../dist/memory/service.js';
test('F307 a revoked queued OB lookup cannot start a search',async()=>{
  let searches=0,active=true,calls=0;
  const writer={permissions:()=>({read:active,value:{count:1,budget:100}}),source:()=>({text:'test',author:'user',revision:1}),
    manager:{async run(role,id,action){if(++calls===2)active=false;return action({health:async()=>{},search:async()=>{searches++;return [];}});}}};
  const service=new MemoryService(writer);
  await assert.rejects(service.wakeRecall('a','id','context',new AbortController().signal,()=>active));
  assert.equal(searches,0);
});

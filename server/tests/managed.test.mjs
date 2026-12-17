import test from 'node:test';
import assert from 'node:assert/strict';
import {rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {seed,model,tariff,append,mock} from './managed-fixture.mjs';
import {createCore} from '../dist/core/app.js';
import {isolatedHost,simulation,room} from '../dist/core/isolated-host.js';
import {target} from '../dist/b1/client.js';

async function setup(t,enabled=true){
  const clock={ms:Date.parse('2026-06-01T20:01:00Z')};
  const f=await seed(enabled,()=>clock.ms);
  const hits=[],servers=await Promise.all([0,1].map(i=>mock(async(kind,key,res)=>{
    hits.push([i,key]);await clock.action?.(res);
  })));
  t.after(async()=>{
    for(const s of servers){s.server.closeAllConnections();s.server.close()}
    if(!clock.closed){f.repo.close();f.models.close()}
    await rm(f.root,{recursive:true,force:true});
  });
  const ports=servers.map(s=>s.port);
  const rows=()=>f.repo.db.prepare('SELECT * FROM managed_calls ORDER BY rowid').all();
  const update=delta=>{const {version,p}=f.gate.read();return f.gate.update(version,{...p,...delta})};
  const claim=(role='a',task='schedule',token=randomUUID())=>{
    const snap=f.models.snapshot();
    const ticket=f.gate.ticket(role,task,token,snap,512);
    return {ticket,send:async()=>{
      f.repo.transaction(()=>ticket.reserve(1000));
      return ticket.wrap(simulation(ports))(target(snap.base,snap.protocol,snap.model,false),{
        method:'POST',signal:AbortSignal.timeout(3000),body:Buffer.from('{}'),headers:{Authorization:'Bearer '+snap.key}});
    }};
  };
  return {...f,clock,hits,ports,servers,rows,update,claim};
}
test('managed joint host: real Fastify, four roles and clean stop',async t=>{
  const a=await setup(t);
  const host=isolatedHost(a.authority,a.models,a.live,a.proof,a.ports,()=>a.clock.ms);
  const app=createCore({...host.options,managedClose:host.close,authority:a.authority,repository:a.models,port:18456,bootstrap:randomUUID()});
  await app.ready();
  append(a.repo,'a',a.clock.ms);
  a.clock.ms+=60000;
  const daily=host.options.daily;
  assert.equal(daily.permission('a','diary'),'1');
  await app.close();a.clock.closed=true;
  assert.ok(JSON.parse(await readFile(a.proof,'utf8')).evidence.head.sequence>0);
  assert.equal(room(a.live,a.authority.generation,1),false);
});
test('managed concurrent admission across tasks and daily rollover',async t=>{
  const a=await setup(t);
  a.update({calls:1});
  const r=await Promise.allSettled(['event','memory','schedule'].map(k=>a.claim('a',k).send()));
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(a.hits.length,1);assert.equal(a.rows()[0].charged,2);
  a.clock.ms+=86400000;await a.claim().send();assert.equal(a.hits.length,2);
});

for(const kind of ['official','custom','request','free','local','unknown']){
  test('managed pricing without a balance API: '+kind,async t=>{
    const a=await setup(t),rate={...tariff,kind,version:2};
    if(kind==='unknown'){
      assert.throws(()=>a.update({tariff:rate}),/tariff/);
      assert.throws(()=>a.update({tariff:rate,money:null}),/risk/);
      a.update({tariff:rate,money:null,risk:'count-only-cost-unbounded'});
    }else a.update({tariff:rate});
    await a.claim().send();
    assert.equal(a.rows()[0].charged,({official:2,custom:2,request:17,free:0,local:0,unknown:null})[kind]);
    assert.equal(a.hits.length,1);
    a.update({enabled:false});await assert.rejects(a.claim().send());
    assert.equal(a.hits.length,1);
    assert.ok(!JSON.stringify(a.rows()).includes('fixture-0'));
  });
}
test('managed version conflicts, grants, stop and tariff invalidation before sending',async t=>{
  const a=await setup(t,false);
  await assert.rejects(a.claim().send());a.update({enabled:true});
  assert.throws(()=>a.gate.update(0,a.p),/conflict/);
  const before=a.claim();a.update({tariff:{...tariff,version:2}});
  await assert.rejects(before.send());
  a.update({roles:{a:['memory']}});
  await assert.rejects(a.claim('a','event').send());
  await assert.rejects(a.claim('b','memory').send());
  a.update({money:1});
  await assert.rejects(a.claim('a','memory').send());
  assert.equal(a.hits.length,0);
});
for(const mode of ['rate','key','endpoint','model','reauthorize']){
  test('managed switch during HTTP: '+mode,async t=>{
    const a=await setup(t);
    const request=a.claim();
    a.clock.action=()=>{
      if(mode==='rate')a.update({tariff:{...tariff,input:2000,version:2}});
      else if(mode==='reauthorize'){a.update({enabled:false});a.update({enabled:true})}
      else{
        const next=model(mode==='endpoint'?1:0,2);
        if(mode==='model')next.model='mock-alt';
        if(mode==='endpoint')a.models.approve(next.base,a.models.snapshot().revision);
        const id=a.models.save(next,a.models.snapshot().revision);
        a.models.activate(id,a.models.snapshot().revision);
        a.update({model:next.model,base:next.base,config:a.models.snapshot().revision});
      }
    };
    await request.send();
    assert.equal(request.ticket.current(),mode==='rate');
    assert.equal(a.rows()[0].charged,2);
    assert.equal(a.rows()[0].version,1);
    a.clock.action=undefined;
    await a.claim().send();
    assert.deepEqual(a.hits,[[0,'1'],[mode==='endpoint'?1:0,['key','endpoint','model'].includes(mode)?'2':'1']]);
    assert.equal(a.rows()[1].charged,mode==='rate'?17:2);
  });
}
for(const status of [401,403,429,500,200]){
  test('managed errors and unknown usage hold reservation: '+status,async t=>{
    const a=await setup(t);
    a.clock.action=res=>{res.writeHead(status,{'retry-after':'120'});res.end('{}')};
    const n=status===500||status===200?3:1;
    for(let i=0;i<n;i++)await a.claim().send();
    await assert.rejects(a.claim().send());
    assert.equal(a.hits.length,n);
    for(const row of a.rows()){assert.equal(row.state,'unknown');assert.equal(row.amount,row.charged)}
    if(status===429){a.clock.ms+=120000;await a.claim().send();assert.equal(a.hits.length,2)}
  });
}
test('managed stale evidence, lock, capacity and untrusted fallback',async t=>{
  const a=await setup(t);
  assert.throws(()=>a.update({tariff:{...tariff,kind:'free',noFallback:false,version:2}}));
  a.update({enabled:false});
  assert.throws(()=>isolatedHost(a.authority,a.models,a.live,a.proof,a.ports),/reconciliation/);
  assert.throws(()=>isolatedHost(a.authority,a.models,a.live,a.proof,a.ports),/EEXIST/);
  assert.equal(a.hits.length,0);
});
test('managed over-ceiling locks configuration and preserves original evidence',async t=>{
  const a=await setup(t);
  a.clock.action=res=>res.end(JSON.stringify({usage:{prompt_tokens:1001,completion_tokens:2}}));
  const r=a.claim();await r.send();
  assert.equal(r.ticket.current(),false);
  assert.equal(a.rows()[0].state,'overrun');await assert.rejects(a.claim().send());assert.equal(a.hits.length,1);
});

import {MemoryExtractor} from '../dist/memory/jobs.js';
import {ManagedBudget} from '../dist/business/managed-budget.js';
import {callModel} from '../dist/b1/client.js';
for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test('managed shared last slot and independent interactive request '+protocol,async t=>{
    const a=await setup(t);
    const id=a.models.save(model(0,1,protocol),a.models.snapshot().revision);
    a.models.activate(id,a.models.snapshot().revision);
    const snap=a.models.snapshot();
    a.update({calls:1,protocol,config:snap.revision});
    const reached=Promise.withResolvers(),release=Promise.withResolvers();
    a.clock.action=async res=>{
      if(a.hits.length===1){reached.resolve();await release.promise}
      const text='[]';
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify(protocol==='gemini-native'?
        {candidates:[{content:{parts:[{text}]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:8,candidatesTokenCount:3,totalTokenCount:11}}:
        protocol==='anthropic-native'?{stop_reason:'end_turn',content:[{type:'text',text}],usage:{input_tokens:8,output_tokens:3}}:
        {choices:[{message:{content:text}}],usage:{prompt_tokens:8,completion_tokens:3,total_tokens:11}}));
    };
    const transport=simulation(a.ports);
    const extractor=new MemoryExtractor(a.models,transport,a.gate);
    const job=extractor.extract([{id:'m',revision:1,text:'hello',author:'user'}],{job:'one',role:'a',check(){}});
    try{
      await Promise.race([reached.promise,job]);
      await assert.rejects(a.claim().send());
      const output=await callModel({protocol,url:target(snap.base,protocol,snap.model,false),key:snap.key,model:snap.model,
        stream:false,signal:AbortSignal.timeout(3000),transport,onHeaders(){},onProgress(){},
        parameters:{max_tokens:512},messages:[{role:'user',content:'Hello'}]});
      assert.equal(output,'[]');
    }finally{release.resolve();await job}
    assert.equal(a.rows().length,1);assert.equal(a.rows()[0].task,'memory');
    assert.equal(a.rows()[0].charged,2);assert.equal(a.hits.length,2);
    await assert.rejects(a.claim().send());
    a.clock.ms+=86400000;await a.claim().send();assert.equal(a.hits.length,3);
  });
}
test('managed capacity denies before HTTP and recovers without dropping history',async t=>{
  const a=await setup(t);
  let limit=1;
  const gate=new ManagedBudget(a.repo,a.models,()=>a.clock.ms,()=>room(a.live,a.authority.generation,limit));
  const ticket=gate.ticket('a','schedule','test-cap',a.models.snapshot(),512);
  assert.throws(()=>a.repo.transaction(()=>ticket.reserve(400)));
  assert.equal(a.rows().length,0);assert.equal(a.hits.length,0);
  limit=256*1024*1024;
  a.repo.transaction(()=>ticket.reserve(400));
  assert.equal(a.rows().length,1);
});

import {CharacterDaily} from '../dist/core/character-daily.js';
for(const stage of ['before','response']){
  for(const mode of ['rate','key','endpoint','model','reauthorize']){
    test('managed '+stage+' change '+mode+' checks business commit',async t=>{
      const a=await setup(t);
      a.update({roles:{a:['schedule']}});
      append(a.repo,'a',a.clock.ms);
      const change=()=>{
        if(mode==='rate')a.update({tariff:{...tariff,input:2000,version:2}});
        else if(mode==='reauthorize'){a.update({enabled:false});a.update({enabled:true})}
        else{
          const next=model(mode==='endpoint'?1:0,mode==='model'?1:2);
          if(mode==='model')next.model='mock-alt';
          if(mode==='endpoint')a.models.approve(next.base,a.models.snapshot().revision);
          const id=a.models.save(next,a.models.snapshot().revision);
          a.models.activate(id,a.models.snapshot().revision);
          a.update({model:next.model,base:next.base,config:a.models.snapshot().revision});
        }
      };
      const issue=a.gate.ticket.bind(a.gate);
      let once=true;
      a.gate.ticket=(...args)=>{
        const ticket=issue(...args);
        if(!once)return ticket;
        once=false;
        if(stage==='before'){change();return ticket}
        return {...ticket,wrap:transport=>async(...values)=>{
          const response=await ticket.wrap(transport)(...values);
          change();return response;
        }};
      };
      const worker=new CharacterDaily(a.repo,a.models,simulation(a.ports),{
        verifiedHead:a.repo.watermark(),zone:'UTC',drained:true,managed:a.gate,now:()=>a.clock.ms,
        modes:{schedule:'server'},permission:(role,task)=>a.gate.grant(role,task)},false);
      await worker.tick();
      const done=()=>a.repo.db.prepare("SELECT count(*) n FROM daily_runs WHERE state='done'").get().n;
      assert.equal(a.hits.length,stage==='before'?0:1);
      assert.equal(done(),Number(stage==='response'&&mode==='rate'));
      if(stage==='response')assert.equal(a.rows()[0].charged,2);
      await worker.tick();
      assert.equal(a.hits.length,1);
      assert.equal(done(),Number(stage==='before'||mode==='rate'));
      assert.equal(a.hits[0][0],Number(stage==='before'&&mode==='endpoint'));
    });
  }
}

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test('protocol-bound counters reject smuggled usage '+protocol,async t=>{
    const a=await setup(t);
    const id=a.models.save(model(0,1,protocol),a.models.snapshot().revision);
    a.models.activate(id,a.models.snapshot().revision);
    a.update({protocol,config:a.models.snapshot().revision});
    const gemini=protocol==='gemini-native',anthropic=protocol==='anthropic-native';
    a.clock.action=res=>res.end(JSON.stringify({
      usageMetadata:gemini?{promptTokenCount:1001,candidatesTokenCount:2}:{promptTokenCount:1,candidatesTokenCount:1},
      usage:{prompt_tokens:anthropic?1:1001,completion_tokens:2,input_tokens:anthropic?1001:1,output_tokens:2}
    }));
    const request=a.claim();await request.send();
    assert.equal(a.rows()[0].state,'overrun');assert.equal(a.rows()[0].input,1001);
    assert.equal(request.ticket.current(),false);await assert.rejects(a.claim().send());assert.equal(a.hits.length,1);
  });
  test('foreign counters cannot release a reservation '+protocol,async t=>{
    const a=await setup(t);
    const id=a.models.save(model(0,1,protocol),a.models.snapshot().revision);
    a.models.activate(id,a.models.snapshot().revision);
    a.update({protocol,config:a.models.snapshot().revision});
    a.clock.action=res=>res.end(JSON.stringify(protocol==='gemini-native'?{usage:{prompt_tokens:1,completion_tokens:1}}:
      {usageMetadata:{promptTokenCount:1,candidatesTokenCount:1}}));
    await a.claim().send();assert.equal(a.rows()[0].state,'unknown');assert.equal(a.rows()[0].charged,21);
  });
}

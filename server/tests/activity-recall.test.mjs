import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';

test('private activities share authorized local recall, with refusal and revocation checks',async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,automaticRecall:true});
  await f.action({action:'writeNote',request:randomUUID(),title:'Cedar lantern',content:'The Cedar lantern hangs in the loft.',category:3,folder:'',tags:[]});
  const history=[{author:'user',text:'Where is the Cedar lantern?'}];
  const lookup=history=>f.service.activityRecall('A',history,new AbortController().signal);
  const result=await lookup(history);
  assert.match(JSON.stringify(result.value),/hangs in the loft/);
  assert.ok(result.valid());
  assert.equal(await lookup([...history,{author:'user',text:'Do not search my memories.'}]),undefined);
  assert.equal(await lookup([{author:'char',text:history[0].text}]),undefined);
  const refusal={author:'user',text:'Do not search my memories.'};
  assert.equal(await lookup([refusal,{author:'char',text:'Understood.'},...history]),undefined);
  const renewed=await lookup([refusal,{author:'user',text:'You may search my memories again.'},...history]);
  assert.match(JSON.stringify(renewed.value),/hangs in the loft/);
  f.configure({read:false});
  assert.equal(result.valid(),false);
  assert.equal(await lookup(history),undefined);
});

test('the same synthetic character and authorized memory reach idle, sense and a garden visit in parallel',async t=>{
  const {ConfigRepository}=await import('../dist/b2/repository.js');
  const {contact}=await import('../dist/core/account-jobs.js');
  const {decideSense}=await import('../dist/core/sense-decision.js');
  const {gardenVisits}=await import('../dist/core/dream-garden.js');
  const {bindActivityMemory}=await import('../dist/core/activity-context.js');
  const f=memoryFixture(t,{account:true}),{repo,db,service}=f;
  const models=new ConfigRepository(':memory:'),base='https://model.example.test/v1/';
  t.after(()=>models.close());
  models.approve(base,0);
  models.activate(models.save({base,key:'fixture',label:'Synthetic',model:'mock',protocol:'openai-compatible',parameters:{}},1),2);
  db.exec(`INSERT INTO imports(digest,summary,apps_summary,conversation_summary,social_summary) VALUES('mock','{}','{}','{}','{}');
    UPDATE profiles SET payload='{"name":"Cedar","personality":"Gentle painter","permissions":{"0":true,"14":true}}' WHERE id='A';
    UPDATE app_records SET payload=json_set(payload,'$.behavior4',json('true'),'$.toggle0',json('true'),'$.interval',1) WHERE id='settings';`);
  f.configure({read:true,retrieve:true,automaticRecall:true});
  bindActivityMemory(service);
  await f.action({action:'writeNote',request:randomUUID(),title:'Cedar lantern',content:'The Cedar lantern hangs in the loft.',category:3,folder:'',tags:[]});
  f.add('Where is the Cedar lantern?',{hours:1});
  f.add('Other role secret',{role:'B'});
  const role='A',zone='Asia/Hong_Kong',signal=AbortSignal.timeout(5000);
  repo.appGrants(true).allow(role,'garden.read');
  repo.social.saveRecord(randomUUID(),{domain:'social-settings',role:null,id:'selection',expectedRevision:0,value:{coupleDesktopRoleId:role}});
  repo.social.saveRecord(randomUUID(),{domain:'couple',id:role,role,expectedRevision:0,value:{acceptedAt:1,garden:{dream:{enabled:true}}}});
  const seen=[];
  const transport=kind=>async(_,input)=>{
    assert.ok(input.beforeSend());
    const payload=JSON.parse(JSON.parse(input.body).messages.find(m=>m.role==='user').content);
    assert.equal(payload.character.personality,'Gentle painter');
    assert.match(JSON.stringify(payload.characterMemory),/hangs in the loft/);
    assert.doesNotMatch(JSON.stringify(payload),/Other role secret/);
    if(kind==='garden')assert.equal(payload.history,undefined);
    seen.push(kind);
    return Response.json({choices:[{finish_reason:'stop',message:{content:kind==='garden'?'I found a little light by the pool.':'{"decision":"skip"}'}}]});
  };
  const garden=gardenVisits(repo,models,transport('garden'),()=>0);
  await Promise.all([
    contact({role,zone},repo,models,transport('idle'),()=>true,()=>true),
    decideSense(role,zone,[{id:randomUUID(),kind:'sleep',at:Date.now(),reason:'nap',data:{napMinutes:25}}],repo,models,transport('sense'),service,()=>true,signal),
    garden.visit({page:garden.issue(),role,zone},()=>true,signal)
  ]);
  assert.deepEqual(seen.sort(),['garden','idle','sense']);
  const head={generation:randomUUID(),sequence:1,digest:'a'.repeat(64)};
  repo.pageHead=()=>head;
  for(const revoke of [false,true]){
    const receipt=await garden.visit({page:garden.issue(),role,zone,head},()=>true,signal,'session');
    const {id,at,note,actions}=receipt;
    assert.deepEqual(actions,['note']);
    const value={acceptedAt:1,garden:{dream:{enabled:true,lastVisit:id,recent:[{at,note,actions}]}}};
    if(revoke)f.configure({read:false});
    assert.equal(garden.consume(id,'session',role,value),!revoke,'check memory authorization when saving the receipt');
    f.configure({read:true});
  }
  const inspect=async change=>{
    let payload;
    const probe=gardenVisits(repo,models,async(_,input)=>{
      assert.ok(input.beforeSend());
      payload=JSON.parse(JSON.parse(input.body).messages.find(m=>m.role==='user').content);
      change();
      return Response.json({choices:[{finish_reason:'stop',message:{content:'I found a little light by the pool.'}}]});
    },()=>0);
    const receipt=await probe.visit({page:probe.issue(),role,zone},()=>true,signal);
    return {receipt,payload};
  };
  const setHistory=n=>db.prepare("UPDATE app_records SET payload=json_set(payload,'$.history',?) WHERE id='settings'").run(n);
  setHistory(0);
  const disabled=await inspect(()=>{});
  setHistory(6);
  const revoked=await inspect(()=>db.exec("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',json('true')) WHERE role_id='A'"));
  assert.match(JSON.stringify(revoked.payload.characterMemory),/hangs in the loft/);
  assert.deepEqual(revoked.receipt,{},'a withdrawn user source cannot authorize a garden letter');
  assert.equal(disabled.payload.characterMemory,undefined,'zero history does not supply a memory query');
});

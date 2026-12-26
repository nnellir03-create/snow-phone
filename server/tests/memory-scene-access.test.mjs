import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ConfigRepository} from '../dist/b2/repository.js';
import {contact} from '../dist/core/account-jobs.js';
import {dailyInput} from '../dist/core/daily-input.js';
import {memoryFixture} from './memory-15-fixture.mjs';

test('Account idle and daily inputs exclude memories available to managed wake',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2030-04-16T22:00:00Z')});
  const {repo,db,writer,service,add,configure,remember}=memoryFixture(t);
  db.prepare("UPDATE app_records SET payload=? WHERE id='settings'").run(JSON.stringify({
    behavior0:true,behavior1:true,behavior4:true,toggle0:true,interval:1
  }));
  db.prepare("UPDATE profiles SET payload=? WHERE id='A'").run(JSON.stringify({
    name:'Role A',permissions:{0:true,11:true,12:true,13:true},chatInsights:{wish:'Authorized insight'}
  }));
  configure({organize:true,write:true,review:false});
  const id=add('Recent message',{hours:1,extra:{author:'user'}});
  add('Other role',{role:'B',extra:{author:'user'},hours:1});
  add('Withdrawn',{extra:{author:'user',revoked:true},hours:1});
  remember('Recent message OB detail',{pinned:true,sources:[id]});
  const wake=await service.wakeRecall('A',id,'idle context',AbortSignal.timeout(1000),()=>true);
  assert.match(JSON.stringify(wake.value),/OB detail/);

  const models=new ConfigRepository(':memory:'),base='https://synthetic.example/v1/',sent=[];
  t.after(()=>models.close());
  models.approve(base,0);
  models.activate(models.save({base,key:'mock-only',label:'Synthetic',model:'mock',protocol:'openai-compatible',parameters:{}},1),2);
  const transport=async(_,request)=>{
    assert.ok(request.beforeSend());
    sent.push(JSON.parse(Buffer.from(request.body)));
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"decision":"skip"}'}}]});
  };
  const ob=t.mock.method(writer.manager,'run');
  await contact({role:'A',zone:'UTC'},repo,models,transport,()=>true,()=>true);
  assert.equal(sent.length,1);
  const idle=JSON.parse(sent[0].messages.at(-1).content);
  assert.equal(idle.trigger,'idle');
  assert.equal(idle.insights.wish,'Authorized insight');
  const daily=kind=>dailyInput(db,repo.get('char','A'),kind,'UTC',Date.now(),'synthetic',true).input;
  for(const input of [idle,daily('schedule'),daily('diary')]){
    assert.match(JSON.stringify(input),/Recent message/);
    assert.doesNotMatch(JSON.stringify(input),/OB detail|Other role|Withdrawn/);
  }
  assert.equal(ob.mock.callCount(),0);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_recall_logs').get().n,0);
});

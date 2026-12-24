import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';

const link=(source,target,type='corrects',description='')=>({action:'connect',source,target,type,description,weight:1});
const annotate=(bucket,details)=>({action:'describe',bucket,details});
const note=(text,id,rel)=>({title:'Interview',content:text,domain:'event',importance:7,sources:[id],...rel});
const drop=(f,id)=>f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id=?").run(id);

test('A superseded plan never travels through automatic recall, manual tools or a disabled timeline',async t=>{
  const f=memoryFixture(t);
  const old=f.remember('面试原定周六',{sources:[f.add('面试原定周六')]});
  const m=f.add('面试改到周日');
  const next=f.remember('面试改到周日',{sources:[m]});
  const view=await f.action(link(next.id,old.id));
  assert.ok(view.facts.retired.includes(old.id));
  for(const structure of [true,false]){
    f.configure({structure});
    const chat=await f.recall('面试');
    assert.match(chat.text,/周日/);
    assert.doesNotMatch(chat.text,/周六/);
    assert.deepEqual(f.service.modelRows('A',[old,next]).map(r=>r.id),[next.id]);
  }
  f.configure({structure:true});
  const history=await f.recall('面试原来定在什么时候');
  assert.match(history.text,/周六/);
  assert.match(history.text,/周日/);
  assert.match(history.text,/previous|superseded/i);
  drop(f,m);
  assert.throws(history.verify);
  const revoked=await f.recall('面试');
  assert.doesNotMatch(revoked.text,/周日|周六/);
  assert.deepEqual((await f.action({action:'view'})).facts.edges,[]);

});

test('An explicit link cannot cross roles or substitute a missing endpoint',async t=>{
  const f=memoryFixture(t),a=f.remember('event A'),b=f.remember('event B',{role:'B'});
  await assert.rejects(f.action(link(a.id,b.id)));
  await assert.rejects(f.action(link(a.id,a.id)));
  await assert.rejects(f.action(link(a.id,'unknown')));
  assert.deepEqual((await f.action({action:'view'})).facts.edges,[]);
});

test('Two people named Lin are not automatically combined, but a distinct alias identifies one',async t=>{
  const f=memoryFixture(t);
  const a=f.remember('小林是同学，养了一只猫。'),b=f.remember('小林是同事，喜欢滑雪。');
  await f.action(annotate(a.id,{entity:'小林',aliases:['林同学','毕业同桌']}));
  await f.action(annotate(b.id,{entity:'小林',aliases:['同事小林']}));
  const one=await f.recall('毕业同桌最近怎么样');
  assert.match(one.text,/养了一只猫/);
  assert.doesNotMatch(one.text,/滑雪/);
  assert.equal((await f.recall('小林')).injected.length,0);
  assert.deepEqual((await f.recall('同事小林')).injected.map(v=>v.id),[b.id]);
  const view=await f.action(link(a.id,b.id,'samePerson'));
  assert.equal(view.facts.edges.length,1);
  const again=await f.action({action:'disconnect',edge:view.facts.edges[0].id});
  assert.equal(again.facts.edges.length,0);
  assert.equal((await f.recall('小林')).injected.length,0);
});

test('Distinct event, message and memory dates with evidence-based credibility and a dated lookup',async t=>{
  const f=memoryFixture(t);
  const message=f.add('2026-11-13 参加集市'),reply=f.add('加油',{author:'char'});
  const a=f.remember('秋季集市报名',{importance:1,sources:[message]});
  const b=f.remember('加油',{importance:10,sources:[reply]});
  const {facts}=await f.action(annotate(a.id,{entity:'秋季集市',eventOn:'2026-11-13',state:'planned'}));
  const [first,second]=facts.records;
  assert.equal(second.bucket,b.id);
  assert.ok(first.credibility>second.credibility);
  assert.ok(first.sentAt>0);
  assert.notEqual(first.details.eventOn,first.created);
  const chat=await f.recall('2026-11-13 有什么事');
  assert.match(chat.text,/秋季集市报名/);
  assert.match(chat.text,/planned/);
  assert.equal((await f.recall('你好')).injected.length,0);
});

test('A reversible merge preserves evidence, rejects cycles and allows direct split when the other end is gone',async t=>{
  const f=memoryFixture(t),a=f.remember('热茶不加糖'),b=f.remember('无糖热茶');
  const view=await f.action(link(a.id,b.id,'duplicate','same order'));
  assert.equal(view.items.length,2);
  assert.deepEqual(f.service.modelRows('A',[a,b]),[a]);
  await assert.rejects(f.action(link(b.id,a.id)));
  const edge=view.facts.edges[0].id;
  const opts={action:'changeEdge',edge,reverse:true,type:'related',weight:0.4,description:'updated'};
  const changed=await f.action(opts);
  assert.deepEqual(changed.facts.edges.map(e=>[e.source,e.target,e.type,e.weight]),[[b.id,a.id,'related',0.4]]);
  await f.action({...opts,reverse:false,type:'duplicate'});
  await f.action({action:'archive',id:b.id,value:true});
  assert.deepEqual(f.service.modelRows('A',[a,b]),[]);
  await f.action({action:'split',bucket:a.id});
  assert.deepEqual(f.service.modelRows('A',[a,b]),[a]);
});

test('Direct edits retain an earlier version only for an explicit historical question',async t=>{
  const f=memoryFixture(t),old=f.remember('面试周三',{title:'面试'});
  const prev=await f.recall('面试');
  const view=await f.action({action:'edit',item:{id:old.id,title:'面试',text:'面试周五',category:2,date:'2026-11-18'}});
  assert.throws(prev.verify);
  assert.equal(view.facts.versions[0].previous.content,'面试周三');
  assert.doesNotMatch((await f.recall('面试')).text,/周三/);
  assert.match((await f.recall('面试以前约的哪天')).text,/周三/);
  f.configure({count:1});
  assert.doesNotMatch((await f.recall('面试原定的时间')).text,/周三/);
});

for(const mode of ['corrects','conflict','ambiguous','duplicate','unlisted','disabled','stale'])test('Extraction compares bounded prior evidence, '+mode,async t=>{
  let prior,offered,source;
  const f=memoryFixture(t,{extractor:{async extract(messages,scope){
    offered=scope.related;
    if(mode==='stale')drop(f,source);
    const link={target:mode==='unlisted'?'bogus':offered?.[0]?.reference,type:mode==='ambiguous'?'corrects':mode};
    return [note('面试改到周日',messages.at(-1).id,mode==='disabled'||mode==='stale'?{}:{link})];
  }}});
  f.configure({organize:true,review:false,write:true,read:mode!=='disabled'});
  source=f.add('面试周六');
  prior=f.remember('面试周六',{sources:[source]});
  f.remember('private unrelated',{role:'B'});
  f.remember('面试 hidden',{hidden:true});
  f.add(mode==='ambiguous'?'面试可能是周日':'面试改到周日');
  if(['unlisted','stale'].includes(mode)){
    await assert.rejects(f.action({action:'run'}));
    assert.equal(f.records.A.length,2);
    return;
  }
  let view=await f.action({action:'run'});
  if(mode==='disabled'){
    assert.ok(!offered?.length);
    assert.equal(view.facts,undefined);
    return;
  }
  assert.deepEqual(offered.map(x=>x.content),['面试周六']);
  if(mode!=='corrects'){
    const waiting=view.logs.find(l=>l.type==='review');
    assert.ok(waiting);
    assert.equal(view.items.length,2);
    assert.deepEqual(f.service.modelRows('A',[prior]),[prior]);
    view=await f.action({action:'approve',job:waiting.job});
  }
  assert.equal(view.facts.edges[0].target,prior.id);
  assert.deepEqual(f.service.modelRows('A',[prior]),[]);
  assert.deepEqual((await f.recall('面试')).injected.map(r=>r.text),['面试改到周日']);
});

for(const change of ['withdraw','edit','disable','hide','supersede'])test('A stale comparison is never applied on approval after '+change,async t=>{
  const f=memoryFixture(t,{extractor:{async extract(messages,scope){
    return [note('面试改到周五',messages[0].id,{link:{type:'conflict',target:scope.related[0].reference}})];
  }}});
  const original=f.add('面试原订周三');
  const old=f.remember('面试原订周三',{sources:[original]});
  f.configure({organize:true});
  f.add('面试可能是周五');
  const view=await f.action({action:'run'}),job=view.logs.find(log=>log.type==='review').job;
  if(change==='withdraw')drop(f,original);
  if(change==='edit')await f.action({action:'edit',item:{id:old.id,title:'面试',text:'面试周日',category:2,date:''}});
  if(change==='disable')f.configure({read:false});
  if(change==='hide')await f.action({action:'forget',id:old.id,value:true});
  if(change==='supersede')await f.action(link(f.remember('面试取消').id,old.id));
  const length=f.records.A.length;
  await assert.rejects(f.action({action:'approve',job}));
  assert.equal(f.records.A.length,length);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM memory_write_records WHERE job=?").get(job).n,0);
});

test('Auto detection separates planned events and refuses invented dates, aliases and foreign references',async t=>{
  let details;
  const f=memoryFixture(t,{extractor:{async extract(messages){return [note(messages[0].text,messages[0].id,{details})]}}});
  f.configure({organize:true});
  for(const invented of [{entity:'小王'},{entity:'小林',aliases:['陌生人']},{eventOn:'2026-03-04'}]){
    details=invented;
    f.add('小林面试时间待定');
    await assert.rejects(f.action({action:'run'}));
  }
  details={entity:'小林',aliases:['月亮'],eventOn:'2026-12-25',state:'planned'};
  f.add('小林又叫月亮，面试时间是 2026-12-25');
  const view=await f.action({action:'run'});
  assert.deepEqual(view.facts.records[0].details,details);
  assert.equal(view.items.length,1);
});

test('A user can unlink a mistaken correction, but cannot connect local-only, hidden or fictional records',async t=>{
  const f=memoryFixture(t),first=f.remember('Amber ID'),last=f.remember('Blue ID');
  const view=await f.action(link(last.id,first.id));
  await f.action({action:'disconnect',edge:view.facts.edges[0].id});
  assert.equal(f.service.modelRows('A',[first,last]).length,2);
  f.writer.recordDecision('A',last,'local');
  for(const row of [last,f.remember('fictional',{domain:'fiction'}),f.remember('secret',{hidden:true})]){
    await assert.rejects(f.action(link(first.id,row.id)));
    await assert.rejects(f.action(annotate(row.id,{entity:'Leak'})));
  }
  f.configure({retrieve:false});
  await assert.rejects(f.action(annotate(first.id,{entity:'Leak'})));
});

test('Matching an identical fact adds an evidence receipt without a self-edge',async t=>{
  const f=memoryFixture(t,{extractor:{async extract(messages,scope){
    return [note('面试周六',messages[0].id,{link:{type:'duplicate',target:scope.related[0].reference}})];
  }}});
  const m=f.add('面试周六');
  f.remember('面试周六',{sources:[m]});
  f.configure({organize:true});
  f.add('面试周六');
  const view=await f.action({action:'run'});
  assert.equal(view.items.length,1);
  assert.equal(view.facts.edges.length,0);
  assert.equal(view.facts.records[0].direct,2);
});

test('Unqualified correction about two people with the same name needs an explicit decision',async t=>{
  const f=memoryFixture(t,{extractor:{async extract(messages,scope){
    return [note('小林面试改到周五',messages[0].id,{link:{type:'corrects',target:scope.related[0].reference}})];
  }}});
  for(const word of ['同学','同事']){
    const v=f.remember(word+'小林面试周三');
    await f.action(annotate(v.id,{entity:'小林',aliases:[word+'小林']}));
  }
  f.configure({organize:true});
  f.add('小林面试改到周五');
  const view=await f.action({action:'run'});
  assert.ok(view.logs.some(log=>log.type==='review'));
  assert.equal(view.items.length,2);
  assert.deepEqual(view.facts.retired,[]);
});

test('A specific alias disambiguates people even if both records concern the same subject',async t=>{
  const f=memoryFixture(t);
  const student=f.remember('同学小林面试周六');
  const colleague=f.remember('同事小林面试周日');
  await f.action(annotate(student.id,{entity:'小林',aliases:['同学小林']}));
  await f.action(annotate(colleague.id,{entity:'小林',aliases:['同事小林']}));
  const chat=await f.recall('同学小林面试情况');
  assert.match(chat.text,/周六/);
  assert.doesNotMatch(chat.text,/周日/);
  assert.equal((await f.recall('小林面试情况')).injected.length,0);
});

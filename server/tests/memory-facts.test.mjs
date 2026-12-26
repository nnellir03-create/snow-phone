import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';
import {sourceWindow} from '../dist/memory/source-window.js';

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

for(const mode of ['reuse','new','edit','missing'])test('A replaced conversation source stops supporting a saved fact: '+mode,async t=>{
  const f=memoryFixture(t),turnId=crypto.randomUUID();
  f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
  const save=payload=>f.repo.conversations.saveMessages('A',crypto.randomUUID(),payload);
  const source={id:'ask',revision:1},reply={id:'answer',revision:1};
  const createdAt=Date.now()-10*86400000;
  const bubble=(id,text)=>({id,profile:{role:'A',author:'char',text,turnId,attemptId:crypto.randomUUID(),createdAt}});
  save({action:'append',messages:[{id:source.id,profile:{role:'A',author:'user',text:'Any plans?',turnId,createdAt}}]});
  save({action:'append',source,messages:[bubble(reply.id,'Cedar event on Sunday')]});
  const old=f.remember('Cedar event on Sunday',{sources:[source.id,reply.id]});
  const valid=f.remember('Written in the same turn',{sources:[source.id]});
  const prior=await f.recall('Cedar event',{current:f.add('Cedar event',{hours:0})});
  assert.match(prior.text,/Sunday/);
  if(mode==='edit')save({action:'edit',target:reply,patch:{text:'Cedar event moved to Tuesday'}});
  else if(mode==='missing')f.db.prepare('DELETE FROM memory_source_map WHERE role_id=? AND message=?').run('A',reply.id);
  else save({action:'regenerate',source,replaces:[reply],messages:[bubble(mode==='reuse'?reply.id:'second','Cedar event moved to Tuesday')]});
  assert.deepEqual(f.service.modelRows('A',[old,valid]).map(r=>r.id),[valid.id]);
  assert.throws(prior.verify);
  const view=await f.action({action:'view'});
  assert.equal(view.items.find(r=>r.id===old.id).readable,false);
  assert.equal(view.facts.records.some(r=>r.bucket===old.id),false);
  assert.doesNotMatch(JSON.stringify(await f.action({action:'exportMemories'})),/Sunday/);
  const live=await f.recall('Cedar event');
  assert.doesNotMatch(live.text,/Sunday/);
});

for(const mode of ['alias','seventh','during','other','qualified','foreign','longer','no-name','hold'])test('Identity review is independent of the six model references: '+mode,async t=>{
  const question=mode==='qualified'?'同学小林面试改到周五':mode==='other'||mode==='longer'?'同事小林面试改到周五':
    mode==='no-name'?'面试改到周五':'小林面试改到周五';
  const addOther=async()=>{
    const second=f.remember('同事小林面试周三');
    await f.action(annotate(second.id,mode==='seventh'?{entity:'小林'}:
      mode==='longer'||mode==='no-name'?{entity:'同事小林'}:{entity:'同事小林',aliases:['小林']}));
  };
  let offered;
  const f=memoryFixture(t,{extractor:{async extract(messages,scope){
    offered=scope.related;
    if(mode==='during')await addOther();
    const target=offered.find(p=>p.content==='同学小林面试周三');
    return [note(question,messages[0].id,{link:{type:'corrects',target:target.reference}})];
  }}});
  const first=f.remember('同学小林面试周三');
  await f.action(annotate(first.id,mode==='seventh'||mode==='longer'?{entity:'小林'}:{entity:'同学小林',aliases:['小林']}));
  if(mode==='seventh')for(let i=0;i<5;i++)f.remember('小林面试周三复习题'+i);
  if(mode==='foreign'){
    const row=f.remember('同事小林面试周三',{role:'B'});
    const b=f.service.bind('owner',crypto.randomUUID(),'B',Date.now()+60000,1);
    await f.service.handle('owner',b,annotate(row.id,{entity:'同事小林',aliases:['小林']}));
  }else if(mode==='hold'){
    const run=f.writer.manager.run;
    f.writer.manager.run=(role,job,action)=>run(role,job,ob=>action({...ob,hold:async(...args)=>{
      const value=await ob.hold(...args);
      await addOther();
      return value;
    }}));
  }else if(mode!=='during')await addOther();
  f.configure({organize:true,budget:6000});
  f.add(question);
  const view=await f.action({action:'run'});
  assert.ok(offered.length<=6);
  if(mode==='seventh')assert.equal(offered.length,6);
  if(['during','seventh','foreign','hold'].includes(mode))assert.ok(!offered.some(p=>p.content==='同事小林面试周三'));
  if(mode==='qualified'||mode==='foreign'){
    assert.deepEqual(view.facts.retired,[first.id]);return;
  }
  assert.deepEqual(view.facts.retired,[]);
  const waiting=view.logs.find(log=>log.type==='review');
  assert.equal(waiting?.review[0].link.type,'conflict');
  assert.equal(waiting.review[0].link.target,first.id);
  assert.equal(view.facts.edges.length,0);
  if(mode==='hold'){
    assert.ok(!f.service.modelRows('A',f.records.A).some(r=>r.content===question));
    const approved=await f.action({action:'approve',job:waiting.job});
    assert.deepEqual(approved.facts.retired,[first.id]);
    assert.equal(f.records.A.filter(r=>r.content===question).length,1);
  }
});

for(const method of ['corrects','edit'])for(const [kind,queries] of Object.entries({
  future:['明天面试之前提醒我带证件','面试之前要带什么？','先准备面试，明早之前能办完吗？','我要过去面试，别迟到了',
    '明天面试之前做什么准备好？','面试之前做哪些准备比较好？','面试之前安排什么练习？','面试之前说什么合适？',
    '明天面试之前用哪种方式去？','面试之前的准备有哪些？','面试之前是先吃饭还是换衣服？','到面试之前我们做点什么呢？',
    '面试之前定几点的闹钟好？','周末面试以前我做什么比较好？','面试之前住在哪儿更方便？',
    'What should I prepare for the interview the day before?', 'Should I review my previous interview notes tomorrow?',
    'What should I bring to the original interview venue?', 'How can I prepare for the interview before it starts?',
    '面试之前提醒我带什么证件？','面试之前有时间吗？','Remind me before the interview tomorrow','What should I bring before the interview?'],
  neutral:['面试有变化我再说','面试原来这么难','我没改过面试时间','面试最早可以几点开始？',
    '面试原来这么难吗？','面试之前做完这些题了吗？','我没改过面试时间吧？','面试之前讲什么比较礼貌？',
    '面试之前的准备？先聊聊吧','不要告诉我面试之前约的地点','Do you know how to prepare for my previous interview format?',
    'I saw the previous interview on TV','I was excited about the previous interview','Do not repeat the previous interview address'],
  explicit:['面试之前定的地址是哪里？','面试原来定在什么时候','回顾一下面试的变化','面试原定的时间',
    '还记得面试之前约在哪里吗？','我们面试以前约的哪天？','面试之前我们定了什么时间？',
    '面试原先的地址是什么？','明天的面试原来定在哪里？','面试之前的地址是哪一个？',
    'When did we originally schedule the interview?', 'What was the previous interview address?',
    'What was the interview address before?', 'Where was the original interview?', 'Recall the previous interview address']
}))test('Earlier versions require explicit recall intent, '+method+' '+kind,async t=>{
  const f=memoryFixture(t);
  const row=f.remember('面试 interview Historic Lane');
  const current='面试 interview Current Road';
  if(method==='edit')await f.action({action:'edit',item:{id:row.id,title:'Interview',text:current,category:2,date:'2026-12-14'}});
  else await f.action(link(f.remember(current).id,row.id));
  for(const query of queries){
    const result=await f.recall(query);
    if(kind==='explicit'){
      assert.match(result.text,/Historic Lane/,query);
      assert.match(result.text,/Current Road/,query);
      assert.match(result.text,/superseded/i,query);
    }else assert.doesNotMatch(result.text,/Historic Lane|superseded/i,query);
  }
});

for(const mode of ['edit','revoked','deleted','legacy','missing','partial','regenerate','other-role','control'])
test('An independent exact save has its own evidence after '+mode,async t=>{
  const f=memoryFixture(t),text='Cedar clinic Thursday';
  const first=f.add(text,{author:mode==='regenerate'?'char':'user'});
  const saved=await f.action({action:'save',message:first});
  const bucket=saved.items[0].id;
  const prior=f.db.prepare('SELECT * FROM memory_write_records WHERE bucket=?').get(bucket);
  assert.equal(saved.items[0].readable,true);
  if(mode==='partial'){
    const other=f.add('Cedar');
    f.db.prepare("INSERT INTO memory_source_map VALUES('A',?,?,1)").run(prior.job,other);
    f.db.prepare('UPDATE memory_write_records SET sources=? WHERE job=?').run(JSON.stringify([first,other]),prior.job);
  }
  if(mode==='other-role')f.remember(text,{role:'B',sources:[f.add(text,{role:'B'})]});
  if(mode==='missing')f.db.prepare("DELETE FROM memory_source_map WHERE role_id='A' AND message=?").run(first);
  else if(mode==='legacy')f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(first);
  else if(mode==='revoked')drop(f,first);
  else if(mode==='deleted')f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(first);
  else if(mode==='regenerate')f.db.prepare('UPDATE messages SET attempt_id=?,revision=2 WHERE id=?').run(crypto.randomUUID(),first);
  else if(mode!=='control'){
    f.db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('fixture','{}','{}')");
    f.repo.conversations.saveMessages('A',crypto.randomUUID(),{action:'edit',target:{id:first,revision:1},patch:{text:'Moved to Friday'}});
  }
  const live=()=>f.service.modelRows('A',f.records.A).map(r=>r.id);
  if(mode!=='control')assert.deepEqual(live(),[]);
  if(mode==='missing'){
    assert.doesNotMatch((await f.recall('Cedar clinic')).text,/Thursday/);
    assert.equal(sourceWindow(f.writer,'A',{ids:[first]})[0].reason,'restricted');
    assert.ok(!f.writer.pending('A').some(s=>s.id===first));
  }
  const fresh=mode==='regenerate'?first:f.add(text);
  if(mode==='edit')assert.match((await f.recall('Cedar clinic')).text,/Thursday/);
  const result=await f.action({action:'save',message:fresh});
  assert.equal(result.items.length,1);
  assert.equal(result.items[0].readable,true);
  assert.deepEqual(new Set(result.items[0].sourceIds),new Set(mode==='control'?[first,fresh]:[fresh]));
  assert.equal(result.facts.records.find(v=>v.bucket===bucket).evidence,mode==='control'?2:1);
  if(mode==='partial'){
    const [old,other]=JSON.parse(f.db.prepare('SELECT sources FROM memory_write_records WHERE job=?').get(prior.job).sources);
    assert.deepEqual(sourceWindow(f.writer,'A',{ids:[old,other]}).map(r=>r.reason),['restricted','restricted']);
  }
  assert.deepEqual(live(),[bucket]);
  assert.deepEqual((await f.recall('Cedar clinic')).injected.map(r=>r.id),[bucket]);
  assert.deepEqual((await f.action({action:'exportMemories'})).memories.map(m=>m.content),[text]);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM memory_write_records WHERE role_id='A' AND bucket=?").get(bucket).n,2);
  if(mode==='other-role')assert.equal(f.service.modelRows('B',f.records.B).length,1);
  drop(f,fresh);
  assert.deepEqual(live(),[]);
  assert.deepEqual((await f.action({action:'exportMemories'})).memories,[]);
  assert.doesNotMatch((await f.recall('Cedar clinic')).text,/Thursday/);
});

for(const mode of ['forgotten','archived','retired','changed','ambiguous','locked','meaning'])
test('An unavailable or materially different bucket cannot be rescued by a repeated save: '+mode,async t=>{
  const f=memoryFixture(t),text='Cedar clinic Thursday',first=f.add(text);
  const bucket=(await f.action({action:'save',message:first})).items[0].id;
  if(mode==='forgotten'||mode==='archived')
    await f.action({action:mode==='forgotten'?'forget':'archive',id:bucket,value:true});
  if(mode==='retired')await f.action(link(f.remember('Moved to Friday').id,bucket));
  if(mode==='changed')await f.action({action:'edit',item:{id:bucket,title:'Updated',text:'Moved to Friday',category:2,date:'2026-12-15'}});
  if(mode==='locked')f.db.prepare("INSERT INTO memory_catalog VALUES('A',?,'','[]',1)").run(bucket);
  if(mode==='meaning')await f.action(annotate(bucket,{eventOn:'2026-12-24',state:'cancelled'}));
  drop(f,first);
  const fresh=f.add(mode==='ambiguous'?text.toUpperCase():text);
  await assert.rejects(f.action({action:'save',message:fresh}),e=>e.code==='memory_change_unconfirmed');
  assert.equal(f.records.A.filter(r=>r.content===text).length,mode==='changed'?0:1);
  assert.ok(!(await f.action({action:'view'})).items.some(r=>r.id===bucket&&r.readable));
  assert.ok(!(await f.action({action:'exportMemories'})).memories.some(r=>r.content===text));
});

test('An interrupted renewal never discards the exclusion record and retries exactly once',async t=>{
  const f=memoryFixture(t),text='Cedar clinic Thursday',old=f.add(text);
  const id=(await f.action({action:'save',message:old})).items[0].id;
  drop(f,old);
  const fresh=f.add(text);
  const job=f.writer.enqueue('A',fresh);
  f.db.exec("CREATE TEMP TRIGGER stop_renewal BEFORE INSERT ON memory_write_records BEGIN SELECT RAISE(ABORT,'synthetic stop'); END");
  await assert.rejects(f.writer.execute('A',job),/synthetic stop/);
  f.db.exec('DROP TRIGGER stop_renewal');
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM memory_detached_receipts").get().n,0);
  assert.deepEqual(f.service.modelRows('A',f.records.A),[]);
  await f.writer.execute('A',job);
  await f.writer.execute('A',job);
  assert.deepEqual(f.service.modelRows('A',f.records.A).map(r=>r.id),[id]);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM memory_detached_receipts").get().n,1);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM memory_live_receipts").get().n,1);
});

for(const mode of ['stale','changed'])test('A role tool cannot reaffirm a removed or revised claim: '+mode,async t=>{
  const f=memoryFixture(t),content='Cedar clinic Thursday',old=f.add(content);
  const id=(await f.action({action:'save',message:old})).items[0].id;
  if(mode==='stale')drop(f,old);
  else await f.action({action:'edit',item:{id,title:'Updated',text:'Moved to Friday',category:2,date:'2026-12-15'}});
  const fresh=f.add(content);
  f.configure({organize:true});
  const proposed={title:content.slice(0,10),domain:'event',content};
  assert.deepEqual(await f.writer.rememberFromChat('A',fresh,fresh,proposed,()=>{}),{status:'unavailable'});
  assert.equal(f.records.A.length,1);
  assert.deepEqual(f.db.prepare('SELECT COUNT(*) AS n FROM memory_write_records').get().n,1);
});

for(const tools of [false,true])for(const retry of [false,true])
test('A renewed source cannot validate a pre-renewal request or correction, tools='+tools+' retry='+retry,async t=>{
  const f=memoryFixture(t),text='Cedar clinic Thursday',first=f.add(text);
  f.configure({organize:true});
  await f.action({action:'save',message:first});
  const original=await f.recall('Cedar clinic',{tools});
  assert.equal(original.injected.length,1);
  if(tools)assert.equal(original.tool.canCorrect(),true);
  original.verify();
  drop(f,first);
  assert.throws(original.verify);
  const fresh=f.add(text);
  if(retry){
    const job=f.writer.enqueue('A',fresh);
    f.db.exec("CREATE TEMP TRIGGER abort_first BEFORE INSERT ON memory_write_records BEGIN SELECT RAISE(ABORT,'resume'); END");
    await assert.rejects(f.writer.execute('A',job),/resume/);
    f.db.exec('DROP TRIGGER abort_first');
    await f.action({action:'retry',job});
  }else await f.action({action:'save',message:fresh});
  assert.throws(original.verify,e=>e.code==='memory_stale');
  const next=await f.recall('Cedar clinic',{tools});
  assert.equal(next.injected.length,1);
  next.verify();
});

for(const method of ['edit','corrects'])for(const query of [
  '明天面试之前做什么准备好？聚餐原来定在哪里？',
  '聚餐原来的地址是哪一个？明天面试之前要带什么？',
  'What should I bring to the interview? Where was the original dinner address?'
])test('An explicit request for one historical fact does not authorize the other topic: '+method+' '+query,async t=>{
  const f=memoryFixture(t);
  for(const [subject,old,current] of [
    ['面试 interview','Historic Lane','New Road'],['聚餐 dinner','Earlier Park','Bridge Street']
  ]){
    const row=f.remember(subject+' 地址 address '+old);
    const content=subject+' 地址 address '+current;
    if(method==='edit')await f.action({action:'edit',item:{id:row.id,title:subject,category:2,date:'',text:content}});
    else await f.action({action:'connect',source:f.remember(content).id,target:row.id,type:'corrects',description:'',weight:1});
  }
  f.configure({budget:4000,count:6});
  const answer=await f.recall(query);
  assert.match(answer.text,/Earlier Park/);
  assert.match(answer.text,/Bridge Street/);
  assert.doesNotMatch(answer.text,/Historic Lane/);
});

for(const fault of ['finish','release','direct','control'])for(const tools of [false,true])
test('Receipt renewal invalidates prior turns at commit even on '+fault+', tools='+tools,async t=>{
  const f=memoryFixture(t),text='Cedar clinic Thursday',first=f.add(text);
  f.configure({organize:true});
  const bucket=(await f.action({action:'save',message:first})).items[0].id;
  const original=await f.recall('Cedar clinic',{tools});
  const ref=original.text.match(/"ref":"([^"]+)"/)?.[1];
  if(tools)assert.ok(ref);
  original.verify();
  const other=f.service.revision('B');
  drop(f,first);
  assert.throws(original.verify,e=>e.code==='memory_stale');
  const fresh=f.add(text);
  if(fault==='finish'){
    f.db.exec(`CREATE TEMP TRIGGER fail_finish BEFORE UPDATE OF state ON memory_jobs
      WHEN NEW.mode='manual' AND NEW.state='done' AND EXISTS (
        SELECT 1 FROM memory_write_records WHERE role_id=NEW.role_id AND job=NEW.id)
      BEGIN SELECT RAISE(ABORT,'synthetic finish failure'); END`);
    await assert.rejects(f.action({action:'save',message:fresh}),/synthetic finish failure/);
    f.db.exec('DROP TRIGGER fail_finish');
    const job=f.db.prepare("SELECT id FROM memory_jobs WHERE role_id='A' AND state='failed'").get().id;
    assert.throws(original.verify,e=>e.code==='memory_stale');
    assert.deepEqual(f.service.modelRows('A',f.records.A),[]);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM memory_detached_receipts').get().n,0);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM memory_write_records WHERE job=?').get(job).n,0);
    await f.action({action:'retry',job});
  }else if(fault==='release'){
    const run=f.writer.manager.run;
    f.writer.manager.run=async(...args)=>{
      await run(...args);
      throw Error('synthetic error after commit');
    };
    await assert.rejects(f.action({action:'save',message:fresh}),/synthetic error after commit/);
    f.writer.manager.run=run;
  }else if(fault==='direct'){
    const job=f.writer.enqueue('A',fresh);
    await f.writer.execute('A',job);
  }else await f.action({action:'save',message:fresh});
  assert.equal(f.service.revision('B'),other);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM memory_detached_receipts').get().n,1);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM memory_jobs WHERE mode='manual' AND state='done'").get().n,2);
  assert.deepEqual(f.service.modelRows('A',f.records.A).map(b=>b.id),[bucket]);
  if(tools){
    await assert.rejects(original.tool.use({name:'update_character_memory',callId:crypto.randomUUID(),
      arguments:{ref,title:'Changed',content:'Cedar clinic Friday'}},AbortSignal.timeout(2000)),e=>e.code==='memory_stale');
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM memory_versions').get().n,0);
    assert.equal(f.records.A[0].content,text);
  }
  assert.throws(original.verify,e=>e.code==='memory_stale');
  const current=await f.recall('Cedar clinic',{tools});
  current.verify();
  if(tools)assert.ok(current.tool.canCorrect());
  drop(f,fresh);
  assert.throws(current.verify,e=>e.code==='memory_stale');
});

for(const method of ['edit','corrects'])for(const [kind,queries] of Object.entries({
  one:['原来定的面试地点是哪？','我们原来定的面试地点是哪？','你还记得我们面试之前的地址吗？',
    '请帮我回顾一下面试的变化','原先约在什么地方面试？','咱们公司面试原来的地址是哪里？',
    'Where was our original interview address?', 'When did we originally schedule the interview?'],
  both:['我们面试原来定在哪？那体检原来定在哪里？','What was the previous interview address? Where was the original checkup?'],
  neither:['我明天面试前会回顾笔记。','明天的面试前我准备回顾一下我们讨论的任务。','我回顾了一下面试的变化。','我们会在面试前查看历史版本。',
    '我明天去面试，顺便回顾笔记。','我们的地址原来定在哪？','我们原来定的地点是哪？',
    '面试原本是件好事。','I remember the original interview address.','I will recall the previous interview notes.',
    'What was our original address?', 'When did we originally schedule it?']
}))test('Historical recall needs a requested subject, '+method+' '+kind,async t=>{
  const f=memoryFixture(t);
  for(const [topic,old,current] of [
    ['面试 interview','CedarLane','MapleRoad'],['体检 checkup','BeechLane','OakRoad']
  ]){
    const item=location=>'我们公司 '+topic+' 地点 地址 our scheduled address '+location;
    const row=f.remember(item(old));
    if(method==='edit')await f.action({action:'edit',item:{id:row.id,title:topic,text:item(current),category:2,date:''}});
    else await f.action(link(f.remember(item(current)).id,row.id));
  }
  f.configure({budget:5000,count:8});
  for(const q of queries){
    const result=await f.recall(q);
    assert.equal(result.text.includes('CedarLane'),kind!=='neither',q);
    assert.equal(result.text.includes('BeechLane'),kind==='both',q);
    if(kind!=='neither')assert.match(result.text,/MapleRoad/,q);
  }
});

for(const author of ['char','assistant'])for(const reason of ['revoked','deleted','replaced','declined','private'])
test('Automatic extraction excludes an echo of a restricted parent before counting: '+author+' '+reason,async t=>{
  const sent=[];
  const f=memoryFixture(t,{extractor:{async extract(rows){sent.push(...rows.map(m=>m.id));return []}}});
  f.configure({organize:true,review:false,write:true});
  const source=f.add(reason==='declined'?'这句别记，我想去蓝山。':reason==='private'?
    'Don’t tell anyone about my hospital appointment.':'Cedar appointment',{hours:200});
  if(reason==='revoked')drop(f,source);
  if(reason==='deleted')f.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(source);
  if(reason==='replaced')f.db.prepare('UPDATE messages SET replaced_by_attempt=? WHERE id=?').run(crypto.randomUUID(),source);
  const echo=f.add('Cedar reply',{author,turn:source});
  const unrelated=f.add('Other outing',{author});
  const separate=f.add('Separate question',{role:'B',author,turn:source});
  assert.deepEqual(f.writer.pending('A').map(m=>m.id),[unrelated]);
  assert.equal(f.writer.pending('A',true)[0].total,1);
  assert.deepEqual(f.writer.pending('B').map(m=>m.id),[separate]);
  await f.action({action:'run'});
  assert.deepEqual(sent,[unrelated]);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM memory_source_map WHERE message=?').get(echo).n,0);
});

for(const point of ['queued','extracting','review','retry','written','history','manual','control'])
test('An automatic reply cannot outlive the user statement it repeats: '+point,async t=>{
  let calls=0;
  const text='Cedar clinic Thursday';
  const f=memoryFixture(t,{extractor:{async extract(rows){
    calls++;
    assert.deepEqual(rows.map(m=>m.id),[echo]);
    if(point==='extracting')drop(f,source);
    if(point==='retry'&&calls===1)throw Error('synthetic failure');
    return [note(text,echo)];
  }}});
  f.configure({organize:true,review:point==='review',write:true});
  const source=f.add('Appointment at Cedar');
  // Its own user line was already processed in a different scheduling window.
  f.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A','prior','auto','done',0)").run();
  f.db.prepare("INSERT INTO memory_source_map VALUES('A','prior',?,1)").run(source);
  const echo=f.add(text,{author:'char',turn:source});
  const job=f.writer.enqueue('A',point==='manual'?echo:undefined);
  assert.ok(job);
  if(point==='review')await f.writer.execute('A',job);
  if(point==='retry')await assert.rejects(f.writer.execute('A',job),/synthetic failure/);
  if(['queued','extracting','review','retry'].includes(point)){
    if(point!=='extracting')drop(f,source);
    await assert.rejects(f.writer.execute('A',job,point==='review'));
    assert.equal(f.db.prepare('SELECT state FROM memory_jobs WHERE id=?').get(job).state,'cancelled');
    assert.equal(calls,point==='queued'?0:1);
    assert.equal(f.records.A.length,0);
    assert.deepEqual(f.writer.pending('A'),[]);
    return;
  }
  await f.writer.execute('A',job);
  if(point==='history')f.db.prepare("UPDATE memory_jobs SET mode='history' WHERE id=?").run(job);
  const live=await f.recall('Cedar clinic',{tools:true});
  assert.equal(live.injected.length,1);
  live.verify();
  if(point!=='control')drop(f,source);
  const visible=['manual','control'].includes(point);
  if(visible)live.verify();
  else assert.throws(live.verify,e=>e.code==='memory_stale');
  assert.equal(f.service.modelRows('A',f.records.A).length,Number(visible));
  assert.equal((await f.action({action:'exportMemories'})).memories.length,Number(visible));
  assert.equal((await f.recall('Cedar clinic')).injected.length,Number(visible));
  assert.equal(f.records.A.length,1);
});

for(const [message,allowed] of [
  ['I work at a private school.',true],['We had a private interview at Cedar Clinic.',true],
  ['保密，我想换份工作。',false],['Keep this private. I am changing jobs.',false],
  ['This is private. I am changing jobs.',false],['Private: I am changing jobs.',false],
  ['我喜欢红茶，别忘了记录。',true],['Please do not tell anyone about the trip.',false]
])test('Automatic recording distinguishes a privacy request from an ordinary description: '+message,t=>{
  const f=memoryFixture(t);
  const user=f.add(message);
  const echo=f.add('Synthetic response',{turn:user,author:'char'});
  assert.deepEqual(f.writer.pending('A').map(r=>r.id),allowed?[user,echo]:[]);
  assert.equal(f.writer.pending('A',true)[0].total,allowed?2:0);
  assert.equal(f.writer.source('A',user).text,message);
});

// The two questions share one request verb or question mark, not one date.
for(const method of ['edit','corrects'])for(const [old,query] of [
  ['interview','面试原来的地点和体检现在的地点分别在哪？'],
  ['interview','体检现在的地点和面试原来的地点分别在哪？'],
  ['interview','面试原先的地址与体检目前的地址是什么？'],
  ['interview','请告诉我原定的面试地点以及最新的体检地点。'],
  ['interview','面试原来的地点和体检地点分别在哪？'],
  ['interview','现在的体检地址、原来的面试地址分别是什么？'],
  ['interview','请查看入职面试的历史版本'],
  ['interview','请查一下入职面试的历史版本'],
  ['interview','可以帮我查看一下入职面试的修改记录吗？'],
  ['interview','请查询入职面试的历史版本和体检当前的地点。'],
  ['interview','What was the original interview address and the current checkup address?'],
  ['interview','Show me the current checkup address and the previous interview address.'],
  ['checkup','面试的现地址和体检原先的地址分别是什么？'],
  ['checkup','面试最新的地址和体检之前的地址是哪两个？'],
  ['checkup','What are the current interview address and the original checkup address?'],
  ['checkup','面试之前要做哪些准备和体检原来的地点是哪？'],
  ['checkup','面试准备和体检原来的地点分别是什么？'],
  ['both','面试原先的地点和体检原来的地点分别在哪？'],
  ['both','面试和体检原来的地址分别在哪？'],
  ['both','请查看面试和体检的历史版本。'],
  ['both','请帮我查看原来定的面试和体检地点。'],
  ['both','What were the original interview and checkup addresses?'],
  ['neither','我们会在面试前查看历史版本。'],
  ['neither','我明天查看入职面试的历史版本。'],
  ['neither','明天面试前准备查看历史版本吗？'],
  ['neither','请查看面试之前的准备事项。'],
  ['neither','请查询面试之前需要做什么？'],
  ['neither','帮我查一下面试之前要带什么？'],
  ['neither','请查看明天面试之前的交通情况。'],
  ['neither','请查看面试原来这么难的原因。'],
  ['neither','面试和体检现在分别在哪？'],
  ['neither','I will compare the previous interview address and the current checkup address.'],
  ['neither','请不要查看入职面试的历史版本。']
])test('Only the topic requesting an older version gets one: '+method+' '+query,async t=>{
  const f=memoryFixture(t);
  for(const [topic,before,after] of [
    ['入职面试 interview','CedarLane','MapleRoad'],['体检 checkup','BeechLane','OakRoad']
  ]){
    const item=location=>'我们公司 '+topic+' 地点 地址 our scheduled address '+location;
    const row=f.remember(item(before));
    if(method==='edit')await f.action({action:'edit',item:{id:row.id,title:topic,text:item(after),category:2,date:''}});
    else await f.action(link(f.remember(item(after)).id,row.id));
  }
  f.configure({budget:5000,count:8});
  const result=await f.recall(query);
  const earlier=old==='both'?['interview','checkup']:[old];
  assert.equal(result.text.includes('CedarLane'),earlier.includes('interview'),query);
  assert.equal(result.text.includes('BeechLane'),earlier.includes('checkup'),query);
  if(earlier.includes('interview'))assert.match(result.text,/MapleRoad/);
  if(earlier.includes('checkup'))assert.match(result.text,/OakRoad/);
  result.verify();
});

test('turn inspection follows the recorded correction and stops at revoked permissions or evidence',async t=>{
  const f=memoryFixture(t);
  const old=f.remember('面试原定周六',{sources:[f.add('面试原定周六')]});
  const source=f.add('面试改到周日');
  const next=f.remember('面试改到周日',{sources:[source]});
  await f.action(link(next.id,old.id));
  const history=await f.recall('面试原来定在什么时候');
  assert.match(history.text,/周六/);
  const reply=f.add('Okay',{author:'char',turn:history.message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(history.attempt,reply);
  const inspect=async()=> (await f.action({action:'turn',message:reply})).items.map(item=>item.text);
  assert.deepEqual(await inspect(),['面试改到周日','面试原定周六']);
  f.configure({read:false});
  assert.deepEqual(await inspect(),[]);
  f.configure({read:true});
  drop(f,source);
  assert.deepEqual(await inspect(),[]);
});

test('turn inspection hides saved long-term text after read access is disabled',async t=>{
  const f=memoryFixture(t);
  f.remember('Cedar clinic on Friday');
  const turn=await f.recall('Cedar clinic');
  const reply=f.add('Okay',{author:'char',turn:turn.message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(turn.attempt,reply);
  const inspect=async()=> (await f.action({action:'turn',message:reply})).items;
  assert.equal((await inspect())[0]?.text,'Cedar clinic on Friday');
  f.configure({read:false});
  assert.deepEqual(await inspect(),[]);
});

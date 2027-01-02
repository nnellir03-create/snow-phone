import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {CloudEmbeddings} from '../dist/memory/cloud.js';

const weights={enabled:true,lexical:10,tags:0,links:.4,semantic:1,scale:'operit'};
const original='An amber vehicle rests in bay seven.';
const paraphrase='Where did I park the orange car?';
const literal='Where is the Cedar lantern?';
const main='The Cedar lantern hangs in the loft.';
async function fixture(t,{index=true,policy,hybrid=weights,embedding}={}){
  let approved=true,revision=1;
  const calls=[];
  const cloud=new CloudEmbeddings({
    snapshot:()=>({id:'demo',revision,protocol:'openai-compatible',key:'synthetic',base:'https://example.test/v1/'}),
    read:()=>({revision}),isApproved:()=>approved
  },async(_url,req)=>{
    assert.ok(req.beforeSend());
    const {input}=JSON.parse(req.body);
    calls.push(input);
    if(input[0].startsWith('query: '))await f.before?.(req);
    assert.ok(req.beforeSend());
    return Response.json({data:input.map((text,index)=>({index,embedding:embedding?embedding(text):
      text.includes('vehicle')||text.includes('orange')?[1,0,0]:
      text.includes('lantern')?[0,1,0]:[0,0,1]}))});
  });
  const f=memoryFixture(t,{account:true,cloud});
  f.configure({read:true,retrieve:true,automaticRecall:true,...hybrid&&{hybrid},...policy&&{vectorPolicy:policy}});
  const add=async(content,title='Trip',tags=[])=>{
    const request=randomUUID();
    await f.action({action:'writeNote',request,title,content,category:3,folder:'',tags});
    return 'material-'+request;
  };
  const id=await add(original,'Vehicle'),second=await add(main,'Cedar lantern');
  const {spaces:{space,schedule,provider}}=await f.action({action:'view'});
  await f.action({action:'spacePolicy',space,revision:schedule.revision,embedding:{model:'demo',dimensions:3,provider:provider.provider}});
  if(index)await f.action({action:'indexBatch'});
  calls.length=0;
  const search=async(query,signal=AbortSignal.timeout(5000))=>{
    let trace;
    const rows=await f.service.searchSpace('A',query,()=>{},'automatic',undefined,undefined,{signal,trace:result=>trace=result});
    return {rows:rows.map(r=>r.content),trace};
  };
  return Object.assign(f,{id,second,add,calls,search,revoke:()=>{approved=false;revision++}});
}

test('Eleven cross-year matches survive a factual question without a semantic winner',async t=>{
  const f=await fixture(t,{index:false,embedding:text=>text.startsWith('query: ')?[1,0,0]:[0,1,0]});
  const notes=Array.from({length:11},(_,i)=>String(2010+i)+' 年的海边旅行，我们在海边看日落。');
  for(const note of notes)await f.add(note);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const query='回忆一下，海边旅行是哪一年？';
  const {rows,trace}=await f.search(query);
  assert.equal(trace.hits.lexical,11);
  assert.equal(trace.semantic,'ready');
  assert.equal(trace.hits.semantic,0);
  assert.deepEqual(rows.sort(),notes.sort());
  assert.equal(trace.filtered,0);
  assert.deepEqual(f.calls,[['query: '+query]]);
});

test('Smart automatic search sends one whole query only for informative weak or empty local results',async t=>{
  const f=await fixture(t);
  assert.deepEqual((await f.search(literal)).rows,[main]);
  assert.deepEqual((await f.search('Hello there!')).rows,[]);
  assert.deepEqual((await f.search('Keep this private. '+paraphrase)).rows,[]);
  assert.deepEqual((await f.search('Do not search my memories. '+paraphrase)).rows,[]);
  assert.deepEqual(f.calls,[]);
  const found=await f.search(paraphrase);
  assert.deepEqual(found.rows,[original]);
  assert.deepEqual(f.calls,[['query: '+paraphrase]]);
  assert.equal(found.trace.semantic,'ready');
  assert.equal(found.trace.vectorReady,2);
  assert.ok(found.trace.contributions.get(f.id).semantic>0);
  assert.equal(found.trace.hits.semantic,1);
  f.revoke();
  assert.throws(found.trace.verify);
});

for(const [query,answer,rival] of [
  ['Where is the yellow ski helmet?','The yellow ski helmet is in locker 4.','The red ski helmet is under the porch.'],
  ['紫色的帆布手提袋放在哪里？','紫色的帆布手提袋放在柜子里。','红色的帆布手提袋放在窗台上。']
]){
  test('A relationship cannot override a distinguishing qualifier • '+query,async t=>{
    const f=await fixture(t,{policy:'always'});
    const source=await f.add(answer),target=await f.add(rival);
    assert.deepEqual((await f.search(query)).rows,[answer]);
    await f.action({action:'spaceLink',space:'private:A',source,target,remove:false,type:'related',weight:1});
    assert.deepEqual((await f.search(query)).rows,[answer]);
  });
}

test('Automatic graph expansion uses one authorized hop without lexical overlap',async t=>{
  const f=await fixture(t);
  const third=await f.add('A brass key opens the east gate.');
  const link=(source,target)=>f.action({action:'spaceLink',space:'private:A',source,target,remove:false,type:'related',weight:1});
  await link(f.second,f.id);await link(f.id,third);
  const result=await f.search(literal);
  assert.deepEqual(result.rows,[main,original]);
  assert.ok(result.trace.contributions.get(f.id).links>0);
  assert.equal(result.trace.hits.links,1);
  assert.deepEqual(f.calls,[]);
  f.configure({structure:false});
  assert.throws(result.trace.verify);
  assert.deepEqual((await f.search(literal)).rows,[main]);
});

test('A missing automatic index never rebuilds or uploads a passage',async t=>{
  const f=await fixture(t,{index:false});
  const result=await f.search(paraphrase);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(result.rows,[]);
  assert.equal(result.trace.reason,'unindexed');
});

for(const [label,settings,query,expected,requests,reason] of [
  ['off',{policy:'off'},paraphrase,[],0,'off'],
  ['forced',{policy:'always'},literal,[main],1,'always'],
  ['zero semantic',{policy:'always',hybrid:{...weights,semantic:0}},literal,[main],0,'disabled'],
  ['hybrid off',{policy:'always',hybrid:{...weights,enabled:false}},literal,[main],0,'disabled'],
  ['implicit semantic weight',{hybrid:null},paraphrase,[original],1,'no_match'],
  ['weak local match',{},'Where is the orange vehicle parked?',[original],1,'weak'],
  ['relevant negative preference',{},'I do not like the orange car.',[original],1,'no_match'],
  ['greeting',{policy:'always'},'Good morning!',[],0,'no_topic'],
  ['no semantic support',{},'Where is the invoice?',[],1,'no_match']
]){
  test('Automatic vector policy • '+label,async t=>{
    const f=await fixture(t,settings);
    const result=await f.search(query);
    assert.deepEqual(result.rows,expected);
    assert.equal(f.calls.length,requests);
    assert.equal(result.trace.reason,reason);
  });
}

for(const policy of ['smart','always','off'])test('A shared tag keeps both compatible episodes in the ranking • '+policy,async t=>{
  const f=await fixture(t,{policy,index:false,hybrid:{...weights,tags:1}});
  const notes=['海边旅行时我们一起看了晚霞。','海边旅行时我们一起捡了贝壳。'];
  for(const note of notes)await f.add(note,'旅行',['海边旅行']);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const query='海边旅行';
  const {rows,trace}=await f.search(query);
  assert.deepEqual(f.calls,policy==='off'?[]:[['query: '+query]]);
  assert.deepEqual(rows.sort(),notes.sort());
  assert.equal(trace.hits.lexical,2);
  assert.equal(trace.hits.tags,2);
  assert.equal(trace.hits.semantic,policy==='off'?0:2);
  assert.equal(trace.filtered,0);
});

test('Chinese recollections and questions both retain tied memories',async t=>{
  const f=await fixture(t,{index:false});
  const notes=['2022 年的海边旅行，我们一起看了日落。','2023 年的海边旅行，我们一起看了月亮。'];
  for(const note of notes)await f.add(note);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  for(const query of ['好怀念我们一起去海边旅行的日子啊','突然好怀念我们以前一起去海边的日子。','想起我们在海边的时光']){
    const {rows,trace}=await f.search(query);
    assert.deepEqual(f.calls.splice(0),[['query: '+query]]);
    assert.equal(trace.hits.semantic,2);
    assert.deepEqual(rows.sort(),notes.sort(),query);
  }
  for(const query of ['好怀念海边旅行的日子，准确日期是什么？','突然好怀念我们以前一起去海边的日子。告诉我当时的费用','海边旅行的具体日子']){
    assert.deepEqual((await f.search(query)).rows.sort(),notes.slice().sort(),query);
  }
});

for(const query of ['只查海边旅行','海边旅行，排除滑雪','only 海边旅行']){
  test('Scoped recall checks local conflicts without expanding or requesting vectors • '+query,async t=>{
    const f=await fixture(t,{policy:'always',index:false,hybrid:{...weights,tags:1}});
    const notes=['海边旅行时我们一起看了晚霞。','海边旅行时我们一起捡了贝壳。'];
    const source=await f.add(notes[0],'旅行',['海边旅行']);
    const target=await f.add(notes[1],'旅行',['海边旅行']);
    await f.action({action:'indexBatch'});
    f.calls.length=0;
    const clean=await f.search(query);
    assert.deepEqual(clean.rows.sort(),notes.sort());
    assert.equal(clean.trace.hits.links,0);
    assert.deepEqual(f.calls,[]);
    await f.action({action:'spaceLink',space:'private:A',source,target,remove:false,type:'conflict',weight:1});
    const blocked=await f.search(query);
    assert.deepEqual(blocked.rows,[]);
    assert.equal(blocked.trace.filtered,2);
    assert.equal(blocked.trace.hits.links,0);
    assert.deepEqual(f.calls,[]);
    assert.throws(clean.trace.verify);
  });
}

for(const partial of [false,true])test('Compatible lexical evidence survives weak semantic results • partial='+partial,async t=>{
  const f=await fixture(t,{index:false,embedding:text=>text.startsWith('query: ')?[1,0,0]:[0,1,0]});
  const notes=['Summer camp by the river.','Summer camp at the shore.'];
  await f.add(notes[0]);
  if(partial)await f.action({action:'indexBatch'});
  await f.add(notes[1]);
  if(!partial)await f.action({action:'indexBatch'});
  f.calls.length=0;
  const {trace,rows}=await f.search('I miss summer camp.');
  assert.equal(trace.semantic,partial?'partial':'ready');
  assert.equal(trace.hits.semantic,0);
  assert.deepEqual(rows.sort(),notes.sort());
});

for(const mode of ['orthogonal','near tie','off','conflict','late conflict'])test('Corroborated topic survives an inconclusive vector comparison • '+mode,async t=>{
  const f=await fixture(t,{index:false,policy:mode==='off'?'off':'smart',hybrid:{...weights,tags:5},
    embedding:text=>text.startsWith('query: ')?[1,0,0]:mode!=='near tie'?[0,1,0]:
      text.includes('雪松')?[.83,Math.sqrt(1-.83**2),0]:[.82,Math.sqrt(1-.82**2),0]});
  const first='滑雪时看见了雪松。',second='滑雪时我们带了热茶。';
  const source=await f.add(first,'雪山',['滑雪']),target=await f.add(second,'热茶',['滑雪']);
  await f.add('杂志刊登了滑雪广告。');
  const conflict=()=>f.action({action:'spaceLink',space:'private:A',source,target,remove:false,type:'conflict',weight:1});
  if(mode==='conflict')await conflict();
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const {rows,trace}=await f.search('聊聊滑雪吧。');
  assert.equal(trace.hits.lexical,3);
  assert.equal(trace.hits.tags,2);
  assert.equal(f.calls.length,mode==='off'?0:1);
  assert.deepEqual(rows.slice().sort(),mode==='conflict'?[]:[first,second].sort());
  assert.equal(trace.filtered,mode==='conflict'?3:1);
  if(mode==='near tie'){
    assert.equal(rows[0],first);
    assert.equal(trace.hits.semantic,2);
    f.revoke();
    assert.throws(trace.verify);
  }
  if(mode==='late conflict'){
    await conflict();
    assert.throws(trace.verify);
  }
});

test('A low semantic score ranks compatible episodes without dropping the other local match',async t=>{
  const f=await fixture(t,{index:false,embedding:text=>text.startsWith('query: ')?[1,0,0]:
    text.includes('river')?[.6,.8,0]:[0,1,0]});
  const notes=['Summer camp by the river.','Summer camp at the shore.'];
  for(const note of notes)await f.add(note);
  await f.action({action:'indexBatch'});
  const {rows,trace}=await f.search('I miss summer camp.');
  assert.deepEqual(rows,notes);
  assert.equal(trace.hits.semantic,1);
  assert.equal(trace.filtered,0);
});

test('A near tie triggers an extra check and the winner is not padded with weak lexical rows',async t=>{
  const f=await fixture(t);
  await f.add('A duplicate color orange scarf rests on the table.');
  await f.add('Another orange outfit is in the trunk.');
  const found=await f.search('Where is the orange car?');
  assert.deepEqual(f.calls,[['query: Where is the orange car?']]);
  assert.equal(found.trace.reason,'ambiguous');
  assert.deepEqual(found.rows,[original]);
  assert.equal(found.trace.semantic,'partial');
  assert.equal(found.trace.hits.lexical,2);
  assert.equal(found.trace.filtered,2);
  assert.deepEqual([...found.trace.contributions.keys()],[f.id]);
});

test('A temporal particle following the noun does not veto an exact Chinese match',async t=>{
  const f=await fixture(t);
  const content='我的猫大麦一听见吸尘器就钻进床底。';
  await f.add(content);
  assert.deepEqual((await f.search('我的猫大麦听见吸尘器时有什么反应？')).rows,[content]);
  assert.equal(f.calls.length,0);
});

test('Automatic ranking reads the account material snapshot once before dispatch',async t=>{
  const f=await fixture(t);
  const sql=t.mock.method(f.db,'prepare');
  const {rows}=await f.search(paraphrase);
  assert.deepEqual(rows,[original]);
  const loads=sql.mock.calls.filter(({arguments:[query]})=>/SELECT \* FROM memory_entities WHERE space=/.test(query));
  assert.equal(loads.length,1);
});

for(const changed of [false,true])test('Tagged ranking revalidates only current evidence during other writes • '+changed,async t=>{
  const f=await fixture(t,{index:false,hybrid:{...weights,tags:1}});
  const id=await f.add('The summer camp choir sang at sunset.','Trip',['summer camp']);
  await f.action({action:'indexBatch'});
  f.before=()=>{
    if(changed)f.db.prepare("UPDATE memory_entities SET tags='[]' WHERE id=?").run(id);
    else f.db.exec('CREATE TEMP TABLE activity(n INTEGER); INSERT INTO activity VALUES(1)');
  };
  if(changed)await assert.rejects(f.search(paraphrase));
  else assert.deepEqual((await f.search(paraphrase)).rows,[original]);
});

test('Slow whole-turn semantic evidence survives the former 500 ms cutoff',async t=>{
  const f=await fixture(t,{index:false,hybrid:{...weights,tags:1}});
  const answer='The summer camp choir sang at sunset.';
  await f.add(answer,'Trip',['summer camp']);
  for(let i=0;i<10;i++)await f.add('The summer camp lantern workshop in '+(2001+i)+'.','Trip',i<2?['summer camp']:[]);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  f.before=()=>new Promise(resolve=>setTimeout(resolve,650));
  const query='I miss those summer camp evenings.';
  const {rows,trace}=await f.search(query);
  assert.deepEqual(f.calls,[['query: '+query]]);
  assert.equal(trace.hits.lexical,11);
  assert.equal(trace.hits.tags,3);
  assert.equal(trace.semantic,'ready');
  assert.deepEqual(rows,[answer]);
});

for(const mode of ['failed','timeout','cancel','changed','revoked']){
  test('Semantic query safety • '+mode,async t=>{
    const f=await fixture(t,{policy:'always'});
    const controller=new AbortController();
    let allowed;
    f.before=async req=>{
      if(mode==='timeout')await new Promise(resolve=>req.signal.addEventListener('abort',resolve,{once:true}));
      if(mode==='failed')throw Error('synthetic provider failure');
      if(mode==='cancel')controller.abort();
      if(mode==='changed')f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.version',2) WHERE id=?").run(f.second);
      if(mode==='revoked')f.configure({automaticRecall:false});
      allowed=req.beforeSend();
    };
    if(mode==='failed'||mode==='timeout'){
      const result=await f.search(literal,controller.signal);
      assert.deepEqual(result.rows,[main]);
      assert.equal(result.trace.reason,mode);
    }else{
      await assert.rejects(f.search(literal,controller.signal));
      assert.equal(allowed,false);
    }
    assert.equal(f.calls.length,1);
  });
}

test('A graph neighbor is excluded for a different speaker and trace rechecks its edge',async t=>{
  const f=await fixture(t);
  const third=await f.add('Alice always keeps the spare key under the door.');
  const edge=(target,remove=false)=>f.action({action:'spaceLink',space:'private:A',source:f.second,target,remove,type:'related',weight:1});
  await edge(f.id);await edge(third);
  const result=await f.search('Can I bring the Cedar lantern?');
  assert.deepEqual(result.rows,[main,original]);
  await edge(f.id,true);
  assert.throws(result.trace.verify);
});

test('Rank both owners or days unless the question specifies one',async t=>{
  const f=await fixture(t,{policy:'off'});
  const records=['妈妈的读书会地点是西厅。','爸爸的读书会地点是东厅。','周二小提琴排练在南门。','周三小提琴排练在北门。'];
  for(const r of records)await f.add(r);
  for(const [question,expected] of [['读书会地点在哪儿？',records.slice(0,2)],['妈妈的读书会地点在哪儿？',[records[0]]],
    ['小提琴排练在哪儿？',records.slice(2)],['星期三小提琴排练在哪儿？',[records[3]]],['星期四小提琴排练在哪儿？',[]]]){
    assert.deepEqual((await f.search(question)).rows.sort(),expected.sort(),question);
  }
});

test('A classifier followed by a noun does not force an unrelated person constraint',async t=>{
  const f=await fixture(t);
  await f.search('晚上来杯乌龙会不会影响入睡？');
  assert.equal(f.calls.length,1);
});

test('Generic overlap alone is not a positive match',async t=>{
  const f=await fixture(t);
  await f.add('睡前喝浓茶会让我整晚失眠。');
  await f.add('I unwind by playing the cello after work.');
  for(const query of ['公路旅行坐客运会让我反胃吗？','How do I usually get to work?']){
    assert.deepEqual((await f.search(query)).rows,[]);
  }
});

for(const [name,first,second,query,qualified] of [
  ['year','The 2024 festival starts in May.','The 2025 festival starts in July near the lantern display.',
    'When does the festival start?','When does the 2024 festival start?'],
  ['compound noun','The leather travel pass is in the desk.','The cotton travel pass is under the lantern.',
    'Where is the travel pass?','Where is the leather travel pass?'],
  ['Chinese compound','蓝色的瑜伽训练背包放在卧室。','白色的瑜伽训练背包放在客厅的 lantern 旁。',
    '瑜伽训练背包放在哪儿？','蓝色的瑜伽训练背包放在哪儿？']
]){
  test('Rank competing records by vector evidence and respect explicit qualifiers • '+name,async t=>{
    const f=await fixture(t,{index:false});
    await f.add(first,'A');await f.add(second,'B');
    await f.action({action:'indexBatch'});
    f.calls.length=0;
    const result=await f.search(query);
    assert.deepEqual(result.rows,[first]);
    assert.equal(result.trace.reason,'ambiguous');
    assert.deepEqual(f.calls,[['query: '+query]]);
    assert.equal(result.trace.hits.lexical,2);
    assert.equal(result.trace.filtered,1);
    assert.deepEqual((await f.search(qualified)).rows,[first]);
  });
}

test('An excluded term cannot re-enter through an exact title, link or forced vector query',async t=>{
  const f=await fixture(t,{policy:'always'});
  const hidden='The Cedar lantern was inspected beside the bridge.';
  const id=await f.add(hidden,'Cedar lantern');
  await f.action({action:'spaceLink',space:'private:A',source:f.second,target:id,remove:false,type:'related',weight:1});
  const {rows,trace}=await f.search('Where is the Cedar lantern? Exclude the bridge.');
  assert.deepEqual(rows,[main]);
  assert.equal(trace.hits.links,0);
  assert.equal(trace.hits.semantic,0);
  assert.deepEqual(f.calls,[]);
});

for(const policy of ['smart','always'])test('A shared topic across twelve episodes uses the whole turn to resolve a narrative tie • '+policy,async t=>{
  const f=await fixture(t,{index:false,policy});
  const query='I miss those summer camp evenings.';
  const answer='The summer camp choir sang at sunset.';
  await f.add(answer);
  for(let i=0;i<11;i++)await f.add('The summer camp lantern workshop in '+(2001+i)+'.');
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const {rows,trace}=await f.search(query);
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.calls,[['query: '+query]]);
  assert.deepEqual(rows,[answer]);
  assert.equal(trace.hits.lexical,12);
  assert.equal(trace.filtered,11);
  assert.equal(trace.hits.semantic,1);
  assert.equal(trace.semantic,'ready');
});

for(const mode of ['related','conflict','tie','off','missing','failure','revoked','specific']){
  test('Chinese recollections keep evidence and vector boundaries • '+mode,async t=>{
    const f=await fixture(t,{index:false,policy:mode==='off'?'off':'smart'});
    const first='2022 年的海边旅行，我们一起看了日落。';
    const second='2023 年的海边旅行，我们一起看了'+(mode==='tie'?'月亮':'lantern')+'。';
    const source=await f.add(first),target=await f.add(second);
    const link=type=>f.action({action:'spaceLink',space:'private:A',source,target,remove:false,type,weight:1});
    if(mode==='related'||mode==='conflict')await link(mode);
    if(mode!=='missing')await f.action({action:'indexBatch'});
    f.calls.length=0;
    if(mode==='failure')f.before=()=>{throw Error('synthetic failure')};
    if(mode==='revoked')f.before=()=>f.configure({automaticRecall:false});
    const query=mode==='specific'?'回忆一下，海边旅行是哪一年？':'又想起那些海边旅行的日子。';
    if(mode==='revoked'){await assert.rejects(f.search(query));return}
    const {rows,trace}=await f.search(query);
    assert.equal(f.calls.length,['off','missing'].includes(mode)?0:1);
    const expected=['related','tie','off','missing','failure'].includes(mode)?[first,second]:mode==='specific'?[first]:[];
    assert.deepEqual(rows.sort(),expected.sort());
    if(mode==='tie')assert.equal(trace.hits.semantic,2);
    if(mode==='related'){
      assert.equal(trace.hits.links,1);
      await link('conflict');
      assert.throws(trace.verify);
    }
  });
}

for(const policy of ['smart','always'])test('Factual follow-ups retain the highest ranked original evidence • '+policy,async t=>{
  const f=await fixture(t,{index:false,policy});
  for(const line of ['The summer camp took place in Boston in 2021.','The summer camp took place near a lantern in 2022.',
    '2022 年的海边旅行，目的地是厦门。','2023 年的海边旅行，目的地是青岛，带着 lantern。'])await f.add(line);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  for(const query of ['I miss summer camp. What city was it in?','I miss summer camp. What was the venue?',
    '回忆一下，海边旅行的目的地是什么？','回忆一下海边旅行的目的地是什么','I miss summer camp, tell me the venue',
    '回忆一下海边旅行的确切年份','回忆一下海边旅行的准确目的地','Talk about the exact date of summer camp.',
    '讲讲海边旅行的日期','说说海边旅行的地址','Talk about the venue of summer camp.']){
    const result=await f.search(query);
    assert.deepEqual(result.rows,[query.includes('海边')?'2022 年的海边旅行，目的地是厦门。':
      'The summer camp took place in Boston in 2021.'],query);
    assert.equal(result.trace.reason,policy==='always'?'always':'ambiguous',query);
    assert.deepEqual(f.calls.splice(0),[['query: '+query]]);
  }
});

for(const [query,topic] of [
  ['I was just thinking about summer camp.','summer camp'],
  ['I was thinking of summer camp.','summer camp'],
  ['I remember summer camp fondly.','summer camp'],
  ['Summer camp was so much fun.','summer camp'],
  ['Remember our summer camp?','summer camp'],
  ['I miss summer camp. We had so much fun.','summer camp'],
  ['海边旅行真的好开心啊。','海边旅行'],
  ['还记得那次海边旅行吗？','海边旅行'],
  ['突然又想起海边旅行了，真开心。','海边旅行'],
  ['我们那次海边旅行真的好好玩。','海边旅行'],
  ['你还记得我们那次海边旅行吗？','海边旅行'],
  ['Those summer camp evenings still make me smile.','summer camp'],
  ['Do you remember our summer camp evenings?','summer camp'],
  ['说起海边旅行，我现在还觉得很开心。','海边旅行'],
  ['你还记得海边旅行吗？','海边旅行']
])test('Conversational topic ties use semantic evidence across dates • '+query,async t=>{
  const f=await fixture(t,{index:false});
  const answer='2021 '+topic+' — sunset.';
  await f.add(answer);
  for(let i=0;i<29;i++)await f.add((1980+i)+' '+topic+' — lantern.');
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const {rows,trace}=await f.search(query);
  assert.deepEqual(f.calls,[['query: '+query]]);
  assert.equal(trace.hits.lexical,30);
  assert.equal(trace.hits.semantic,1);
  assert.deepEqual(rows,[answer]);
});

for(const policy of ['smart','always'])test('Tag-only matches cannot veto a supported topic • '+policy,async t=>{
  const f=await fixture(t,{index:false,policy,hybrid:{...weights,tags:10}});
  const first='2021 summer camp sunset.';
  await f.add(first);
  for(let i=1;i<33;i++)await f.add((1980+i)+(i<30?' summer camp':' outing')+' lantern.','Trip',i>=29?['summer camp']:[]);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const query='Do you remember our summer camp?';
  const {trace,rows}=await f.search(query);
  assert.equal(trace.hits.lexical,30);
  assert.equal(trace.hits.tags,4);
  assert.deepEqual(f.calls,[['query: '+query]]);
  assert.deepEqual(rows,[first]);
  assert.equal(trace.filtered,32);
});

test('A shared single-word tag identifies a topic across unrelated titles and dates',async t=>{
  const f=await fixture(t,{index:false,hybrid:{...weights,tags:10}});
  await f.add('2022 sunset.','A',['kayaking']);
  await f.add('2023 lantern.','B',['kayaking']);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const {rows,trace}=await f.search('Kayaking was so much fun.');
  assert.deepEqual(rows,['2022 sunset.']);
  assert.equal(trace.hits.tags,2);
  assert.equal(f.calls.length,1);
  assert.deepEqual((await f.search('kayaking')).rows,['2022 sunset.']);
  assert.deepEqual(f.calls,[['query: Kayaking was so much fun.'],['query: kayaking']]);
});

test('Independent strong matches can support the same topic without padding the result',async t=>{
  const f=await fixture(t,{index:false,embedding:text=>text.includes('lantern')?[0,1,0]:
    text.includes('sunrise')?[0.98,Math.sqrt(1-0.98**2),0]:[1,0,0]});
  const notes=['2021 winter market sunset.','2022 winter market sunrise.'];
  for(const note of [...notes,'2023 winter market lantern.'])await f.add(note);
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  const {rows,trace}=await f.search('Winter market was magical.');
  assert.equal(f.calls.length,1);
  assert.deepEqual(rows,notes);
  assert.equal(trace.hits.semantic,2);
});

test('A topic and a factual question use the same ranked evidence when candidates exist',async t=>{
  const f=await fixture(t,{index:false});
  for(const topic of ['summer camp','海边旅行']){
    await f.add('2021 '+topic+' — sunset.');
    await f.add('2022 '+topic+' — lantern.');
  }
  await f.action({action:'indexBatch'});
  f.calls.length=0;
  for(const topic of ['summer camp','海边旅行']){
    assert.deepEqual((await f.search(topic)).rows,['2021 '+topic+' — sunset.']);
    assert.deepEqual(f.calls.splice(0),[['query: '+topic]]);
  }
  for(const query of ['Do you remember the date of summer camp?',
    '你还记得海边旅行的日期吗？','Those summer camp evenings, which city was it?','说起海边旅行，地点在哪儿？']){
    const {rows,trace}=await f.search(query);
    const noCandidate=query==='你还记得海边旅行的日期吗？';
    const topic=query.includes('海边')?'海边旅行':'summer camp';
    assert.deepEqual(rows,noCandidate?[]:['2021 '+topic+' — sunset.'],query);
    assert.equal(trace.reason,noCandidate?'empty':'ambiguous');
    assert.deepEqual(f.calls.splice(0),noCandidate?[]:[['query: '+query]]);
  }
});

for(const query of ['I need the summer camp date please.','I need the summer camp start date.',
  'I forgot our summer camp fee again.','Please give me the summer camp address now.','我想查海边旅行出发日期。',
  'I need the summer camp date.','Please give me the summer camp address.',
  'I forgot our summer camp fee.','我想查海边旅行日期。','帮我查一下海边旅行费用。',
  'Do you remember the cost of summer camp?','Do you remember the month of summer camp?',
  'I forgot the date of summer camp.','我想查海边旅行的日期。','Do you remember our summer camp fee?',
  '你还记得海边旅行花了多少钱吗？','I miss summer camp, give me the fee.','我记不清海边旅行的费用了。']){
  test('Rank original evidence without inventing a missing factual qualifier • '+query,async t=>{
    const f=await fixture(t,{index:false});
    const topic=query.includes('海边')?'海边旅行':'summer camp';
    await f.add('2021 '+topic+' — sunset.');
    await f.add('2022 '+topic+' — lantern.');
    await f.action({action:'indexBatch'});
    f.calls.length=0;
    const {rows}=await f.search(query);
    assert.deepEqual(rows,['2021 '+topic+' — sunset.']);
    assert.deepEqual(f.calls,[['query: '+query]]);
  });
}

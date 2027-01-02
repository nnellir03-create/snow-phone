import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {ConfigRepository} from '../dist/b2/repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {declinesLookup,automaticMemoryBoundary} from '../dist/core/tool-selection.js';
import {exclusionFilter} from '../dist/memory/automatic.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {mock} from './sdk-provider.mjs';

const fact='A copper compass is tucked inside the Cedar lantern.';
const distractor='Cedar station opens at noon.';
const more='Maple bridge has red railings.';
const input='Could we bring the Cedar lantern along tomorrow?';

async function setup(t,mode=''){
  const embeddings=[];
  const encoder={version:'test-local',dimensions:2,async encode(inputs){
    embeddings.push(inputs);
    return inputs.map(()=>new Float32Array([1,0]));
  }};
  const f=memoryFixture(t,{account:true,...mode.startsWith('local-')&&{encoder}});
  f.configure({automaticRecall:true,read:true,retrieve:mode!=='disabled',budget:mode==='budget'?1:3500,count:mode==='limit'?1:8});
  for(const [role,content] of [['A',fact],['A',distractor],['A',more],['B','Cedar lantern foreign secret']]){
    const ref=f.service.bind('owner',randomUUID(),role,Date.now()+300000,1);
    await f.service.handle('owner',ref,{action:'writeNote',request:randomUUID(),title:'Places',category:3,content,folder:'',tags:[]});
  }
  const app=Fastify(),repo=new ConfigRepository(':memory:');
  t.after(async()=>{await app.close();repo.close()});
  const base='https://provider.example/v1/',protocol='openai-compatible';
  repo.approve(base,0);
  repo.activate(repo.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1),2);
  const packets=[];
  const transport=async(_,req)=>{
    if(mode==='revoked')f.configure({read:false});
    if(mode==='stale-tool'&&packets.length===1)
      f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.details.state','cancelled') WHERE json_extract(value,'$.content')=?").run(more);
    if(req.beforeSend&&!req.beforeSend())throw Error('blocked');
    packets.push(JSON.parse(Buffer.from(req.body)));
    const call=['merge','limit','workflow','advanced','stale-tool','local-regular','local-advanced'].includes(mode)&&packets.length===1;
    const name='recall_character_memory',args={query:'Cedar lantern|Maple',...(mode==='advanced'||mode==='local-advanced')&&{limit:5}};
    return new Response(mock(protocol,false,call,false,{id:'one',name:mode==='workflow'?'run_private_workflow':name,
      args:mode==='workflow'?{steps:[{id:'find',name,arguments:args}]}:args,text:JSON.stringify({reply:'Okay.'})}),
      {headers:{'content-type':'application/json'}});
  };
  registerPrivateChat(app,{authorize:()=> 'owner'},repo,transport,{},undefined,undefined,f.service,
    ...Array(15).fill(undefined),()=>true,undefined,undefined,undefined,f.repo.conversations,f.repo);
  const send=async(text,turnId=f.add(text,{hours:0,extra:{author:'user'}}))=>{
    const attemptId=randomUUID();
    const response=await app.inject({url:'/api/v1/b2/private-chat',method:'POST',payload:{
      turnId,attemptId,stream:false,memory:{...f.ref,message:turnId},context:{history:0},
      chatSource:{role:'A',id:turnId},input:{current:{id:turnId,text},history:[]}
    }});
    const bubble=()=>{
      const message=f.add('Okay.',{author:'char',turn:turnId,hours:0});
      f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(attemptId,message);
      return message;
    };
    return {response,turnId,attemptId,bubble};
  };
  return {...f,send,packets,embeddings,inspect:message=>f.action({action:'turn',message})};
}

test('Everyday preferences are not app lookup refusals, but a separate veto still wins',async t=>{
  for(const text of ['今天特别开心。','今天不想吃米饭。',"I don't like coffee."]){
    const f=await setup(t);
    const search=t.mock.method(f.service,'searchSpace');
    const first=await f.send(text);
    assert.equal((await f.inspect(first.bubble())).diagnostics.lookup,'ok',text);
    assert.equal(search.mock.callCount(),1);
    assert.equal(search.mock.calls[0].arguments[1],text);
    const refused=await f.send(text+' 别查我的记忆。');
    assert.equal((await f.inspect(refused.bubble())).reason,'privacy');
    assert.equal(search.mock.callCount(),1);
  }
});

test('Every authorized chat turn searches once, including a capability question, without bypassing privacy',async t=>{
  const f=await setup(t);
  const search=t.mock.method(f.service,'searchSpace');
  for(const text of [input,'你有哪些功能？','Hello there!',input]){
    const before=search.mock.callCount();
    const {response,bubble}=await f.send(text);
    assert.equal(response.statusCode,200,response.body);
    const receipt=await f.inspect(bubble());
    assert.equal(receipt.diagnostics.lookup,'ok',text);
    assert.equal(search.mock.callCount(),before+1,text);
    assert.equal(receipt.reason,text===input?undefined:'no_match');
  }
  const privateTurn=await f.send('Keep this private. '+input);
  assert.equal((await f.inspect(privateTurn.bubble())).reason,'privacy');
  assert.equal(search.mock.callCount(),4);
});

test('Cross-year evidence reaches the first chat request and its receipt within the item limit',async t=>{
  const f=await setup(t);
  const notes=Array.from({length:11},(_,i)=>String(2010+i)+' 年的海边旅行，我们在海边看日落。');
  for(const content of notes)await f.action({action:'writeNote',request:randomUUID(),title:'Trip',content,category:3,folder:'',tags:[]});
  const {response,bubble}=await f.send('回忆一下，海边旅行是哪一年？');
  assert.equal(response.statusCode,200,response.body);
  const receipt=await f.inspect(bubble());
  const sent=JSON.stringify(f.packets[0].messages);
  assert.equal(receipt.diagnostics.hits.lexical,11);
  assert.equal(receipt.diagnostics.adopted.lexical,8);
  assert.equal(receipt.diagnostics.count,3);
  assert.equal(receipt.items.length,8);
  assert.deepEqual(receipt.items.map(item=>item.text).sort(),notes.filter(note=>sent.includes(note)).sort());
  assert.doesNotMatch(sent,/foreign secret|Cedar station|Maple bridge/);
});

for(const mode of ['ordinary','unrelated','refusal','privacy','disabled','budget','revoked','merge','limit','timeout']){
  test('Opted-in account recall • '+mode,async t=>{
    const f=await setup(t,mode);
    const text={unrelated:'Could we bring the hiking boots along tomorrow?',refusal:'Do not search my memories. '+input,
      privacy:'Keep this private. '+input}[mode]??input;
    if(mode==='timeout')f.service.searchSpace=()=>new Promise(()=>{});
    const {response,bubble}=await f.send(text);
    if(mode==='revoked'){
      assert.notEqual(response.statusCode,200);
      assert.equal(f.packets.length,0);
      assert.equal(f.db.prepare('SELECT count(*) n FROM memory_recall_logs').get().n,0);
      return;
    }
    assert.equal(response.statusCode,200,response.body);
    const first=JSON.stringify(f.packets[0].messages);
    assert.doesNotMatch(first,/foreign secret|Cedar station|Maple bridge/);
    const id=bubble(),receipt=await f.inspect(id);
    if(!['ordinary','merge','limit'].includes(mode)){
      assert.ok(!first.includes(fact));
      assert.deepEqual(receipt.items,[]);
      if(mode==='timeout')assert.equal(receipt.reason,'timeout');
      return;
    }
    assert.ok(first.includes(fact),'automatic recall absent from the first provider request');
    assert.equal(receipt.items[0].text,fact);
    assert.equal(receipt.sources[0].version,1);
    assert.equal(receipt.sources[0].origin,'written');
    assert.deepEqual(await f.inspect(bubble()),receipt);
    if(mode==='ordinary')assert.equal(f.packets.length,1);
    else {
      const last=JSON.stringify(f.packets.at(-1).messages);
      assert.equal(last.split(fact).length,2);
      assert.equal(last.includes(more),mode==='merge');
      assert.equal(receipt.items.some(i=>i.text===more),mode==='merge');
    }
    f.configure({read:false});
    assert.deepEqual((await f.inspect(id)).items,[]);
  });
}

test('A final local workflow result never becomes evidence in the model receipt',async t=>{
  const f=await setup(t,'workflow');
  const r=await f.send(input);
  assert.equal(r.response.statusCode,200,r.response.body);
  assert.equal(f.packets.length,1);
  assert.ok(r.response.body.includes(more));
  assert.deepEqual((await f.inspect(r.bubble())).items.map(row=>row.text),[fact]);
});

test('Regeneration resolves the new attempt and never upgrades a historical receipt in place',async t=>{
  const f=await setup(t);
  const first=await f.send(input),old=first.bubble();
  assert.deepEqual((await f.inspect(old)).items.map(row=>row.text),[fact]);
  const updated='Cedar lantern now holds an ivory key.';
  const item=(await f.action({action:'view'})).items.find(row=>row.text===fact);
  await f.action({action:'reviseNote',space:'private:A',id:item.id,version:1,title:'Places',content:updated,category:3,tags:[],folder:''});
  assert.deepEqual((await f.inspect(old)).items,[]);
  const second=await f.send(input,first.turnId);
  assert.equal(second.response.statusCode,200,second.response.body);
  f.db.prepare('UPDATE messages SET replaced_by_attempt=? WHERE id=?').run(second.attemptId,old);
  const current=second.bubble(),receipt=await f.inspect(current);
  assert.equal((await f.inspect(old)).recorded,false);
  assert.deepEqual(receipt.items.map(row=>row.text),[updated]);
  assert.equal(receipt.sources[0].version,2);
  const last=JSON.stringify(f.packets.at(-1).messages);
  assert.ok(last.includes(updated)&&!last.includes(fact));
  const space=(await f.action({action:'spaceCreate',name:'Elsewhere'})).spaces.choices[0];
  await f.action({action:'spaceBind',target:space.id});
  assert.deepEqual((await f.inspect(current)).items,[]);
  const other=await f.send(input);
  assert.equal(other.response.statusCode,200,other.response.body);
  assert.ok(!JSON.stringify(f.packets.at(-1).messages).includes(updated));
});

test('Similar Chinese topics, topic changes, retired events and refusal',async t=>{
  const f=await setup(t);
  const facts=['青岚陶艺课的集合地点是南门','星河陶艺课的集合地点是北门','竹笛排练在西厅','竹笛排练在旧楼'];
  for(const content of facts){
    await f.action({action:'writeNote',request:randomUUID(),title:'日程',category:3,content,folder:'',tags:[]});
  }
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.details.state','cancelled') WHERE json_extract(value,'$.content')=?").run(facts[3]);
  for(const [text,expected] of [['青岚陶艺课在哪儿集合？',[facts[0]]],['星河陶艺课在哪儿集合？',[facts[1]]],
    ['竹笛排练去哪儿？',[facts[2]]],['西瓜好吃吗？',[]],['不要查记忆，青岚陶艺课在哪儿集合？',[]],['别记，竹笛排练地点呢？',[]]]){
    const r=await f.send(text);
    assert.equal(r.response.statusCode,200,r.response.body);
    const wire=JSON.stringify(f.packets.at(-1).messages);
    assert.deepEqual(facts.filter(content=>wire.includes(content)),expected,text);
    assert.deepEqual((await f.inspect(r.bubble())).items.map(row=>row.text),expected,text);
  }
});

test('Single Han noun and independent action root support a unique paraphrase only',async t=>{
  const f=await setup(t);
  const fact='我的猫大麦害怕吹风机。';
  const write=(title,content)=>f.action({action:'writeNote',request:randomUUID(),title,category:3,content,folder:'',tags:[]});
  await write('大麦',fact);
  await write('陶艺','青岚陶艺课的集合地点是南门');
  for(const [text,expected] of [['给大麦洗完澡能用吹风机吗？',[fact]],['给猫洗完澡怎么吹干？',[fact]],
    ['给狗洗完澡怎么吹干？',[]],['怎么给猫剪指甲？',[]],['星河陶艺课在哪儿集合？',[]]]){
    const r=await f.send(text);
    assert.equal(r.response.statusCode,200,r.response.body);
    assert.deepEqual((await f.inspect(r.bubble())).items.map(row=>row.text),expected,text);
  }
  await write('西柚','猫西柚很喜欢吹风机。');
  const r=await f.send('给猫洗完澡怎么吹干？');
  assert.deepEqual((await f.inspect(r.bubble())).items,[]);
});

test('Named subjects do not inherit an unrelated first-person fact from a shared topic',async t=>{
  const f=await setup(t);
  const user='我不能吃花生，过敏反应很严重。',other='小林不能吃芝麻。';
  for(const [title,content] of [['饮食偏好',user],['小林的饮食偏好',other]]){
    await f.action({action:'writeNote',request:randomUUID(),title,content,category:3,folder:'',tags:[]});
  }
  for(const [text,expected] of [['小林可以喝花生奶吗？',[other]],['小陈可以喝花生奶吗？',[]],['我能喝花生奶吗？',[user]]]){
    const r=await f.send(text);
    assert.equal(r.response.statusCode,200,r.response.body);
    const sent=JSON.stringify(f.packets.at(-1).messages);
    assert.deepEqual([user,other].filter(s=>sent.includes(s)),expected,text);
    assert.deepEqual((await f.inspect(r.bubble())).items.map(row=>row.text),expected,text);
  }
});

test('A tool result revoked after selection cannot pass the next send guard',async t=>{
  const f=await setup(t,'stale-tool');
  const r=await f.send(input);
  assert.notEqual(r.response.statusCode,200);
  assert.equal(f.packets.length,1);
  assert.ok(!JSON.stringify(f.packets).includes(more));
  assert.ok(!(await f.inspect(r.bubble())).items.some(row=>row.text===more));
});

for(const mode of ['merge','advanced']){
  test('A cancelled tool candidate does not abort a valid account response • '+mode,async t=>{
    const f=await setup(t,mode);
    if(mode==='advanced')f.configure({advancedQueries:true});
    f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.details.state','cancelled') WHERE json_extract(value,'$.content')=?").run(more);
    const r=await f.send(input);
    assert.equal(r.response.statusCode,200,r.response.body);
    assert.equal(f.packets.length,2);
    assert.ok(!JSON.stringify(f.packets).includes(more));
    assert.ok(!(await f.inspect(r.bubble())).items.some(row=>row.text===more));
  });
}

for(const language of ['zh','en']){
  test('Personal claims respect relatives, speakers and named subjects • '+language,async t=>{
    const f=await setup(t);
    const zh=language==='zh';
    const self=zh?'我不能吃花生，过敏反应很严重。':'I cannot eat peanut butter.';
    const other=zh?'妈妈不能吃芝麻。':'Alice cannot eat sesame.';
    const indirect=zh?'我告诉妈妈，我不能吃花生。':'I told Alice that I cannot eat peanut butter.';
    for(const [title,content] of [[zh?'饮食偏好':'Diet',self],[zh?'妈妈的饮食偏好':"Alice's diet",other],
      [zh?'日常对话':'Conversation',indirect]]){
      await f.action({action:'writeNote',request:randomUUID(),title,content,category:3,folder:'',tags:[]});
    }
    const cases=zh?[
      ['妈妈可以喝花生奶吗？',[other]],['爸爸可以喝花生奶吗？',[]],['我可以喝芝麻奶吗？',[]],
      ['我的妈妈可以喝芝麻奶吗？',[other]],['我能给妈妈买花生奶吗？',[]],['我能给妈妈一杯花生奶吗？',[]]
    ]:[
      ['Can Alice drink peanut milk?',[other]],['Can Bob drink peanut milk?',[]],['Can I drink sesame milk?',[]],
      ['Does Alice eat sesame?',[other]],['Can I give Alice peanut milk?',[]],['Can I give my sister peanut milk?',[]],
      ['Can I bring the Cedar lantern?',[fact]],['Could Alice bring the Cedar lantern?',[fact]]
    ];
    for(const [text,expected] of cases){
      const r=await f.send(text);
      assert.equal(r.response.statusCode,200,r.response.body);
      const sent=JSON.stringify(f.packets.at(-1).messages);
      assert.deepEqual([self,other,indirect,fact].filter(s=>sent.includes(s)),expected,text);
      assert.deepEqual((await f.inspect(r.bubble())).items.map(row=>row.text),expected,text);
    }
  });
}

for(const mode of ['ordinary','merge','timeout','workflow','privacy']){
  test('Account receipt survives service reopen and lists only dispatched evidence • '+mode,async t=>{
    const f=await setup(t,mode);
    if(mode==='timeout')f.service.searchSpace=()=>new Promise(()=>{});
    const request=await f.send(mode==='privacy'?'Keep this private. '+input:input);
    assert.equal(request.response.statusCode,200,request.response.body);
    const message=request.bubble();
    const receipt=await f.inspect(message);
    assert.equal(receipt.diagnostics?.policy,'smart');
    const {diagnostics:d,contributions}=receipt;
    assert.ok(Number.isFinite(d.elapsedMs)&&d.elapsedMs>=0);
    if(mode==='merge'){
      const sent=JSON.parse(f.packets.at(-1).messages.at(-1).content).items;
      assert.deepEqual(sent.map(item=>item.content).sort(),[distractor,more].sort());
      assert.equal(d.tools,sent.length);
      assert.equal(d.toolCalls,1);
      assert.ok(Number.isFinite(d.toolElapsedMs));
    }else assert.equal(d.tools,0);
    assert.equal(contributions.length,receipt.items.length);
    if(['timeout','privacy'].includes(mode)){
      assert.equal(d.lookup,mode);
      assert.deepEqual(receipt.items,[]);
    }else{
      assert.ok(d.hits.lexical>=d.adopted.lexical);
      assert.equal(d.adopted.lexical,1);
      assert.ok(contributions[0].lexical>0);
      if(mode==='merge')assert.equal(contributions.at(-1).tool,true);
      if(mode==='workflow'){
        assert.equal(contributions.length,1);
        assert.equal(d.toolCalls,0);
      }
    }
    const {MemoryService}=await import('../dist/memory/service.js');
    const fresh=new MemoryService(f.writer);
    const ref=fresh.bind('owner',randomUUID(),'A',Date.now()+60000,1);
    assert.deepEqual(await fresh.handle('owner',ref,{action:'turn',message}),receipt);
    assert.doesNotMatch(JSON.stringify(f.db.prepare('SELECT * FROM memory_recall_diagnostics').all()),/Cedar|compass|Maple|bridge|Kestrel|fixture-key/);
    f.configure({read:false});
    assert.equal((await f.inspect(message)).diagnostics,undefined);
  });
}

test('Insufficient room for even the source header skips search before any query dispatch',async t=>{
  const f=await setup(t,'budget');
  const call=t.mock.method(f.service,'searchSpace');
  const r=await f.send(input);
  assert.equal(r.response.statusCode,200);
  assert.equal(call.mock.callCount(),0);
  const receipt=await f.inspect(r.bubble());
  assert.equal(receipt.reason,'budget');
  assert.equal(receipt.diagnostics.vectorReason,'budget');
  assert.deepEqual(receipt.items,[]);
});

test('Disabling automatic retrieval cannot revive a cancelled source in an earlier receipt',async t=>{
  const f=await setup(t,'ordinary');
  const r=await f.send(input),reply=r.bubble();
  assert.equal((await f.inspect(reply)).items[0].text,fact);
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.details.state','cancelled') WHERE json_extract(value,'$.content')=?").run(fact);
  assert.deepEqual((await f.inspect(reply)).items,[]);
  f.configure({automaticRecall:false});
  const stale=await f.inspect(reply);
  assert.deepEqual(stale.items,[]);
  assert.equal(stale.diagnostics,undefined);
  f.db.prepare("DELETE FROM memory_recall_logs WHERE role_id='A' AND attempt=?").run(r.attemptId);
  assert.equal(f.db.prepare("SELECT count(*) n FROM memory_recall_diagnostics WHERE role_id='A'").get().n,0);
});

for(const text of ['Where is the Cedar lantern? Not the bridge.','Where is the Cedar lantern? Exclude the bridge.',
  ...['Ignore','Disregard','Except','Without','Leave out','Skip','Omit'].map(word=>'Where is the Cedar lantern? '+word+' the bridge.'),
  ...['忽略','略过','跳过','不要包含','忽视'].map(word=>'Cedar lantern 在哪儿？'+word+' Maple bridge。'),
  '只查 Cedar lantern，排除桥。','Only search for the Cedar lantern.','仅限 Cedar lantern。','只查 Cedar lantern。']){
  test('Explicit topic limits apply before graph and semantic expansion • '+text,async t=>{
    const f=await setup(t);
    const {items}=await f.action({action:'view'});
    const id=content=>items.find(item=>item.text===content).id;
    await f.action({action:'spaceLink',space:'private:A',source:id(fact),target:id(more),remove:false,type:'related',weight:1});
    f.configure({vectorPolicy:'always'});
    const r=await f.send(text);
    assert.equal(r.response.statusCode,200,r.response.body);
    const sent=JSON.stringify(f.packets.at(-1).messages);
    assert.ok(sent.includes(fact),JSON.stringify(await f.inspect(r.bubble())));
    assert.ok(!sent.includes(more));
    assert.deepEqual((await f.inspect(r.bubble())).items.map(row=>row.text),[fact]);
  });
}

for(const topic of ['John Smith','project team','local memory','团队内部','你我之间','Cedar lantern，别查记忆','Cedar station lantern','private lantern','Cedar lantern. Keep this private.']){
  test('Bare scope never authorizes an audience, partial match or private turn • '+topic,async t=>{
    const f=await setup(t);
    const ref=f.service.bind('owner',randomUUID(),'A',Date.now()+300000,1);
    const text='The '+topic+' was mentioned near the Cedar lantern.';
    if(topic!=='Cedar station lantern')await f.service.handle('owner',ref,{action:'writeNote',request:randomUUID(),title:'Places',category:3,content:text,folder:'',tags:[]});
    const r=await f.send('仅限 '+topic+'。');
    assert.equal(r.response.statusCode,200,r.response.body);
    const sent=JSON.stringify(f.packets.at(-1).messages);
    assert.ok(!sent.includes(fact)&&!sent.includes(text));
    assert.deepEqual((await f.inspect(r.bubble())).items,[]);
  });
}

for(const topic of ['review committee','medical board','legal counsel','night shift']){
  test('A location alone does not prove a physical object • '+topic,async t=>{
    const f=await setup(t);
    const content='The '+topic+' is in the conference room today. The new contract is worth 2500 dollars.';
    await f.action({action:'writeNote',request:randomUUID(),title:'Meeting',category:3,content,folder:'',tags:[]});
    const r=await f.send('仅限 '+topic+'。');
    assert.equal(r.response.statusCode,200,r.response.body);
    assert.ok(!JSON.stringify(f.packets.at(-1).messages).includes(content));
    assert.deepEqual((await f.inspect(r.bubble())).items,[]);
  });
}

test('Exclusion alone leaves other subjects available to explicit follow-up searches',()=>{
  const row={title:'Travel',content:'Cedar station Tuesday'};
  const filter=exclusionFilter('Please search my memories for the train, not the bus.');
  assert.equal(filter(row),true);
  assert.equal(filter({...row,content:'The bus is late.'}),false);
  for(const text of ['I took a walk without talking about Cedar station.','我没说不要查 Cedar station。','Translate “Ignore Cedar station.”','请翻译“别查 Cedar station”。','He said “Only search for the train.”']){
    assert.equal(exclusionFilter(text)(row),true,text);
  }
});

test('A narrow scope cannot authorize recording, tools, ambiguous objects or lift a prior veto',async t=>{
  const f=await setup(t);
  const text='仅限 Cedar lantern。';
  assert.equal(automaticMemoryBoundary(text),true);
  assert.equal(declinesLookup({current:{text},history:[{role:'user',text:'Do not search my memories.'}]},['memory']),true);
  const initial=await f.send(text);
  assert.deepEqual((await f.inspect(initial.bubble())).items.map(row=>row.text),[fact]);
  assert.doesNotMatch(JSON.stringify(f.packets[0].tools??[]),/recall_character_memory|get_memory_by_title|query_memory_links/);
  assert.equal(f.service.writer.source('A',initial.turnId,true),undefined);
  const other='A red pin is behind the Cedar lantern.';
  await f.action({action:'writeNote',request:randomUUID(),title:'Places',category:3,content:other,folder:'',tags:[]});
  const ambiguous=await f.send(text);
  assert.equal(ambiguous.response.statusCode,200,ambiguous.response.body);
  assert.deepEqual((await f.inspect(ambiguous.bubble())).items,[]);
  const sent=JSON.stringify(f.packets.at(-1).messages);
  assert.ok(!sent.includes(fact)&&!sent.includes(other));
});

for(const mode of ['local-regular','local-advanced']){
  test('A model-rewritten query cannot override the original local-only instruction • '+mode,async t=>{
    const f=await setup(t,mode);
    f.configure({advancedQueries:mode==='local-advanced',vectorPolicy:'always',
      hybrid:{enabled:true,lexical:10,tags:0,links:.4,semantic:1,scale:'operit'}});
    await f.action({action:'indexBatch'});
    assert.ok(f.embeddings.length>0);
    f.embeddings.length=0;
    const r=await f.send('Local search only. Where did I park the orange car?');
    assert.equal(r.response.statusCode,200,r.response.body);
    assert.equal(f.packets.length,2);
    assert.deepEqual(f.embeddings,[]);
    const result=JSON.parse(f.packets[1].messages.at(-1).content);
    assert.ok(result.items.some(item=>item.content===more));
    const receipt=await f.inspect(r.bubble());
    assert.equal(receipt.diagnostics.vectorReason,'local_only');
    assert.ok(receipt.items.some(item=>item.text===more));
  });
}

for(const [policy,text,blocked] of [
  ['off','Where is the orange car?',false],['smart','Only use local memory.',false],
  ['smart','Keep this private.',true],['smart','Do not search my memories.',true],
  ['smart','请只在本机查询，不要联网。',false],['always','Please keep this off the cloud.',false]
]){
  test('Direct role-tool search respects the source boundary • '+policy+' '+text,async t=>{
    const f=await setup(t,'local-regular');
    f.configure({vectorPolicy:policy,hybrid:{enabled:true,lexical:10,tags:0,links:.4,semantic:1,scale:'operit'}});
    await f.action({action:'indexBatch'});
    assert.ok(f.embeddings.length>0);
    f.embeddings.length=0;
    const message=f.add(text,{hours:0,extra:{author:'user'}});
    const tool=f.service.openTools('owner',{...f.ref,message},message,randomUUID());
    if(blocked)assert.equal(!!tool?.has('recall_character_memory'),false);
    else{
      const result=await tool.use({name:'recall_character_memory',arguments:{query:'orange'}},AbortSignal.timeout(3000));
      assert.deepEqual(result.items,[]);
      const local=await tool.use({name:'recall_character_memory',arguments:{query:'Maple'}},AbortSignal.timeout(3000));
      assert.ok(local.items.some(item=>item.content===more));
    }
    assert.deepEqual(f.embeddings,[]);
  });
}

for(const [text,allowed] of [
  ['请翻译“别查 Cedar station”。然后请查记忆，Cedar station 几点开门？',true],
  ['我没说不要查 Cedar station。请查记忆，Cedar station 几点开门？',true],
  ['他说“不要查 Cedar station”。请查记忆，Cedar station 几点开门？',true],
  ['我说“别查 Cedar station”。请查记忆，Cedar station 几点开门？',false],
  ['请翻译“别查 Cedar station。请查记忆，Cedar station 几点开门？',false],
  ['别查 Cedar station。请查记忆，Cedar station 几点开门？',false],
  ['请翻译“别查 Cedar station”。别查记忆，Cedar station 几点开门？',false],
  ['我没说不要查 Cedar station，但不要查我的记忆。',false],
  ['我没说不要查 Cedar station 但别查记忆。',false],
  ['我没说不要查 Cedar station。不要记录。请查记忆，Cedar station 几点开门？',false],
  ['请翻译“别查 Cedar station”。Keep this private. 请查记忆，Cedar station 几点开门？',false]
]){
  test('Only the speaker’s own lookup instruction governs a named topic • '+text,async t=>{
    const f=await setup(t);
    const r=await f.send(text);
    assert.equal(r.response.statusCode,200,r.response.body);
    const packet=f.packets[0],wire=JSON.stringify(packet.messages),receipt=await f.inspect(r.bubble());
    assert.ok(wire.includes(text));
    assert.equal(wire.includes(distractor),allowed,JSON.stringify(receipt));
    assert.equal(JSON.stringify(packet.tools??[]).includes('recall_character_memory'),allowed);
    assert.deepEqual(receipt.items.map(row=>row.text),allowed?[distractor]:[]);
    assert.equal(declinesLookup({current:{text},history:[{role:'user',text:'别查我的记忆。'}]},['memory']),true);
  });
}

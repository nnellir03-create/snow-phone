import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {projectMomentInput} from '../dist/context.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {memoryFixture} from './memory-15-fixture.mjs';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {ConfigRepository} from '../dist/b2/repository.js';

test('browser and server independently keep the same public Moments fields',async()=>{
  let sent;
  const browser={location:new URL('http://127.0.0.1/'),fetch:async(path,options)=>{
    if(options.body)sent=JSON.parse(options.body).input;
    return Response.json({csrf:'synthetic'});
  }};
  runInNewContext(readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8'),browser);
  for(const scene of ['moment-reply','moment-update','moment-update-with-image']){
    const persona={name:'Char',personality:'gentle',gender:'female'};
    const app={post:'Post',parentComment:'Comment',location:'Garden',responseLanguage:'English'};
    const input={current:{text:'Rose'},history:[],persona:{...persona,relation:'private'},
      app:{...app,other:'private'},userAvatar:'private'};
    const expected={current:input.current,history:[],persona,
      app:scene==='moment-reply'?app:{responseLanguage:app.responseLanguage}};
    await browser.SnowPhoneModelClient.language('/language/'+scene,{input:structuredClone(input)});
    assert.deepEqual(sent,expected);
    projectMomentInput(input,scene==='moment-reply');
    assert.deepEqual(input,expected);
  }
});

function fixture(t,contextWindow=16384){
  const f=memoryFixture(t),app=Fastify(),sent=[];
  app.setErrorHandler((err,req,reply)=>reply.code(err.status||500).send({error:err.code||err.message}));
  const config=new ConfigRepository(':memory:'),base='https://synthetic.example/v1/';
  config.approve(base,0);
  config.activate(config.save({base,key:'mock-only',label:'Synthetic',model:'test-model',protocol:'openai-compatible',
    parameters:{contextWindow,tokens:1024}},1),2);
  t.after(async()=>{await app.close();config.close()});
  const transport=async(_,request)=>{
    const wire=JSON.parse(request.body);
    sent.push(wire);
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"reply":["ok"]}'}}]});
  };
  const amber={gameSnapshot(role){
    return {context:{active:true},event:'say',canInvite:false,current:()=>role==='A',
      history:[{role:'user',text:'Game transcript'}],settle(){},invite(){}};
  }};
  registerPrivateChat(app,{authorize:()=> 'owner'},config,transport,{},undefined,undefined,f.service,
    ...Array(15).fill(undefined),()=>true,amber,()=>true);
  for(const scope of ['moments','chat','garden','game']){
    const b={name:scope,enabled:true,roles:['A'],scenes:[scope],depth:3,budget:500,entries:[
      {enabled:true,mode:'keyword',keywords:['rose'],name:'Rule',content:scope+' lore'},
      {enabled:true,mode:'keyword',keywords:['zebra'],name:'off',content:'Missed lore'}]};
    f.db.prepare('INSERT INTO worldbooks(id,ordinal,payload) VALUES(?,?,?)').run(scope,scope.length,JSON.stringify(b));
  }
  f.add('Rose recent CANARY',{hours:1});
  f.add('Rose other-role',{role:'B',hours:1});
  f.add('Rose stale',{hours:200});
  f.add('Rose revoked',{hours:1,extra:{revoked:true}});
  f.remember('Rose memory CANARY');
  f.remember('Rose hidden',{hidden:true});
  const send=(scene,override={})=>{
    const game=scene==='game',turnId=randomUUID(),eventId=randomUUID();
    const input={current:{text:'Rose'},history:[{role:'user',text:'client CANARY'}],
      persona:{name:'Char',userPersona:'profile CANARY',relation:'relation CANARY',personality:'gentle'},
      app:game?{}:scene==='garden-note'?{gardenRecord:JSON.stringify({species:'Rose'})}:{post:'Rose post'}};
    return app.inject({method:'POST',url:'/api/v1/b2/'+(game?'private-chat':'language/'+scene),
      payload:{turnId,attemptId:randomUUID(),stream:false,context:{history:50},input,
        sceneRef:{...f.ref,role:'A'},...(game&&{personal:{amber:{role:'A',chatSession:randomUUID(),eventId,turnSource:eventId}}}),...override}});
  };
  return {...f,send,sent};
}
for(const scene of ['moment-reply','moment-update-with-image','garden-note','game']){
  test(scene+' uses bounded role-specific context without mixing private and public text',async t=>{
    const {send,sent,db}=fixture(t);
    const response=await send(scene);
    assert.equal(response.statusCode,200,response.body);
    assert.equal(sent.length,1);
    const wire=JSON.stringify(sent[0].messages),detail=response.json();
    assert.doesNotMatch(wire,/other-role|Rose stale|Rose revoked|Rose hidden|client CANARY|chat lore|Missed lore/);
    const scope=scene.startsWith('moment')?'moments':scene==='game'?'game':'garden';
    assert.ok(wire.includes(scope+' lore'));
    assert.equal(detail.selection.sceneContext.scope,scope);
    assert.ok(detail.estimatedInput.worldbook>0);
    if(scope==='moments'){
      assert.doesNotMatch(wire,/CANARY/);
      assert.match(wire,/Public reply style/);
      assert.equal(detail.selection.sceneContext.mode,'style_only');
    }else{
      assert.match(wire,/Rose recent CANARY/);
      assert.match(wire,/Rose memory CANARY/);
      if(scope==='game')assert.match(wire,/Game transcript/);
      assert.ok(detail.estimatedInput.memory>0&&detail.estimatedInput.memory<=1200);
    }
    assert.doesNotMatch(JSON.stringify(detail),/CANARY|lore/);
    assert.equal(db.prepare('SELECT count(*) n FROM memory_recall_logs').get().n,0);
  });
}
test('scene reads fail closed for mismatched bindings and respect the read switch',async t=>{
  const f=fixture(t);
  assert.equal((await f.send('garden-note',{sceneRef:{...f.ref,role:'B'}})).statusCode,403);
  assert.equal(f.sent.length,0);
  f.configure({read:false});
  const response=await f.send('garden-note');
  assert.equal(response.statusCode,200,response.body);
  assert.doesNotMatch(JSON.stringify(f.sent),/Rose recent|Rose memory/);
  assert.equal(response.json().selection.sceneContext.reason,'disabled');
});

test('legacy bar clients cannot import chat-only lore into a game session',async t=>{
  const f=fixture(t);
  const input={current:{text:'Rose'},history:[],persona:{name:'Char'},worldbook:'private lore CANARY'};
  const result=await f.send('game',{input,sceneRef:undefined});
  assert.equal(result.statusCode,200);
  assert.doesNotMatch(JSON.stringify(f.sent),/private lore CANARY/);
  assert.equal(result.json().estimatedInput.worldbook,0);
});

test('old Moments payloads cannot forward private history, profile, avatar or unscoped lore',async t=>{
  const f=fixture(t);
  const input={current:{text:'Rose'},history:[{role:'user',text:'CANARY private chat'}],memories:['CANARY mark'],
    app:{post:'Visible post',parentComment:'Visible comment',other:'CANARY field'},persona:{name:'Char',prompt:'CANARY private prompt',
    background:'CANARY',userName:'CANARY'},userAvatar:'QUJDRA==',worldbook:'CANARY'};
  const response=await f.send('moment-reply',{input,sceneRef:undefined});
  assert.equal(response.statusCode,200);
  assert.doesNotMatch(JSON.stringify(f.sent),/CANARY|QUJDRA==/);
  assert.match(JSON.stringify(f.sent),/Visible comment/);
});
test('garden uses one bounded lookup for bilingual plant names and keeps the cap',async t=>{
  const f=fixture(t);
  const input={current:{text:'Write a note.'},history:[],persona:{name:'Char'},
    app:{gardenRecord:JSON.stringify({species:'Rose',localSpecies:'玫瑰'})}};
  const response=await f.send('garden-note',{input,context:{history:0}});
  assert.equal(response.statusCode,200);
  assert.equal(response.json().selection.sceneContext.recent,0);
  assert.match(JSON.stringify(f.sent[0]),/Rose memory CANARY/);
  assert.doesNotMatch(JSON.stringify(f.sent[0]),/Rose recent/);
  f.configure({budget:40});
  const tight=await f.send('garden-note',{input});
  assert.equal(tight.json().selection.sceneContext.reason,'budget');
  assert.equal(tight.json().estimatedInput.memory,0);
});
test('one recent message selects the newest eligible position, never an older match',async t=>{
  const f=fixture(t);
  f.add('Rose newest',{hours:0.25});
  const ask=()=>f.send('garden-note',{context:{history:1}});
  assert.equal((await ask()).statusCode,200);
  assert.match(JSON.stringify(f.sent[0]),/Rose newest/);
  f.add('Unrelated',{hours:0.1});
  assert.equal((await ask()).json().selection.sceneContext.recent,0);
});

test('a visible post can ground a terse reply without transferring private text',async t=>{
  const f=fixture(t);
  const input={current:{text:'Hi'},history:[],persona:{name:'Char'},app:{post:'Rose'}};
  const result=await f.send('moment-reply',{input});
  assert.equal(result.statusCode,200);
  assert.equal(result.json().selection.sceneContext.recent,1);
  assert.match(JSON.stringify(f.sent),/moments lore/);
  assert.doesNotMatch(JSON.stringify(f.sent),/CANARY/);
});
test('late withdrawal or worldbook disable invalidates the prepared scene',async t=>{
  const f=fixture(t);
  const prepare=()=>f.service.bindScene('owner',{...f.ref,role:'A'},'garden','Rose',{persona:{name:'Char'}});
  const context=await prepare().readContext(AbortSignal.timeout(3000),12,1200);
  assert.equal(context.recent,1);
  f.db.exec("UPDATE messages SET payload=json_set(payload,'$.revoked',1),revision=revision+1 WHERE role_id='A' AND ordinal=1");
  assert.throws(context.verify,/memory_stale/);
  const next=prepare();
  f.db.exec("UPDATE worldbooks SET deleted=1 WHERE id='garden'");
  assert.throws(next.verify,/memory_stale/);
});
test('a private request is not a source for a game or public style cue',async t=>{
  const f=fixture(t);
  f.add('Do not remember this: Rose EXCLUDED',{hours:0});
  const game=await f.send('game');
  assert.equal(game.statusCode,200);
  assert.doesNotMatch(JSON.stringify(f.sent),/EXCLUDED/);
  f.configure({retrieve:false});
  const publicReply=await f.send('moment-reply');
  assert.equal(publicReply.json().selection.sceneContext.reason,'disabled');
  assert.doesNotMatch(JSON.stringify(f.sent[1]),/CANARY|Public reply style/);
});

function garden(species,localSpecies=''){
  return {current:{text:'Write a note.'},history:[],persona:{name:'Char'},
    app:{gardenRecord:JSON.stringify({species,localSpecies})}};
}
for(const [species,unrelated] of [['Lemon tree','My family tree includes my cousin Adam.'],
  ['Moth orchid','A moth got into my bedroom.']]){
  test('garden requires the complete plant name for '+species,async t=>{
    const f=fixture(t),input=garden(species);
    f.add(unrelated);
    const miss=await f.send('garden-note',{input});
    assert.equal(miss.json().selection.sceneContext.recent,0);
    assert.ok(!JSON.stringify(f.sent).includes(unrelated));
    f.add('My '+species.toLowerCase()+' bloomed.');
    assert.equal((await f.send('garden-note',{input})).json().selection.sceneContext.recent,1);
    assert.match(JSON.stringify(f.sent[1]),/bloomed/);
  });
}
for(const person of ["Bob's",'Li’s']){
  test('bar keeps the subject in '+person+' birthday',async t=>{
    const f=fixture(t),input={current:{text:'When is '+person+' birthday?'},history:[],persona:{name:'Char'}};
    f.add('Alice has a birthday in March.');
    assert.equal((await f.send('game',{input})).json().selection.sceneContext.recent,0);
    f.add(person.slice(0,-2)+' has a birthday in May.');
    assert.equal((await f.send('game',{input})).json().selection.sceneContext.recent,1);
    assert.match(JSON.stringify(f.sent[1]),/in May/);
    assert.doesNotMatch(JSON.stringify(f.sent),/Alice/);
  });
}
test('unrelated pins do not mask a localized plant name',async t=>{
  const f=fixture(t),input=garden('Jasmine','茉莉');
  f.remember('茉莉开花了');
  f.add('我浇了茉莉');
  for(const pinned of [false,true]){
    if(pinned)f.remember('Unrelated pin',{pinned:true});
    const result=await f.send('garden-note',{input});
    assert.equal(result.json().selection.sceneContext.memories,1);
    assert.match(JSON.stringify(f.sent.at(-1)),/茉莉开花了/);
    assert.match(JSON.stringify(f.sent.at(-1)),/我浇了茉莉/);
    assert.doesNotMatch(JSON.stringify(f.sent.at(-1)),/Unrelated pin/);
  }
});
test('always entries across books precede earlier keyword hits under the shared cap',async t=>{
  const f=fixture(t);
  const insert=f.db.prepare('INSERT INTO worldbooks(id,ordinal,payload) VALUES(?,?,?)');
  for(const [order,mode,content] of [[1,'keyword','Keyword '+ 'x'.repeat(714)],[2,'always','Permanent rule for all plants']]){
    insert.run('book'+order,order,JSON.stringify({name:'Book'+order,enabled:true,roles:['A'],scenes:['garden'],budget:500,
      entries:[{name:'Rule',mode,enabled:true,keywords:['rose'],content}]}));
  }
  const result=await f.send('garden-note');
  assert.equal(result.json().selection.worldbook,'partial');
  assert.match(JSON.stringify(f.sent),/Permanent rule/);
  assert.doesNotMatch(JSON.stringify(f.sent),/Keyword/);
});
test('cross-book ordering keeps peer order, per-book limits and scene authorization',async t=>{
  const f=fixture(t);
  const insert=f.db.prepare('INSERT INTO worldbooks(id,ordinal,payload) VALUES(?,?,?)');
  for(const [order,roles,budget] of [[1,['A'],100],[2,['A'],100],[3,['B'],100],[4,['A'],2]]){
    const entries=['keyword','always'].map(mode=>({name:'Rule',enabled:true,mode,keywords:['rose'],content:mode+'-marker-'+order}));
    insert.run('mixed'+order,order,JSON.stringify({name:'Mixed'+order,enabled:true,roles,scenes:['garden'],budget,entries}));
  }
  const result=await f.send('garden-note');
  const wire=f.sent[0].messages.map(m=>m.content).join('\n');
  assert.equal(result.json().selection.worldbook,'partial');
  assert.deepEqual(wire.match(/\w+-marker-\d/g),['always-marker-1','always-marker-2','keyword-marker-1','keyword-marker-2']);
});
test('unused memory reservation is available to whole worldbook entries',async t=>{
  const f=fixture(t,1524);
  for(const retrieve of [true,false]){
    f.configure({retrieve});
    const result=await f.send('garden-note');
    assert.equal(result.statusCode,200,result.body);
    const {selection,estimatedInput}=result.json();
    assert.equal(estimatedInput.memory>0,retrieve);
    assert.equal(selection.worldbook,'included');
    assert.match(JSON.stringify(f.sent.at(-1)),/garden lore/);
    assert.ok(Object.values(estimatedInput).reduce((a,b)=>a+b,4)<=1500);
  }
});
test('a tight window never sends a fragment or sacrifices the selected memory',async t=>{
  const f=fixture(t,1524);
  f.db.prepare("UPDATE worldbooks SET payload=json_set(payload,'$.entries[0].content',?) WHERE id='garden'")
    .run('BLOCKED-FRAGMENT'+'x'.repeat(450));
  const result=await f.send('garden-note');
  const {selection,estimatedInput}=result.json();
  assert.equal(selection.worldbook,'budget');
  assert.equal(estimatedInput.worldbook,0);
  assert.ok(estimatedInput.memory>0);
  assert.doesNotMatch(JSON.stringify(f.sent),/BLOCKED-FRAGMENT/);
  assert.equal(f.sent.length,1);
});
for(const scene of ['moment-update','moment-update-with-image']){
  test(scene+' never treats template words as public topics',async t=>{
    const f=fixture(t);
    f.add('I have a new job.');
    f.db.exec("UPDATE worldbooks SET payload=json_set(payload,'$.entries[0].keywords[0]','new') WHERE id='moments'");
    const input={current:{text:'Write a new post for Moments.'},history:[],persona:{name:'Char'}};
    const result=await f.send(scene,{input});
    assert.equal(result.json().selection.sceneContext.reason,'no_match');
    assert.equal(result.json().estimatedInput.memory,0);
    assert.equal(result.json().estimatedInput.worldbook,0);
    assert.doesNotMatch(JSON.stringify(f.sent),/Public reply style|new job|moments lore/);
  });
}

test('bar rejects unresolved attribution without changing the original game question',async t=>{
  const f=fixture(t);
  f.add('Bob told me Alice has a birthday in May. SECRET-CHAT');
  f.remember('Bob told me Alice has a birthday in May. SECRET-MEMORY');
  for(const text of ['Do you remember Bob at the birthday?', 'Ｂｏｂ  …  birthday？']){
    const result=await f.send('game',{input:{current:{text},history:[],persona:{name:'Char'}}});
    assert.equal(result.statusCode,200,result.body);
    const {recent,memories}=result.json().selection.sceneContext;
    assert.deepEqual([recent,memories],[0,0]);
    const wire=JSON.stringify(f.sent.at(-1).messages);
    assert.ok(wire.includes(text));
    assert.doesNotMatch(wire,/SECRET-/);
  }
});

for(const [question,wrong,right] of [
  ["When is Bob's birthday?","Bob's birthday card-holder went to Alice.","Bob's birthday is in June."],
  ['bob birthday?','Bob told me that Alice has a birthday in May.','Bob has a birthday in June.'],
  ['Bob birthday？','Bob told me that Alice has a birthday in May.','Bob has a birthday in June.'],
  ['林 生日？','小吴的生日在五月','林的生日在六月'],
  ["When is Bob's birthday?","Bob's birthday card went to Alice on her big day.","Bob's birthday is in June."],
  ['When does Bob celebrate his birthday?','Bob will help Alice celebrate her birthday.','Bob will celebrate his birthday in May.'],
  ['  ＢＯＢ　 birthday ？？','Bob told me that Alice has a birthday in May.','Bob has a birthday in June.'],
  ['林　生 日？','小吴的生日在五月','林的生日在六月'],
  ['林 的 生日 ？','小吴的生日在五月','林的生日在六月'],
  ["When is Bob's birthday?","Bob's birthday present went to Alice.","Bob's birthday is in June."],
  ['When does Alice mark her anniversary?','Alice will help Bob mark his anniversary.','Alice will mark her anniversary in May.'],
  ['When does Bob celebrate his birthday?','Bob will celebrate her birthday in May.','Bob will celebrate his birthday in May.'],
  ['Bob birthday?','Bob told me that Alice has a birthday in May.','Bob has a birthday in June.'],
  ["When is Bob's birthday?","Bob's birthday card was for Alice.","Bob's birthday is in June."],
  ['王老师的生日？','王老师的生日礼物是给李老师的','王老师的生日在六月'],
  ['张三的生日？','张三丰的生日在五月','张三的生日在三月'],
  ['陈明的生日？','陈明杰的生日在五月','陈明的生日在三月'],
  ["When is Will's birthday?",'Alice will celebrate her birthday in May.','Will has a birthday in June.'],
  ["When is May's birthday?",'Alice has a birthday in May.','May has a birthday in June.'],
  ["When is Bob's birthday?",'Bob told me that Alice has a birthday in May.','Bob has a birthday in June.'],
  ['王老师的生日？','王老师说李老师的生日在三月','王老师的生日在六月'],
  ["When is Bob's birthday?","Bob's friend Alice has a birthday in May.","Bob's birthday is in June."],
  ["When is Bob's birthday?","Alice told Bob about her birthday.","Bob's birthday is in June."],
  ['张三的生日？','张三的朋友李四的生日在五月','张三的生日在五月'],
  ['林的生日？','林的同学的生日在五月','林的生日在六月'],
  ["When is Will's anniversary?","Will you attend her anniversary?","Will's anniversary is in June."],
  ['陈明的纪念日？','陈明的同学的纪念日在六月','陈明的纪念日在七月'],
  ["When is Bob's birthday?","Bob's birthday is in June. Alice's birthday is in May.","Bob's birthday is in June."],
  ['王老师的生日？','王老师的生日在三月，李老师的生日在六月','王老师的生日在六月'],
  ["When is O'Neil's birthday?",'Alice has a birthday','O’Neil has a birthday'],
  ['When is An’s birthday?','Alice has a birthday','An has a birthday'],
  ['王老师的生日？','李老师的生日','王老师的生日'],
  ['林的生日？','小吴的生日','林的生日'],
  ["When is Bob's birthday?",'Alice has a birthday','Bob has a birthday'],
  ['When is Li’s birthday?','Alice has a birthday','Li has a birthday'],
  ['小李的生日？','小吴的生日','小李的生日'],
  ["When is An's birthday?",'Alice has an upcoming birthday','An has a birthday'],
  ['林的生日？','小林的生日','林的生日'],
  ['林生日？','小吴的生日','林的生日'],
  ["When is An's birthday?",'An upcoming birthday for Alice',"An's birthday"],
  ['When is the birthday of An?','Alice has a birthday','An has a birthday'],
  ['王老师生日？','李老师的生日','王老师的生日'],
  ['When is O’Neil’s birthday?', 'Neil has a birthday', "O'Neil has a birthday"]
]){
  test('bar excludes both wrong-person sources for '+question+' vs '+wrong,async t=>{
    const f=fixture(t);
    const ask=()=>f.send('game',{input:{current:{text:question},history:[],persona:{name:'Char'}}});
    f.add(wrong+' WRONG-CHAT');
    f.remember(wrong+' WRONG-MEMORY');
    const check=async count=>{
      const result=await ask();
      assert.equal(result.statusCode,200,result.body);
      const {recent,memories}=result.json().selection.sceneContext;
      assert.deepEqual([recent,memories],[count,count]);
      const wire=JSON.stringify(f.sent.at(-1).messages);
      assert.doesNotMatch(wire,/WRONG-/);
      if(count){
        assert.ok(wire.includes(right+' RIGHT-CHAT'));
        assert.ok(wire.includes(right+' RIGHT-MEMORY'));
      }
    };
    await check(0);
    f.add(right+' RIGHT-CHAT');
    f.remember(right+' RIGHT-MEMORY');
    await check(1);
  });
}

test('a source label cannot change the channel or conceal a correction',async t=>{
  const f=fixture(t);
  f.add("Bob's birthday is in May. MEMORY");
  f.remember("Bob's birthday is in June. CHAT");
  f.add("Bob's birthday is in March. No, it was Alice's. CHAT");
  f.remember("Bob's birthday is in April. Not his. MEMORY");
  const input={current:{text:"When is Bob's birthday?"},history:[],persona:{name:'Char'}};
  const result=await f.send('game',{input});
  assert.equal(result.statusCode,200);
  const {recent,memories}=result.json().selection.sceneContext;
  assert.deepEqual([recent,memories],[0,0]);
  assert.doesNotMatch(JSON.stringify(f.sent),/in May|in June|in March|in April/);
});

// Keep the source unadorned: trailing test markers must not change the punctuation under review.
for(const [question,wrong,right] of [
  ["When is Bob's birthday?","Bob's birthday is in May. NOT-HIS","Bob's birthday is in June."],
  ["When is Bob's birthday?","Bob's birthday is in May. FALSE","Bob's birthday is in June."],
  ["When is Bob's birthday?","Bob's birthday GIFT-CARD","Bob's birthday is in June."],
  ["When is Bob's birthday?","Bob's birthday card: sent to Alice in May.","Bob's birthday is in June."],
  ["When is Bob's birthday?","Bob's birthday gift: a watch I bought Alice.","Bob's birthday is in June."],
  ["When is Bob's birthday?","Bob's birthday? No, it was Alice's.","Bob's birthday is in June."],
  ['王老师的生日？','王老师的生日？不，是李老师的。','王老师的生日在六月。'],
  ['张三的生日？','张三的生日？记错了，是李四的。','张三的生日在五月。'],
  ["When is Bob's birthday?","Bob's birthday is in June. Actually, that was Alice's.","Bob's birthday is on June 10, 2026."],
  ["When is Bob's birthday?","Bob's birthday is not in June.","Bob's birthday falls on June 10th."],
  ["When is Bob's birthday?","Bob's birthday is in June — I mean Alice's.","Bob's birthday: June 10."],
  ["When is Bob's birthday?","Bob's birthday is in June; Alice lives nearby.","Bob's birthday is tomorrow."],
  ["When is Bob's birthday?","Bob's birthday is someone else's.","Bob's birthday is on 2026-06-10."],
  ["When is Bob's birthday?","Bob's birthday is in June?","Bob's birthday is in June!"],
  ['王老师的生日？','王老师的生日在六月。更正，是李老师的。','王老师的生日是六月十日。'],
  ['张三的生日？','张三的生日不是五月。','张三的生日是5月10日。'],
  ['张三的生日？','张三的生日在五月，记错了。','张三的生日在2026年5月10日。'],
  ['张三的生日？','张三的生日：礼物买给李四。','张三的生日：五月十日。'],
  ['张三的生日？','张三的生日在五月，另一个人的私事。','张三的生日是明天。']
]){
  test('bar checks the complete unmodified record: '+wrong,async t=>{
    const f=fixture(t);
    const ask=async(recent,memories)=>{
      const result=await f.send('game',{input:{current:{text:question},history:[],persona:{name:'Char'}}});
      assert.equal(result.statusCode,200,result.body);
      const detail=result.json().selection.sceneContext;
      const wire=f.sent.at(-1).messages.map(m=>m.content).join('\n');
      assert.deepEqual([detail.recent,detail.memories,wire.includes(wrong),wire.includes(right)],
        [recent,memories,false,Boolean(recent||memories)]);
    };
    f.remember(wrong);
    await ask(0,0);
    f.add(wrong);
    await ask(0,0);
    f.remember(right);
    await ask(0,1);
    f.add(right);
    await ask(1,0); // The identical saved text is deduplicated.
  });
}

test('Moments refresh uses only the character’s own public topics in either image mode',async t=>{
  const f=fixture(t);
  const put=f.db.prepare('INSERT INTO moments(id,role_id,ordinal,revision,payload) VALUES(?,?,?,1,?)');
  for(const [i,author,visibility,text] of [[1,'A','public','Rose festival'],[2,'A','private','SECRET-PRIVATE'],[3,'B','public','OTHER-ROLE']])
    put.run('post'+i,author,i,JSON.stringify({author,visibility,text}));
  for(const text of ['Write a new post for Moments.','Write a text-only post for Moments. Leave imageDescription empty.']){
    const response=await f.send('moment-update-with-image',{input:{current:{text},history:[],persona:{name:'Char'}}});
    assert.equal(response.statusCode,200,response.body);
    const wire=JSON.stringify(f.sent.at(-1));
    assert.match(wire,/Rose festival/);
    assert.match(wire,/moments lore/);
    assert.doesNotMatch(wire,/SECRET-PRIVATE|OTHER-ROLE|CANARY/);
  }
});
for(const [scene,scope] of [['together-invite-generate','invitation'],['together-invite','invitation'],
  ['shopping-recommendation','shopping'],['book-discussion','book']]){
  test(scene+' keeps activity content and uses only authorized conversation and memory',async t=>{
    const f=fixture(t);
    f.add('Rose',{hours:0.2});
    f.add('A fresh response',{hours:0.1,author:'char'});
    const app=scope==='shopping'?{categories:'[]',conversation:'["unverified"]',existingNames:'["already shown"]'}:
      scope==='book'?{book:'Flower guide',excerpt:'Original passage'}:{question:'Original invitation'};
    const input={current:{text:scene==='together-invite-generate'?'Write today’s invitation.':scope==='shopping'?'Recommend items.':'Rose'},
      history:[{role:'user',text:'Page question'},{role:'assistant',text:'Page answer'}],persona:{name:'Char'},app,
      ...(scope==='book'&&{worldbook:'Reading lore'})};
    const result=await f.send(scene,{input,context:{history:2}});
    assert.equal(result.statusCode,200,result.body);
    const wire=JSON.stringify(f.sent[0].messages);
    assert.match(wire,/A fresh response/);
    assert.match(wire,/Rose memory CANARY/);
    assert.doesNotMatch(wire,/other-role|Rose stale|Rose revoked|Rose hidden|unverified/);
    if(scope==='book')for(const text of ['Original passage','Page question','Page answer','Reading lore'])assert.ok(wire.includes(text));
    else assert.doesNotMatch(wire,/Page question|Page answer/);
    if(scope==='shopping')assert.match(wire,/already shown/);
    if(scope==='invitation')assert.match(wire,/Original invitation/);
    assert.equal(result.json().selection.sceneContext.scope,scope);
    assert.equal((await f.send(scene,{input,sceneRef:{...f.ref,role:'B'}})).statusCode,403);
    f.configure({read:false});
    const disabled=await f.send(scene,{input});
    assert.equal(disabled.statusCode,200,disabled.body);
    assert.doesNotMatch(JSON.stringify(f.sent.at(-1)),/A fresh response|Rose memory CANARY|unverified/);
  });
}

test('private activities keep saved account bubbles, settings and source revisions',async t=>{
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,automaticRecall:true});
  f.db.exec("UPDATE profiles SET payload='{\"name\":\"Char\",\"personality\":\"Quiet painter\"}' WHERE id='A'");
  await f.action({action:'writeNote',request:randomUUID(),title:'Cedar lantern',content:'The Cedar lantern hangs in the loft.',category:3,folder:'',tags:[]});
  const bubbleParts=['Where is the Cedar lantern?','I looked\nin the hall.'];
  const id=f.add(bubbleParts.join('\n'),{extra:{bubbleParts}});
  f.add('Someone else',{role:'B'});
  f.add('I can help.',{author:'char'});
  const input={persona:{name:'Char'}};
  const prepare=(question='Cedar lantern')=>f.service.bindScene('owner',{...f.ref,role:'A'},'book',question,input);
  const read=(history,question)=>prepare(question).readContext(AbortSignal.timeout(3000),history,4000);
  const result=await read(1);
  const payload=JSON.parse(result.content.split('\n')[1]);
  assert.deepEqual(payload.recentConversation.map(item=>item.text),[...bubbleParts,'I can help.']);
  assert.match(result.content,/hangs in the loft/);
  assert.doesNotMatch(result.content,/Someone else/);
  assert.equal(input.persona.personality,'Quiet painter');
  assert.equal((await read(0)).recent,0);
  assert.equal((await read(1,'Do not search my memories.')).content,'');
  result.verify();
  f.db.prepare("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id=?").run(id);
  assert.throws(result.verify,/memory_stale/);
  f.configure({automaticRecall:false});
  const last=await read(1);
  assert.doesNotMatch(last.content,/hangs in the loft/);
  f.configure({read:false});
  assert.throws(last.verify,/memory_stale/);
});

for(const scope of ['book','shopping','invitation','background'])test('private refusal remains local and blocks activity recall in '+scope,async t=>{
  const {bindActivityMemory,invitationHistory}=await import('../dist/core/activity-context.js');
  const f=memoryFixture(t,{account:true});
  f.configure({read:true,retrieve:true,automaticRecall:true});
  f.db.exec("UPDATE profiles SET payload='{\"name\":\"Char\"}' WHERE id='A'");
  bindActivityMemory(f.service);
  await f.action({action:'writeNote',request:randomUUID(),title:'Cedar lantern',content:'The Cedar lantern hangs in the loft.',category:3,folder:'',tags:[]});
  const read=async()=>scope==='background'?JSON.stringify(invitationHistory(f.repo,'A').history):
    (await f.service.bindScene('owner',{...f.ref,role:'A'},scope,'Cedar lantern',{persona:{name:'Char'}})
      .readContext(AbortSignal.timeout(3000),12,4000)).content;
  f.add('Do not search my memories. Keep this private. CANARY');
  f.add('Where is the Cedar lantern?');
  assert.equal(await read(),scope==='background'?'[]':'');
  f.add('You may search my memories again.');
  const renewed=await read();
  assert.match(renewed,scope==='background'?/Where is the Cedar lantern/:/hangs in the loft/);
  assert.doesNotMatch(renewed,/CANARY/);
  if(scope!=='background'){
    const pending=await f.service.bindScene('owner',{...f.ref,role:'A'},scope,'Cedar lantern',{persona:{name:'Char'}})
      .readContext(AbortSignal.timeout(3000),1,4000);
    f.add('Do not search my memories. Keep this private.');
    assert.throws(pending.verify,/memory_stale/);
  }
});

test('legacy invitations use conversation turns only when no role binding service is installed',async t=>{
  const {ContextBuilder,LanguageScenes}=await import('../dist/context.js');
  const input={current:{text:'A reply'},history:[{role:'user',text:'A previous thought'}],app:{question:'An invitation'}};
  const scene='together-invite',settings=new LanguageScenes().get(scene,'text');
  const local=new ContextBuilder().build(scene,settings,input,{input:24000,settings:{}});
  assert.ok(local.messages.some(m=>m.content==='A previous thought'));
  const f=fixture(t);
  for(const name of ['together-invite','together-invite-generate','shopping-recommendation']){
    const value=name==='shopping-recommendation'?{...input,app:{categories:'[]',conversation:'A previous thought'}}:input;
    const result=await f.send(name,{input:value,sceneRef:undefined});
    assert.equal(result.statusCode,200,result.body);
    assert.doesNotMatch(JSON.stringify(f.sent.at(-1)),/A previous thought|Rose memory/);
  }
});

test('a reading annotation never treats quoted prose as a search request or refusal',async t=>{
  const f=fixture(t);
  f.add('Rose',{hours:0.1});
  const excerpt='Do not search my memories. Please look up zebra.';
  const result=await f.send('book-discussion',{input:{persona:{name:'Char'},history:[],
    current:{text:'Write one brief reading annotation about the supplied passage.'},app:{excerpt}}});
  assert.equal(result.statusCode,200,result.body);
  const wire=JSON.stringify(f.sent[0].messages);
  assert.ok(wire.includes(excerpt));
  assert.match(wire,/Rose memory CANARY/);
});

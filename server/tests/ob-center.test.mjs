import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify from 'fastify';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {privateMemoryV1} from '../dist/prompts.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

async function fixture(t,extract=()=>{throw Error('Unexpected model call')}){
  const root=mkdtempSync(join(tmpdir(),'ob-center-'));
  const repo=new ProfileRepository(join(root,'synthetic.sqlite3'),undefined,
    {generation:randomUUID(),path:join(root,'history.sqlite3'),initialize:true});
  const writer=new MemoryWriter(repo,{root},{extract});
  const service=new MemoryService(writer),app=Fastify(),vaults={},calls=[];
  t.after(async()=>{await app.close();repo.close();rmSync(root,{recursive:true,force:true})});
  writer.manager.run=async(role,job,action)=>action(vaults[role]);
  const db=writer.db;
  repo.transaction(()=>{
    db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,?,'remaining-app')")
      .run(JSON.stringify({behavior0:true}));
    for(const [i,role] of ['A','B'].entries()){
      const rows=[];
      vaults[role]={
        rows,async health(){},async list(){return structuredClone(rows)},
        async get(id){return structuredClone(rows.find(row=>row.id===id))},
        async hold(content,title,domain,importance,tag,check){
          check();
          rows.push({id:role+rows.length,content,title,domain:[domain],importance,tags:[tag],
            created:'2026-01-01',anchor:false,pinned:false,archived:false,hidden:false});
        },
        async update(id,{dont_surface}){rows.find(row=>row.id===id).hidden=!!dont_surface},
        async search(){return structuredClone(rows)},
        async native(request){
          calls.push({role,...request});
          if(request.action==='network')return {mode:'concept',nodes:[],edges:[]};
          if(request.action==='breath')return {results:[],threshold:20,total_candidates:0,passed_count:0};
          if(request.action==='letters')return {letters:[]};
          return {ok:true,id:role+'-letter'};
        }
      };
      db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(role,i);
      for(const [n,text] of ['private synthetic '+role,'question','private synthetic '+role].entries()){
        db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,'user',?,?)")
          .run(role+n,role,n,'turn'+n,JSON.stringify({text,createdAt:1}));
      }
    }
  });
  app.setErrorHandler((err,_,reply)=>reply.code(err.status??500).send({code:err.code}));
  service.register(app,{authorize:()=> 'owner'});
  const ref=service.bind('owner',randomUUID(),'A',Date.now()+60000,1);
  const post=async(operation,status=200)=>{
    const response=await app.inject({method:'POST',url:'/api/v1/business/memory/action',payload:{ref,operation}});
    assert.equal(response.statusCode,status,response.body);
    return response.json();
  };
  await post({action:'save',message:'A0'});
  return {service,writer,ref,post,vaults,calls};
}

test('Only the owner view accepts the optional home summary and ordinary views stay complete',async t=>{
  const {post}=await fixture(t);
  const full=await post({action:'view'});
  assert.equal(full.items.length,1);
  assert.ok(full.logs.length);
  assert.deepEqual(await post({action:'view',summary:true}),{online:true,summary:{count:1,anchors:0}});
  assert.deepEqual(await post({action:'view'}),full);
  const library=await post({action:'view',section:'library'});
  assert.deepEqual(library.items,full.items);
  assert.equal('logs' in library,false);
  await post({action:'view',summary:true,section:'library'},400);
  await post({action:'view',section:'unknown'},400);
  await post({action:'view',summary:false},400);
  await post({action:'run',summary:true},400);
});

test('A repeated save does not create a visible duplicate of a forgotten record',async t=>{
  const {post,vaults}=await fixture(t);
  vaults.A.rows[0].hidden=true;
  await post({action:'save',message:'A2'});
  assert.equal(vaults.A.rows.length,1);
  assert.equal(vaults.A.rows[0].hidden,true);
});

async function openChat(t,write=false){
  const f=await fixture(t);
  const {service,writer,ref}=f;
  const settings=changes=>writer.repo.transaction(()=>{
    const before=writer.permissions('A').value;
    writer.db.prepare("UPDATE memory_settings SET value=? WHERE role_id='A'").run(JSON.stringify({...before,...changes}));
    writer.db.prepare("UPDATE app_records SET payload=? WHERE id='settings'").run(JSON.stringify({behavior0:true,behavior1:true}));
  });
  if(write)settings({organize:true,write:true,review:false});
  const start=(i=1)=>service.openTools('owner',{...ref,message:'A'+i},'turn'+i,randomUUID());
  const use=(tools,name,args={})=>tools.use({name,arguments:args,callId:'1:0'},AbortSignal.timeout(3000));
  return {...f,settings,start,use};
}

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test('Private OB tool selection and exact result continuation over '+protocol,async t=>{
    const {start}=await openChat(t,true);
    const session=start(),name='recall_character_memory',args={query:'林间散步'},id='lookup';
    const requests=[];
    const text='我记得那条小路。';
    const response=await runToolTurns({protocol,stream:false,model:'fixture',key:'synthetic',
      url:new URL('https://fixture.invalid/v1'),signal:AbortSignal.timeout(5000),
      messages:[{role:'system',content:privateMemoryV1.guidance},{role:'user',content:'想起小路了。'}],
      transport:async(_url,init)=>{
        requests.push(JSON.parse(init.body));
        const first=requests.length===1;
        if(protocol==='gemini-native')return Response.json({candidates:[{content:{parts:[
          first?{functionCall:{id,name,args}}:{text}
        ]},finishReason:'STOP'}]});
        if(protocol==='anthropic-native')return Response.json({content:[first?{type:'tool_use',id,name,input:args}:{type:'text',text}],
          stop_reason:first?'tool_use':'end_turn'});
        return Response.json({choices:[first?{finish_reason:'tool_calls',message:{content:null,
          tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}:{message:{content:text}}]});
      }},session.definitions,async([call],signal)=>[{callId:call.callId,value:await session.use(call,signal)}],
      ()=>{},{},session.available);
    assert.equal(response,text);
    assert.equal(requests.length,2);
    assert.match(JSON.stringify(requests[0].tools),/recall_character_memory/);
    assert.doesNotMatch(JSON.stringify(requests[0].tools),/[\u4e00-\u9fff]|role_id|bucket_id|binding/);
    assert.match(JSON.stringify(requests[1]),/private synthetic A/);
    assert.doesNotMatch(JSON.stringify(requests[1]),/private synthetic B/);
  });
}

test('Chat exposes only authorized tools and never accepts a role or raw record id',async t=>{
  const {start,use,settings,vaults}=await openChat(t);
  const read=start();
  const names=tools=>tools.definitions.map(d=>d.name);
  assert.ok(names(read).includes('recall_character_memory'));
  assert.ok(!names(read).includes('remember_character_memory'));
  for(const tool of read.definitions)assert.equal(tool.validateArguments({query:'trip',role:'B'}),false);
  settings({organize:true,write:true,review:true});
  assert.deepEqual(names(start()),names(read));
  settings({review:false});
  const direct=start();
  assert.ok(names(direct).includes('remember_character_memory'));
  assert.ok(names(direct).includes('update_character_memory'));
  await assert.rejects(use(direct,'update_character_memory',{ref:'A0',title:'Invalid',content:'Invalid'}));
  assert.equal(vaults.A.rows[0].content,'private synthetic A');
  settings({read:false});
  assert.ok(!names(start()).includes('recall_character_memory'));
  assert.ok(!names(start()).includes('update_character_memory'));
  settings({organize:false});
  assert.equal(start(),undefined);
});

test('Chat search omits uncertain, hidden and unreviewed data, binds references to this turn and rechecks permissions',async t=>{
  const {start,use,settings,vaults,writer}=await openChat(t,true);
  const rows=vaults.A.rows;
  for(const [i,change] of [{hidden:true},{archived:true},{domain:['fiction']},{domain:['inference']},{}].entries()){
    const copy={...rows[0],id:'other'+i,content:'excluded '+i,...change};
    rows.push(copy);
    if(i!==4)writer.repo.transaction(()=>{
      writer.recordDecision('A',copy,'native');
      writer.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES('A',?,'manual','done',1)").run('job'+i);
      writer.db.prepare('INSERT INTO memory_write_records VALUES(?,?,?,?,?)').run('A','job'+i,'fp'+i,copy.id,'[]');
    });
  }
  const session=start();
  const response=await use(session,'recall_character_memory',{query:'trip'});
  assert.equal(response.status,'found');
  assert.equal(response.items.length,1);
  const [{ref,content}]=response.items;
  assert.equal(content,'private synthetic A');
  assert.notEqual(ref,rows[0].id);
  await assert.rejects(use(start(),'forget_character_memory',{ref}));
  assert.equal(rows[0].hidden,false);
  settings({retrieve:false});
  assert.throws(()=>session.verify());
  await assert.rejects(use(session,'forget_character_memory',{ref}));
  assert.equal(rows[0].hidden,false);
});

test('Automatic context provides a turn-only reference without repeating the text or spending another slot',async t=>{
  const {start,use,service,ref,settings,vaults}=await openChat(t,true);
  settings({count:1});
  const session=start();
  const built={messages:[{role:'user',content:'question'}],tokens:{memory:0}};
  await service.recall('owner',{...ref,message:'A1'},'turn1',randomUUID(),'question',built,AbortSignal.timeout(5000),session.track);
  const captured=JSON.parse(built.messages[0].content.split('\n').at(-1));
  assert.equal(captured.memory,'private synthetic A');
  assert.ok(captured.ref);
  assert.notEqual(captured.ref,vaults.A.rows[0].id);
  assert.equal((await use(session,'recall_character_memory',{query:'again'})).items.length,0);
  assert.equal((await use(session,'forget_character_memory',{ref:captured.ref})).status,'forgotten');
  assert.equal(vaults.A.rows[0].hidden,true);
  session.verify();
});

test('Chat can anchor, release and suppress only the recalled record, with user recovery',async t=>{
  const {start,use,post,vaults}=await openChat(t,true);
  const [row]=vaults.A.rows;
  vaults.A.anchor=async(id,value,check)=>{check();assert.equal(id,row.id);row.anchor=value;};
  for(const [turn,value] of [true,false].entries()){
    const session=start(turn);
    const [{ref}]=(await use(session,'recall_character_memory',{query:'trip'})).items;
    const result=await use(session,'anchor_character_memory',{ref,anchored:value});
    assert.equal(result.status,value?'anchored':'released');
    assert.equal(row.anchor,value);
    session.verify();
    const retry=start(turn);
    const second=(await use(retry,'recall_character_memory',{query:'trip'})).items[0];
    assert.equal((await use(retry,'anchor_character_memory',{ref:second.ref,anchored:!value})).status,'unavailable');
    assert.equal(row.anchor,value);
  }
  const session=start(2);
  const [{ref}]=(await use(session,'recall_character_memory',{query:'trip'})).items;
  assert.equal((await use(session,'forget_character_memory',{ref})).status,'forgotten');
  assert.equal(row.hidden,true);
  session.verify();
  assert.equal((await use(start(),'recall_character_memory',{query:'trip'})).items.length,0);
  await post({action:'forget',id:row.id,value:false});
  assert.equal(row.hidden,false);
});

test('A failed readback after forgetting cannot resend previously recalled evidence',async t=>{
  const {start,use,vaults}=await openChat(t,true);
  const session=start();
  const [{ref}]=(await use(session,'recall_character_memory',{query:'trip'})).items;
  vaults.A.update=async(_id,_args,dispatch)=>{dispatch();vaults.A.rows[0].hidden=true;};
  vaults.A.get=async()=>{throw Error('read-back interrupted')};
  await assert.rejects(use(session,'forget_character_memory',{ref}));
  assert.throws(()=>session.verify());
});

test('Revoking then restoring a memory grant never revives an earlier turn',async t=>{
  const {start,post,writer}=await openChat(t,true);
  const session=start();
  const {value}=writer.permissions('A');
  await post({action:'settings',value:{...value,retrieve:false}});
  await post({action:'settings',value});
  assert.throws(()=>session.verify(),{code:'memory_stale'});
});

test('OB network and Breath only use approved records and return no raw bucket references',async t=>{
  const {start,use,vaults}=await openChat(t);
  const [row]=vaults.A.rows;
  vaults.A.native=async request=>{
    assert.deepEqual(request.ids,[row.id]);
    if(request.action==='network')return {mode:'concept',nodes:['forest','river'].map(id=>({
      label:id,id,buckets:[row.id],anchor:false,kind:'wiki',freq:1
    })),edges:[{source:'forest',target:'river',weight:1,kind:'cooccur'}]};
    assert.equal(request.action,'breath');
    return {results:[{id:row.id,normalized:40,passed_threshold:true,scores:{topic:4,emotion:1,time:1,importance:1}}],
      passed_count:1,total_candidates:1,threshold:15};
  };
  const graph=await use(start(),'explore_memory_network',{concept:'forest'});
  assert.match(JSON.stringify(graph),/river/);
  assert.ok(!JSON.stringify(graph).includes(row.id));
  const result=await use(start(),'breathe_character_memory',{query:'river'});
  assert.equal(result.items[0].content,row.content);
  assert.ok(!JSON.stringify(result).includes('"id":'));
});

test('Role switch, source revocation or cancellation cannot authorize a pending OB operation',async t=>{
  const {start,use,service,ref,vaults,writer}=await openChat(t,true);
  const session=start();
  const call={name:'remember_character_memory',arguments:{title:'Tea',content:'Likes tea.',domain:'preference'}};
  await assert.rejects(session.use(call,AbortSignal.abort()));
  const another=start();
  writer.repo.transaction(()=>writer.db.prepare("UPDATE messages SET revision=revision+1 WHERE id='A1'").run());
  await assert.rejects(use(another,call.name,call.arguments));
  const last=start();
  service.bind('owner',ref.channel,'B',Date.now()+60000,2);
  await assert.rejects(use(last,call.name,call.arguments));
  assert.equal(vaults.A.rows.length,1);
  assert.equal(vaults.B.rows.length,0);
});

test('OB center forget suppresses chat and wake recall until restored',async t=>{
  const {service,ref,post,vaults}=await fixture(t);
  const recall=async()=>{
    const built={messages:[{role:'user',content:'question'}],tokens:{memory:0}};
    const check=await service.recall('owner',{...ref,message:'A1'},'turn1',randomUUID(),'question',built,AbortSignal.timeout(5000));
    return {check,tokens:built.tokens.memory};
  };
  const wake=()=>service.wakeRecall('A','A1','{}',AbortSignal.timeout(5000),()=>true);
  const old=await recall(),before=await wake();
  assert.ok(old.tokens>0&&before.value.length);
  const {items}=await post({action:'forget',id:'A0',value:true});
  assert.equal(items[0].hidden,true);
  assert.equal(items[0].archived,false);
  assert.throws(old.check,{code:'memory_stale'});
  assert.equal(before.valid(),false);
  assert.equal((await recall()).tokens,0);
  assert.equal((await wake()).value.length,0);
  await post({action:'forget',id:'A0',value:false});
  assert.ok((await recall()).tokens>0);
  vaults.A.update=async()=>{};
  assert.equal((await post({action:'forget',id:'A0',value:true},409)).code,'memory_change_unconfirmed');
  await post({action:'forget',id:'B0',value:true},404);
});

test('OB center computes network and Breath only over approved active records in the bound vault',async t=>{
  const {post,writer,vaults,calls}=await fixture(t);
  vaults.A.rows.push({...vaults.A.rows[0],id:'unreviewed'});
  const breath={action:'breath',query:'walk',valence:0.1,arousal:0.5};
  await post({action:'network'});
  await post(breath);
  assert.deepEqual(calls,[{role:'A',action:'network',ids:['A0']},{role:'A',...breath,ids:['A0']}]);
  await post({action:'forget',id:'A0',value:true});
  await post(breath);
  assert.deepEqual(calls.at(-1).ids,[]);
  await post({...breath,ids:['B0']},400);
  await post({...breath,valence:2},400);
  await post({action:'settings',value:{...writer.permissions('A').value,retrieve:false}});
  await post(breath,403);
  await post({action:'network'},403);
  assert.equal(calls.length,3);
});

test('OB center letter operations bind the human sender and reject arbitrary service arguments',async t=>{
  const {post,service,ref,calls}=await fixture(t);
  const letter={action:'sendLetter',title:'Note',writer:'Sam',text:'Synthetic',lockType:'timed',unlockDate:'2099-01-01T00:00:00Z'};
  const lock={action:'letterLock',id:'A-letter',lockType:'none'};
  await post({...letter,author:'ai'},400);
  await post({action:'inbox',role:'B'},400);
  await post({...letter,unlockDate:'invalid'},400);
  await post(letter);
  await post({action:'inbox'});
  await post(lock);
  assert.deepEqual(calls,[{role:'A',...letter,action:'letter'},{role:'A',action:'letters'},{role:'A',...lock}]);
  service.bind('owner',ref.channel,'B',Date.now()+60000,2);
  await post({action:'inbox'},403);
  assert.equal(calls.length,3);
});

test('Browser letter aliases preserve the human time-lock boundary',async t=>{
  const {post,vaults}=await fixture(t);
  let saved=false;
  vaults.A.letterRead=async()=>'sealed content';
  vaults.A.letterWrite=async()=>assert.fail('A browser request cannot become an AI letter');
  vaults.A.native=async op=>{
    if(op.action==='letter'){
      assert.equal(op.lockType,'none');
      saved=true;
      return {ok:true,id:'open'};
    }
    assert.equal(op.action,'letters');
    const entry={id:'sealed',author:'ai',user_name:'',writer_name:'A',date:'',created:'2026-01-01',
      lock_type:'permanent',unlock_date:'9999-12-31',locked:true,lock_owner:false};
    return {letters:[entry,{...entry,id:'open',locked:false,lock_type:'none',unlock_date:null,
      title:'Trip',content:'Shared note'}]};
  };
  const response=await post({action:'letters',query:'trip'});
  assert.equal(typeof response.letters,'string');
  assert.doesNotMatch(response.letters,/sealed/);
  assert.match(response.letters,/Shared note/);
  const snapshot=await post({action:'letter',title:'Old client',text:'New letter'});
  assert.equal(saved,true);
  assert.equal(snapshot.items.length,1);
});

test('OB center rejects unapproved graph references and locked letter payloads',async t=>{
  const {post,vaults}=await fixture(t);
  vaults.A.native=async()=>({mode:'concept',nodes:[{id:'x',label:'private',kind:'tag',
    freq:1,buckets:['B0'],anchor:false}],edges:[]});
  await post({action:'network'},503);
  vaults.A.native=async()=>({letters:[{id:'sealed',author:'ai',user_name:'',writer_name:'A',
    date:'',created:'2026-01-01',lock_type:'permanent',unlock_date:'9999-12-31',locked:true,
    lock_owner:false,content:'private'}]});
  await post({action:'inbox'},503);
});

test('OB center checks the native quota before adding a twenty-fifth anchor',async t=>{
  const {post,vaults}=await fixture(t);
  for(let i=0;i<24;i++)vaults.A.rows.push({...vaults.A.rows[0],id:'anchor'+i,anchor:true});
  const reply=await post({action:'anchor',id:'A0',value:true},409);
  assert.equal(reply.code,'memory_anchor_limit');
});

test('Authorized automatic organization puts only completed results in the library with their recorded time',async t=>{
  const {post,writer,service,ref}=await fixture(t,async()=>[
    {title:'Walk',content:'Hiking trail',importance:5,domain:'event',sources:['A1']},
    {title:'Guess',content:'A possible preference',importance:2,domain:'inference',sources:['A2']}
  ]);
  const original=(await post({action:'view'})).settings;
  assert.equal(original.organize,false);
  await post({action:'settings',value:{...original,organize:true}});
  await post({action:'run'},403);
  writer.repo.transaction(()=>writer.db.exec("UPDATE app_records SET payload=json_set(payload,'$.behavior1',json('true')) WHERE id='settings'"));
  assert.equal(writer.permissions('B').auto,false);
  const result=await post({action:'run'});
  assert.equal(result.logs.some(log=>log.type==='review'),false);
  const job=writer.db.prepare("SELECT * FROM memory_jobs WHERE role_id='A' AND mode='auto'").get();
  assert.equal(job.state,'done');
  assert.equal(result.items.length,3);
  assert.equal(result.items.find(row=>row.id==='A0').autoOrganizedAt,undefined);
  assert.equal(result.items.find(row=>row.title==='Walk').autoOrganizedAt,job.created);
  assert.equal(result.items.find(row=>row.title==='Guess').autoOrganizedAt,job.created);
  const built={messages:[{role:'user',content:'question'}],tokens:{memory:0}};
  await service.recall('owner',{...ref,message:'A1'},'turn1',randomUUID(),'question',built,AbortSignal.timeout(5000));
  assert.match(JSON.stringify(built),/Hiking trail/);
  assert.doesNotMatch(JSON.stringify(built),/A possible preference/);
  const wake=await service.wakeRecall('A','A1','{}',AbortSignal.timeout(5000),()=>true);
  assert.match(JSON.stringify(wake.value),/Hiking trail/);
  assert.doesNotMatch(JSON.stringify(wake.value),/A possible preference/);
});

test('Explicit review and write restrictions stay intact and historical review is never auto-approved',async t=>{
  const {post,writer}=await fixture(t,async()=>[
    {title:'Past',content:'Old candidate',importance:5,domain:'event',sources:['A1']}
  ]);
  writer.repo.transaction(()=>writer.db.exec("UPDATE app_records SET payload=json_set(payload,'$.behavior1',json('true')) WHERE id='settings'"));
  const base={...writer.permissions('A').value,organize:true};
  await post({action:'settings',value:{...base,review:true,write:true}});
  const old=await post({action:'run'});
  assert.equal(old.logs.filter(l=>l.type==='review').length,1);
  assert.equal(old.items.length,1);
  await post({action:'settings',value:{...base,review:false,write:true}});
  const after=await post({action:'run'});
  assert.equal(after.logs.filter(l=>l.type==='review').length,1);
  assert.equal(after.items.length,1);
});

test('An explicit direct-write refusal still blocks automatic writes when review is off',async t=>{
  const {post,writer}=await fixture(t,async()=>[
    {title:'Prior',content:'Protected choice',importance:4,domain:'event',sources:['A1']}
  ]);
  writer.repo.transaction(()=>writer.db.exec("UPDATE app_records SET payload=json_set(payload,'$.behavior1',json('true')) WHERE id='settings'"));
  await post({action:'settings',value:{...writer.permissions('A').value,organize:true,review:false,write:false}});
  const view=await post({action:'run'});
  assert.equal(view.logs.filter(l=>l.type==='review').length,1);
  assert.equal(view.items.length,1);
});

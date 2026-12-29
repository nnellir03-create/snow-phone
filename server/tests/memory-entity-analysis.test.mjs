import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture,extractClaim} from './memory-15-fixture.mjs';
import {materials} from '../dist/memory/catalog.js';
import {spaceLinks} from '../dist/memory/spaces.js';
import {graphContext} from '../dist/memory/space-graph.js';

const empty={main:null,new:[],merge:[],update:[],links:[]};
const entity=(m,title,domain='fact')=>({title,domain,content:title+' at Cedar',importance:8,credibility:0.85,
  sources:[m.id],tags:['travel'],folder:'Rail/Stops'});
function fixture(t){
  let plan;
  const f=memoryFixture(t,{account:true,extractor:{async extract([m],scope){scope.check();return plan(m,scope)}}});
  f.configure({organize:true,structure:true,budget:8000});
  const run=(fn,text='Cedar at dawn')=>{plan=fn;f.add(text);return extractClaim(f)};
  return {...f,run};
}
for(const shared of [false,true])test('Structured batch stores weighted links and scoped entities '+shared,async t=>{
  const f=fixture(t);
  const space=shared?(await f.action({action:'spaceCreate',name:'Rail'})).spaces.choices[0].id:'private:A';
  if(shared)await f.action({action:'spaceBind',target:space});
  await f.run(m=>({...empty,main:entity(m,'Journey','event'),new:[entity(m,'Elm'),entity(m,'Ash')],
    links:['new1','new2'].map(target=>({source:'main',target,type:'related',description:'visit',weight:0.7,sources:[m.id]}))}));
  assert.equal(materials(f.writer,'A').length,3);
  assert.equal(materials(f.writer,'B').length,0);
  assert.equal(f.records.A.length,0);
  assert.equal(materials(f.writer,'A')[0].credibility,0.85);
  assert.deepEqual(spaceLinks(f.writer,space).map(e=>e.weight),[0.7,0.7]);
  const view=await f.action({action:'view',section:'manage'});
  assert.equal(view.items.filter(i=>i.folder==='Rail/Stops'&&i.tags.includes('travel')).length,3);
  await f.run(()=>({}));
  assert.equal(materials(f.writer,'A').length,3);
});
test('Private retrieval caps excerpts, exposes duplicate counts and checks versions',async t=>{
  const f=fixture(t);
  for(let i=0;i<16;i++)await f.run(m=>[{title:'Cedar',content:'Cedar '+i+'x'.repeat(900),importance:6,domain:'event',sources:[m.id]}]);
  const ctx=graphContext(f.writer,'A','private:A',[{author:'user',text:'Cedar',id:'q'}],8000);
  assert.equal(ctx.related.length,15);
  assert.equal(ctx.related[0].duplicateCount,16);
  assert.ok(ctx.related.every(r=>r.content.length<=150));
  f.db.exec("UPDATE memory_entities SET folder='changed'");
  assert.throws(ctx.verify);
});

test('Provider accepts only complete account objects and preserves evidence and controls',async()=>{
  const {MemoryExtractor}=await import('../dist/memory/jobs.js');
  const m={id:'m',revision:1,author:'user',text:'小林 🌙'};
  const sent=[];
  let output;
  const model=new MemoryExtractor({snapshot:(_revision,scene)=>({model:scene,protocol:'openai-compatible',
    base:'https://synthetic.example.test/v1/',key:'synthetic',parameters:{tokens:4096}})},async(_url,init)=>{
    sent.push(JSON.parse(init.body));
    return Response.json({choices:[{message:{role:'assistant',content:JSON.stringify(output)},finish_reason:'stop'}]});
  });
  const call=()=>model.extract([m],{role:'A',job:'test',check:()=>true,accountGraph:true,preferences:'原文'});
  output={};
  assert.deepEqual(await call(),empty);
  assert.match(sent[0].messages[0].content,/main.*merge.*links/);
  assert.doesNotMatch(sent[0].messages[0].content,/原文|小林/);
  assert.deepEqual(JSON.parse(sent[0].messages[1].content),{messages:[m],selectionPreferences:'原文'});
  for(output of [[],{main:null},{...empty,extra:true},{...empty,new:[{...entity(m,'Elm'),credibility:2}]},
    {...empty,update:[{...entity(m,'Elm'),reason:'changed',update:'Elm'}]},
    {...empty,links:[{source:'main',target:'new1',weight:'0.5',description:'x',type:'related',sources:['m']}]}])
    await assert.rejects(call());
  assert.equal(sent.length,7);
});

test('Only reviewed, directly cited profile facts append and a changed lock wins',async t=>{
  const f=fixture(t);
  const set=(revision,markdown,locked)=>f.action({action:'spaceProfile',space:'private:A',revision,markdown,locked,automatic:true});
  await set(0,'Original',false);
  const plan=m=>({...empty,new:[{...entity(m,'Cedar'),content:m.text}],profile:['new1']});
  await f.run(plan,'Cedar opens early');
  const view=()=>f.action({action:'view',section:'manage'});
  assert.equal((await view()).spaces.markdown,'Original\n- Cedar opens early');
  f.configure({review:true});
  const draft=await f.run(plan,'Cedar closes late');
  const review=draft.logs.find(l=>l.type==='review');
  assert.deepEqual(review.profileEntries,[0]);
  await set(2,'Manual',true);
  await f.action({action:'approve',job:review.job});
  assert.equal((await view()).spaces.markdown,'Manual');
  await assert.rejects(f.run(m=>({...empty,new:[entity(m,'Invented')],profile:['new1']})),/profile evidence/);
});

test('Selected batches use no other dialogue, require review and reject stale edge endpoints',async t=>{
  const f=fixture(t);
  await f.run(m=>({...empty,new:[entity(m,'Elm')]}));
  f.add('Unselected secret');
  const selection=Array.from({length:5},(_,i)=>({id:f.add('Elm train '+i),revision:1}));
  let inspected=false;
  f.writer.extractor.extract=async(messages,scope)=>{
    assert.deepEqual(scope.background,[]);
    assert.equal(scope.related[0].title,'Elm');
    assert.equal(scope.related[0].content,'');
    assert.doesNotMatch(JSON.stringify(scope),/Unselected secret/);
    assert.deepEqual(messages.map(m=>m.id),selection.map(r=>r.id));
    inspected=true;
    return {...empty,new:[entity(messages[0],'Trip')],links:[{source:'new1',target:'prior1',weight:0.3,
      description:'route',type:'partOf',sources:[messages[0].id]}]};
  };
  await f.action({action:'spaceQueue',space:'private:A',selection});
  const result=await f.action({action:'spaceCheck',space:'private:A'});
  assert.ok(inspected);
  const job=result.logs.find(l=>l.type==='review').job;
  f.db.exec("UPDATE memory_entities SET folder='Manual'");
  await assert.rejects(f.action({action:'approve',job}),/memory_stale/);
  assert.equal(materials(f.writer,'A').length,1);
  assert.equal(spaceLinks(f.writer,'private:A').length,0);
});

test('Group references survive merge, update, main, alias and link ordering in one transaction',async t=>{
  const f=fixture(t);
  await f.run(m=>({...empty,new:['Elm','Elm station','Ash'].map(n=>({...entity(m,n),tags:['Cedar']}))}));
  const draft=await f.run((m,{related})=>{
    const ref=title=>related.find(n=>n.title===title).reference;
    return {...empty,merge:[{...entity(m,'Elm'),merge:[ref('Elm'),ref('Elm station')],reason:'same station'}],
      update:[{...entity(m,'Ash'),update:ref('Ash'),reason:'rescheduled'}],
      main:entity(m,'Journey','event'),new:[entity(m,'Cedar'),{...entity(m,'Pine'),aliasFor:'new1'}],
      links:[['merge1','update1'],['main','new2']].map(([source,target])=>({source,target,
        description:'route',weight:0.4,type:'related',sources:[m.id]}))};
  },'Cedar is also known as Pine');
  const review=draft.logs.find(l=>l.type==='review');
  assert.equal(review.review.length,5);
  assert.equal(review.reviewLinks.length,2);
  await f.action({action:'approve',job:review.job});
  const active=materials(f.writer,'A').filter(m=>!m.archived);
  assert.equal(active.length,4);
  assert.deepEqual(active.find(m=>m.title==='Cedar').identity.aliases,['Pine']);
  const name=id=>active.find(n=>n.id===id).title;
  assert.deepEqual(spaceLinks(f.writer,'private:A').map(e=>name(e.source)+'>'+name(e.target)).sort(),['Elm>Ash','Journey>Cedar']);
});

test('An empty object completes even under review and a late edge conflict rolls back every write',async t=>{
  const f=fixture(t);
  f.configure({review:true});
  const view=await f.run(()=>({}));
  assert.equal(view.logs[0].type,'done');
  f.configure({review:false});
  await assert.rejects(f.run(m=>{
    const edge={source:'new1',target:'new2',weight:0.3,description:'visit',type:'related',sources:[m.id]};
    return {...empty,new:[entity(m,'Elm'),entity(m,'Ash')],links:[edge,edge]};
  }),/memory_stale/);
  for(const table of ['memory_entities','memory_relations','memory_write_records'])
    assert.equal(f.db.prepare('SELECT count(*) n FROM '+table).get().n,0);
});

test('Authorized reply contributes to retrieval, with no tool payload and no title overwrite',async t=>{
  const f=fixture(t);
  await f.run(m=>({...empty,new:[entity(m,'Elm')]}));
  const turns=Array.from({length:5},(_,i)=>{
    const turn=f.add('next stop '+i,{hours:0});
    f.add('Tools must stay out',{turn,author:'char',hours:0,extra:{kind:'tool'}});
    f.add(i===4?'Elm':'Noted',{turn,author:'char',hours:0});
    return turn;
  });
  let checked=false;
  f.writer.extractor.extract=async(messages,scope)=>{
    assert.deepEqual(messages.map(m=>m.id),turns);
    assert.equal(scope.related[0].title,'Elm');
    assert.doesNotMatch(JSON.stringify(scope.background),/Tools must stay out/);
    checked=true;
    return {...empty,new:[{...entity(messages[0],'Elm'),content:'Elm near the river'}]};
  };
  await f.action({action:'spaceCheck',space:'private:A'});
  assert.ok(checked);
  assert.equal(materials(f.writer,'A').filter(m=>m.title==='Elm'&&!m.archived).length,2);
  assert.equal((await f.action({action:'search',query:'Elm'})).items.length,2);
});

for(const mode of ['enabled','off','zero','unavailable','stale'])test('Candidate semantic channel: '+mode,async t=>{
  const requests=[];
  let f,plan,related;
  const encoder={version:'synthetic',dimensions:2,async encode(inputs,signal,bg,verify){
    requests.push(...inputs);
    if(mode==='stale'&&inputs[0].startsWith('query:'))f.configure({read:false});
    verify?.();
    if(mode==='unavailable'&&inputs[0].startsWith('query:'))throw Error('offline');
    return inputs.map(()=>new Float32Array([1,0]));
  }};
  f=memoryFixture(t,{account:true,encoder,extractor:{async extract([m],scope){
    related=scope.related;return plan(m);
  }}});
  f.configure({organize:true,hybrid:{enabled:mode!=='off',lexical:mode==='zero'?1:0,
    tags:0,links:0,semantic:mode==='zero'?0:1}});
  plan=m=>({...empty,new:[entity(m,'Tulip')]});
  f.add('Tulip at Cedar');
  await extractClaim(f);
  await f.action({action:'indexBatch'});
  requests.length=0;
  plan=()=>({});
  f.add('The railway timetable changed');
  const run=()=>extractClaim(f);
  if(mode==='stale'){await assert.rejects(run);assert.equal(related,undefined);return}
  const result=await run();
  assert.equal(!!result.logs[0].semanticUnavailable,mode==='unavailable');
  assert.equal(requests.length,['enabled','unavailable'].includes(mode)?1:0);
  assert.deepEqual(related?.map(r=>r.title)??[],mode==='enabled'?['Tulip']:[]);
});

test('A links-only proposal retains its directed endpoints across review without creating new entities',async t=>{
  const f=fixture(t);
  await f.run(m=>({...empty,new:[entity(m,'Elm'),entity(m,'Ash')]}));
  f.configure({review:true});
  const result=await f.run((m,{related})=>({...empty,links:[{
    source:related.find(n=>n.title==='Ash').reference,target:related.find(n=>n.title==='Elm').reference,
    type:'before',description:'Order of stops',weight:0.65,sources:[m.id]}]}),'Ash comes before Elm');
  const review=result.logs.find(l=>l.type==='review');
  assert.deepEqual(review.review,[]);
  assert.equal(review.reviewLinks.length,1);
  assert.equal(spaceLinks(f.writer,'private:A').length,0);
  f.writer.extractor.extract=assert.fail;
  await f.action({action:'approve',job:review.job});
  const nodes=materials(f.writer,'A');
  assert.equal(nodes.length,2);
  assert.deepEqual(spaceLinks(f.writer,'private:A').map(e=>({...e})),[{
    source:nodes.find(n=>n.title==='Ash').id,target:nodes.find(n=>n.title==='Elm').id,
    type:'before',weight:0.65,description:'Order of stops'}]);
});

test('A shared semantic query rechecks the approved route on resend and never indexes passages during extraction',async t=>{
  const {CloudEmbeddings}=await import('../dist/memory/cloud.js');
  let approved=true,phase='seed',plan;
  const calls=[];
  const cloud=new CloudEmbeddings({isApproved:()=>approved,snapshot:()=>({base:'https://synthetic.example.test/v1/',
    protocol:'openai-compatible',id:'route',revision:1,key:'synthetic-only'})},async(url,req)=>{
    const {input}=JSON.parse(req.body);
    calls.push({phase,input,first:req.beforeSend()});
    if(phase==='query'){
      approved=false;
      calls.at(-1).second=req.beforeSend();
      throw Error('withdrawn');
    }
    return Response.json({data:input.map((_,index)=>({index,embedding:[1,0]}))});
  });
  const f=memoryFixture(t,{account:true,cloud,extractor:{async extract([m],scope){return plan(m,scope)}}});
  f.configure({organize:true});
  const space=(await f.action({action:'spaceCreate',name:'Rail'})).spaces.choices[0].id;
  const view=await f.action({action:'spaceBind',target:space});
  const weights={enabled:true,lexical:0,tags:0,links:0,semantic:1};
  await f.action({action:'spacePolicy',space,weights,revision:0,
    embedding:{model:'test',dimensions:2,provider:view.spaces.provider.provider}});
  plan=m=>({...empty,new:[entity(m,'Tulip')]});
  f.add('Tulip at Cedar');
  await extractClaim(f);
  await f.action({action:'indexBatch'});
  phase='query';
  plan=(_m,scope)=>{assert.equal(scope.related,undefined);return {}};
  f.add('Railway timetable changed');
  const result=await extractClaim(f);
  assert.equal(result.logs[0].semanticUnavailable,true);
  const queries=calls.filter(c=>c.phase==='query');
  assert.equal(queries.length,1);
  assert.equal(queries[0].first,true);
  assert.equal(queries[0].second,false);
  assert.match(queries[0].input[0],/^query: Railway timetable changed/);
  assert.doesNotMatch(JSON.stringify(queries),/Tulip|passage:/);
  assert.doesNotMatch(JSON.stringify(result),/synthetic-only/);
});

for(const shared of [false,true]){
  async function scoped(t){
    const f=fixture(t);
    const space=shared?(await f.action({action:'spaceCreate',name:'Review'})).spaces.choices[0].id:'private:A';
    if(shared)await f.action({action:'spaceBind',target:space});
    const snapshot=()=>['memory_entities','memory_relations','memory_space_edges','memory_write_records','memory_spaces']
      .map(table=>f.db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());
    return {...f,space,snapshot};
  }
  for(const incoming of [false,true])for(const change of ['type','weight','description','identical'])
    test('Redirected edges preserve all attributes or roll back '+[shared,incoming,change],async t=>{
      const f=await scoped(t);
      await f.action({action:'spaceProfile',space:f.space,revision:0,markdown:'Original',automatic:true,locked:false});
      await f.run(m=>{
        const links=['new1','new2'].map(id=>({source:incoming?'new3':id,target:incoming?id:'new3',
          type:'before',weight:0.8,description:'Confirmed',sources:[m.id]}));
        if(change!=='identical')links[1][change]={type:'related',weight:0.4,description:'Different'}[change];
        return {...empty,new:['Cedar','Elm','Ash'].map(n=>entity(m,n)),links};
      },'Cedar Elm Ash');
      const before=f.snapshot();
      const view=await f.run((m,{related})=>({...empty,merge:[{...entity(m,'Cedar'),content:m.text,
        merge:['Cedar','Elm'].map(n=>related.find(r=>r.title===n).reference),reason:'Same station'}],profile:['merge1']}),'Cedar and Elm are one station');
      const job=view.logs.find(l=>l.type==='review').job;
      const approve=()=>f.action({action:'approve',job});
      if(change!=='identical'){
        await assert.rejects(approve,/memory_stale/);
        assert.deepEqual(f.snapshot(),before);
        return;
      }
      await approve();
      const active=materials(f.writer,'A').filter(n=>!n.archived);
      assert.equal(active.length,2);
      const id=title=>active.find(n=>n.title===title).id;
      assert.deepEqual(spaceLinks(f.writer,f.space).map(e=>({...e})),[{source:id(incoming?'Ash':'Cedar'),
        target:id(incoming?'Cedar':'Ash'),type:'before',weight:0.8,description:'Confirmed'}]);
    });
  for(const mode of ['first','last','cached','retry','legacy','identity'])test('Alias conflicts check the entire batch '+[shared,mode],async t=>{
    const f=await scoped(t);
    const before=f.snapshot();
    const run=()=>f.run(m=>{
      const base=entity(m,'Cedar'),alias={...entity(m,'Pine'),aliasFor:'new1'};
      const other={...entity(m,'ＰＩＮＥ'),content:'Independent name'};
      if(mode==='identity'){other.title='Station';other.details={entity:'Pine'}}
      return {...empty,new:mode==='first'?[base,alias,other]:[base,other,alias]};
    },'Cedar is also known as Pine');
    if(['first','last','identity'].includes(mode))await assert.rejects(run(),/memory_stale/);
    else{
      const view=await f.run(m=>({...empty,new:[entity(m,'Cedar'),{...entity(m,'Pine'),aliasFor:'new1'}]}),'Cedar is also known as Pine');
      const job=view.logs.find(l=>l.type==='review').job;
      const cached=JSON.parse(f.db.prepare('SELECT candidates FROM memory_jobs WHERE id=?').get(job).candidates);
      cached.items.push({...cached.items[0],title:'PINE',content:'Different record'});
      f.db.prepare('UPDATE memory_jobs SET candidates=?,state=? WHERE id=?')
        .run(JSON.stringify(mode==='legacy'?cached.items:cached),mode==='retry'?'failed':'review',job);
      await assert.rejects(f.action({action:mode==='retry'?'retry':'approve',job}),/memory_stale/);
    }
    assert.deepEqual(f.snapshot(),before);
  });
}

for(const shared of [false,true])test('An established alias remains reserved when a later batch introduces a separate title '+shared,async t=>{
  const f=fixture(t);
  if(shared){
    const space=(await f.action({action:'spaceCreate',name:'Archive'})).spaces.choices[0].id;
    await f.action({action:'spaceBind',target:space});
  }
  const draft=await f.run(m=>({...empty,new:[entity(m,'Cedar'),{...entity(m,'Pine'),aliasFor:'new1'}]}),'Cedar is also known as Pine');
  await f.action({action:'approve',job:draft.logs.find(l=>l.type==='review').job});
  const before=materials(f.writer,'A');
  assert.deepEqual(before[0].identity.aliases,['Pine']);
  await assert.rejects(f.run(m=>({...empty,new:[{...entity(m,'PINE'),content:'Separate station'}]}),'Pine station'),/memory_stale/);
  assert.deepEqual(materials(f.writer,'A'),before);
});

test('Review follows redirected prior references and drops profile entries derived from stale merges',async t=>{
  const f=fixture(t);
  await f.action({action:'spaceProfile',space:'private:A',revision:0,automatic:true,locked:false,markdown:'Original'});
  await f.run(m=>({...empty,new:['Cedar','Elm','Ash'].map(n=>entity(m,n))}),'Cedar Elm Ash');
  const draft=await f.run((m,{related})=>{
    const ref=title=>related.find(n=>n.title===title).reference;
    return {...empty,merge:[{...entity(m,'Station'),content:m.text,merge:[ref('Cedar'),ref('Elm')],reason:'Private rationale'}],
      links:[{source:ref('Cedar'),target:ref('Ash'),description:'Private edge',type:'before',weight:0.7,sources:[m.id]}],
      profile:['merge1']};
  },'Cedar Elm Ash combined');
  const review=draft.logs.find(l=>l.type==='review');
  assert.deepEqual(review.profileEntries,[0]);
  assert.equal(review.reviewLinks[0].description,'Private edge');
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.version',2) WHERE id=?")
    .run(materials(f.writer,'A').find(n=>n.title==='Elm').id);
  const log=(await f.action({action:'view',section:'organizer'})).logs.find(l=>l.job===review.job);
  assert.deepEqual(log.review,[{unavailable:true}]);
  assert.deepEqual(log.reviewLinks,[{unavailable:true}]);
  assert.deepEqual(log.profileEntries,[]);
  assert.doesNotMatch(JSON.stringify(log),/Private rationale|Private edge|combined/);
  await assert.rejects(f.action({action:'approve',job:review.job}),/memory_stale/);
  assert.equal((await f.action({action:'view',section:'manage'})).spaces.markdown,'Original');
});

test('Account extraction credibility survives export and reimport',async t=>{
  const f=fixture(t);
  await f.run(m=>({...empty,new:[entity(m,'Elm')]}));
  const file=await f.action({action:'exportMemories'});
  assert.equal(file.memories[0].credibility,0.85);
  const target=fixture(t);
  const {preview}=await target.action({action:'previewImport',file});
  const {transfers}=await target.action({action:'importMemories',file,preview,confirm:true});
  await target.action({action:'reviewTransfer',batch:transfers[0].id,confirm:true});
  assert.equal((await target.action({action:'exportMemories'})).memories[0].credibility,0.85);
});

test('Review invalidates a stale profile append without blocking independent records',async t=>{
  const f=fixture(t);
  const profile={action:'spaceProfile',space:'private:A',automatic:true};
  await f.action({...profile,revision:0,locked:false,markdown:'Original'});
  f.configure({review:true});
  const draft=await f.run(m=>({...empty,new:[{...entity(m,'Cedar'),content:m.text}],profile:['new1']}),'Cedar opens early');
  const {job}=draft.logs.find(l=>l.type==='review');
  await f.action({...profile,revision:1,locked:true,markdown:'Manual'});
  const view=await f.action({action:'view',section:'organizer'});
  const log=view.logs.find(l=>l.job===job);
  assert.deepEqual(log.profileEntries,[]);
  assert.equal(log.profileSkipped,true);
  await f.action({action:'approve',job});
  assert.equal((await f.action({action:'view',section:'manage'})).spaces.markdown,'Manual');
});
for(const change of ['pin','anchor','locked','structure','switch','source'])test('Whole batch rechecks '+change,async t=>{
  const f=fixture(t);
  await f.run(m=>({...empty,new:['Cedar','Elm'].map(n=>entity(m,n))}),'Cedar Elm');
  const original=materials(f.writer,'A');
  let message;
  const draft=await f.run((m,{related})=>{
    message=m.id;
    return {...empty,main:entity(m,'Journey','event'),merge:[{...entity(m,'Station'),reason:'Consolidate',
      merge:related.map(r=>r.reference)}],links:[{source:'main',target:'merge1',description:'route',type:'related',weight:0.5,sources:[m.id]}]};
  },'Cedar Elm combined');
  const {job}=draft.logs.find(l=>l.type==='review');
  const id=original[0].id;
  if(change==='structure')f.configure({structure:false});
  else if(change==='switch'){
    const target=(await f.action({action:'spaceCreate',name:'Other'})).spaces.choices[0].id;
    await f.action({action:'spaceBind',target});
  }else if(change==='source')f.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(message);
  else if(change==='locked')(await import('../dist/memory/catalog.js')).setLabel(f.writer,'A',id,{locked:true});
  else{
    await assert.rejects(f.action({action:change,id,value:true}),/memory_forbidden/);
    // A real protection change must still invalidate every item in the batch.
    if(change==='pin')await f.action({action:'archive',space:original[0].space,version:original[0].version,id,value:true});
    else (await import('../dist/memory/catalog.js')).setLabel(f.writer,'A',id,{locked:true});
  }
  const log=(await f.action({action:'view',section:'organizer'})).logs.find(l=>l.job===job);
  if(change==='switch')assert.equal(log,undefined);
  else assert.doesNotMatch(JSON.stringify(log),/Consolidate|route/);
  await assert.rejects(f.action({action:'approve',job}));
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_write_records WHERE job=?').get(job).n,0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_entities').get().n,2);
  assert.deepEqual(spaceLinks(f.writer,'private:A'),[]);
});

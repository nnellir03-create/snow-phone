import test from 'node:test';
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {memoryFixture,extractClaim} from './memory-15-fixture.mjs';
import {advancedHits} from '../dist/memory/query.js';

const view={action:'view',section:'manage'};
async function setup(t,categorize){
  let plan;
  const f=memoryFixture(t,{account:true,extractor:{categorize,async extract([m],scope){
    scope.check();
    const out=typeof plan==='function'?await plan(scope):plan;
    return out.map(item=>({title:'Cedar',content:m.text,domain:'fact',importance:6,sources:[m.id],...item}));
  }}});
  f.configure({organize:true,read:true,retrieve:true,structure:true,advancedQueries:true,write:true,review:false,budget:6000});
  const space=(await f.action({action:'spaceCreate',name:'Library'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:space});
  const run=(text,items=[{}])=>{plan=items;f.add(text);return extractClaim(f)};
  const active=async()=> (await f.action(view)).items.filter(i=>!i.archived);
  const approve=v=>f.action({action:'approve',job:v.logs.find(l=>l.type==='review').job});
  return {...f,run,space,active,approve};
}
test('Related shared entities merge only after approval and redirect inbound and outbound graph edges',async t=>{
  const f=await setup(t);
  await f.run('Cedar station opens early');
  await f.run('Cedar station opens at dawn',[{title:'Cedar station'}]);
  await f.run('Elm ticket office',[{title:'Elm'}]);
  const nodes=await f.active();
  const [a,b,c]=['Cedar','Cedar station','Elm'].map(title=>nodes.find(r=>r.title===title).id);
  for(const [source,target] of [[a,c],[c,b],[a,b]])
    await f.action({action:'spaceLink',space:f.space,source,target,remove:false});
  const result=await f.run('Cedar station opens at dawn every day',({related})=>{
    assert.deepEqual(related.map(r=>r.title).sort(),['Cedar','Cedar station']);
    return [{merge:related.map(r=>r.reference)}];
  });
  assert.equal((await f.active()).length,3);
  await f.approve(result);
  const data=await f.action(view);
  assert.equal(data.items.filter(i=>i.archived).length,2);
  const id=data.items.find(i=>!i.archived&&i.title==='Cedar').id;
  assert.deepEqual(data.spaces.links.map(l=>l.source+'>'+l.target).sort(),[id+'>'+c,c+'>'+id].sort());
});
test('An explicit unique update replaces only the right entity and ambiguous changes require review',async t=>{
  const f=await setup(t);
  await f.run('Cedar departs at noon');
  const [old]=await f.active();
  await f.run('Correction: Cedar departs at three',[{update:'prior1'}]);
  const [next]=await f.active();
  assert.notEqual(next.id,old.id);
  assert.equal((await f.active()).length,1);
  const pending=await f.run('Maybe Cedar departs at four?',[{update:'prior1'}]);
  assert.ok(pending.logs.some(l=>l.type==='review'));
  await f.action({action:'label',ids:[next.id],tags:['changed']});
  await assert.rejects(f.approve(pending));
  assert.equal((await f.active())[0].id,next.id);
});
for(const [message,content] of [
  ...['I retract that.','That is incorrect.','I am not sure.','Correction: Cedar departs at four.']
    .map(tail=>['Correction: Cedar departs at three. '+tail,'Cedar departs at three']),
  ['Correction: Cedar departs at three according to Maple','Cedar departs at three according to Maple'],
  ['Correction: Cedar Grove departs at three','Cedar Grove departs at three'],
  ['Correction: Cedar says Maple departs at three','Cedar says Maple departs at three'],
  ['Correction: Cedar lives in Oslo','Cedar lives in Oslo'],
  ['Cedar departs at noon. Correction: Maple departs at three','Maple departs at three'],
  ['Correction: Maple accompanies Cedar','Maple accompanies Cedar'],
  ['Correction: Cedarwood departs at three','Cedarwood departs at three'],
  ['Correction: Maple departs at three. Cedar departs at noon','Cedar departs at noon']
])test('Shared correction must name the target in the corrected claim: '+message,async t=>{
  const f=await setup(t);
  await f.run('Cedar departs at noon');
  const [old]=await f.active();
  const pending=await f.run(message,[{content,update:'prior1'}]);
  assert.deepEqual((await f.active()).map(i=>i.id),[old.id]);
  assert.ok(pending.logs.some(l=>l.type==='review'));
});

for(const message of ['Cedar and Maple are friends','Cedar met Elm. Elm is also known as Maple'])
  test('Inline aliases require direct evidence for the exact pair: '+message,async t=>{
    const f=await setup(t);
    await assert.rejects(f.run(message,[{details:{entity:'Cedar',aliases:['Maple']}}]));
    assert.equal((await f.active()).length,0);
    assert.equal(advancedHits(f.service,'A',[],{title:'Maple'}).length,0);
  });

for(const tail of ['我收回这句话。','刚才说错了。','更正：小林住在广州。','据小王说'])
  test('Contested Chinese correction keeps the original active: '+tail,async t=>{
    const f=await setup(t);
    await f.run('小林住在北京',[{title:'小林'}]);
    const statement='小林住在上海'+(tail.startsWith('据')?tail:'');
    const draft=await f.run('更正：'+statement+(tail.startsWith('据')?'':'。'+tail),[
      {title:'小林',content:statement,update:'prior1'}]);
    assert.ok(draft.logs.some(l=>l.type==='review'));
    assert.deepEqual((await f.active()).map(i=>i.text),['小林住在北京']);
  });

for(const inline of [true,false])for(const tail of ['我收回这句话。','I retract that.','I take that back.','That was a joke.']){
  test('Retracted alias is rejected before review: '+tail+' inline='+inline,async t=>{
    const f=await setup(t);
    const [entity,alias,claim]=tail.startsWith('我')?['小林','木木','小林又名木木。']:['Cedar','Pine','Cedar is also known as Pine. '];
    if(!inline)await f.run(entity,[{title:entity}]);
    await assert.rejects(f.run(claim+tail,[inline?{title:entity,details:{entity,aliases:[alias]}}:
      {title:alias,aliasFor:'prior1'}]),/memory_stale/);
    assert.equal(advancedHits(f.service,'A',[],{title:alias}).length,0);
  });
}

test('A model cannot omit a later user retraction in the same correction batch',async t=>{
  const f=await setup(t);
  await f.run('Cedar departs at noon');
  f.add('Correction: Cedar departs at three');
  const draft=await f.run('I retract that.',[{update:'prior1'}]);
  assert.ok(draft.logs.some(l=>l.type==='review'));
  assert.deepEqual((await f.active()).map(i=>i.text),['Cedar departs at noon']);
});

test('A model cannot omit a later user retraction in the same alias batch',async t=>{
  const f=await setup(t);
  await f.run('Cedar lives in Oslo');
  f.add('Cedar is also known as Pine');
  await assert.rejects(f.run('I take that back.',[{title:'Pine',aliasFor:'prior1'}]),/memory_stale/);
  assert.deepEqual((await f.active())[0].tags,[]);
});

for(const tail of ['上一条消息无效。','Ignore my last message.','Pretend I never wrote that.','我刚才讲错了。','Cancel that.']){
  test('An unparsed follow-up cannot be skipped for a correction: '+tail,async t=>{
    const f=await setup(t);
    await f.run('小林住在北京',[{title:'小林'}]);
    f.add('更正：小林住在上海');
    const draft=await f.run(tail,[{title:'小林',update:'prior1'}]);
    assert.deepEqual((await f.active()).map(i=>i.text),['小林住在北京']);
    assert.ok(draft.logs.some(l=>l.type==='review'));
  });
  for(const inline of [true,false])test('Unparsed alias follow-up: '+tail+' inline='+inline,async t=>{
    const f=await setup(t);
    if(!inline)await f.run('Cedar lives in Oslo');
    f.add('Cedar is also known as Pine');
    await assert.rejects(f.run(tail,[inline?{details:{entity:'Cedar',aliases:['Pine']}}:
      {title:'Pine',aliasFor:'prior1'}]),/memory_stale/);
    assert.equal(advancedHits(f.service,'A',[],{title:'Pine'}).length,0);
  });
}

test('Mismatched existing title and identity cannot accept an alias',async t=>{
  const f=await setup(t);
  await f.run('Cedar met Elm',[{title:'Cedar',details:{entity:'Elm'}}]);
  await assert.rejects(f.run('Elm is also known as Maple',[{title:'Maple',aliasFor:'prior1'}]),/memory_stale/);
  assert.deepEqual((await f.active())[0].tags,['Elm']);
});

test('Inline update cannot use an existing mismatched identity to relabel the old title',async t=>{
  const f=await setup(t);
  await f.run('Cedar met Elm',[{title:'Cedar',details:{entity:'Elm'}}]);
  await assert.rejects(f.run('Elm is also known as Maple',[
    {title:'Elm',update:'prior1',details:{entity:'Elm',aliases:['Maple']}}]),/memory_stale/);
  assert.equal((await f.active())[0].title,'Cedar');
});

for(const value of ['19 pm','0 am','13:10 pm','25:00','12:60','99点','下午19点'])
  test('Invalid time requires review: '+value,async t=>{
    const f=await setup(t);
    await f.run('Cedar departs at noon');
    const draft=await f.run('Correction: Cedar departs at '+value,[{update:'prior1'}]);
    assert.ok(draft.logs.some(l=>l.type==='review'));
    assert.equal((await f.active())[0].text,'Cedar departs at noon');
  });

for(const value of ['12 am','7:30 pm','19:00','下午三点半','二十三点'])
  test('Valid clock time can replace a matching departure: '+value,async t=>{
    const f=await setup(t);
    await f.run('Cedar departs at noon');
    const content='Cedar departs at '+value;
    await f.run('Correction: '+content,[{content,update:'prior1'}]);
    assert.equal((await f.active())[0].text,content);
  });

for(const followup of ['Maple lives in Oslo.','We are meeting tomorrow.','我们明天见面。'])
test('An independent later fact does not block an explicit correction: '+followup,async t=>{
  const f=await setup(t);
  await f.run('Cedar departs at noon');
  f.add('Correction: Cedar departs at three');
  await f.run(followup,[{update:'prior1'}]);
  assert.deepEqual((await f.active()).map(i=>i.text),['Correction: Cedar departs at three']);
});

for(const [tail,independent] of [
  ['Neither lives in Rome.',false],['Either lives in Rome.',false],['Mother lives in Lima.',false],
  ['小孩住在广州。',false],['老人住在广州。',false],['阿姨住在广州。',false],['老公住在广州。',false],
  ['Alice lives in Rome.',true],['老王住在广州。',true],['阿明住在广州。',true],
  ['He lives in Lima.',false],['She lives in Paris.',false],['They live in Paris.',false],
  ['他现在住在广州。',false],['她本人住在广州。',false],['那个人住在广州。',false],
  ['本人住在广州。',false],['对方住在广州。',false],['Maple lives in Lima.',true],['小王住在广州。',true]
])test('A follow-up must clearly name a separate person: '+tail,async t=>{
  const f=await setup(t);
  const zh=/[住]/u.test(tail);
  const [title,old,next]=zh?['小林','小林住在北京','小林住在上海']:['Cedar','Cedar lives in Oslo','Cedar lives in Rome'];
  await f.run(old,[{title}]);
  f.add((zh?'更正：':'Correction: ')+next);
  const draft=await f.run(tail,[{title,content:next,update:'prior1'}]);
  assert.equal(draft.logs.some(l=>l.type==='review'),!independent);
  assert.deepEqual((await f.active()).map(i=>i.text),[independent?next:old]);
});

test('Neither denies a correction when two known entities are present',async t=>{
  const f=await setup(t);
  await f.run('Cedar lives in Oslo');
  await f.run('Maple lives in Lima',[{title:'Maple'}]);
  f.add('Correction: Cedar lives in Rome.');
  const draft=await f.run('Neither lives in Rome.',({related})=>[
    {content:'Cedar lives in Rome',update:related.find(n=>n.title==='Cedar').reference}]);
  assert.ok(draft.logs.some(l=>l.type==='review'));
  assert.deepEqual((await f.active()).map(i=>i.text).sort(),['Cedar lives in Oslo','Maple lives in Lima']);
});

test('Cached aliasFor approval must recheck the actual pair against user evidence',async t=>{
  const f=await setup(t);
  await f.run('Cedar lives in Oslo');
  const draft=await f.run('Cedar is also known as Pine. Elm is also known as Maple',[{title:'Pine',aliasFor:'prior1'}]);
  const {job}=draft.logs.find(l=>l.type==='review');
  // Reproduce the legacy proposal while retaining the exact source and target digest.
  f.db.prepare("UPDATE memory_jobs SET candidates=json_set(candidates,'$[0].title','Maple') WHERE id=?").run(job);
  await assert.rejects(f.approve(draft),/memory_stale/);
  assert.deepEqual((await f.active())[0].tags,[]);
});

test('An inline alias for Elm cannot be attached to an update of Cedar',async t=>{
  const f=await setup(t);
  await f.run('Cedar lives in Oslo');
  await assert.rejects(f.run('Cedar and Elm are friends. Elm is also known as Maple',[
    {update:'prior1',details:{entity:'Elm',aliases:['Maple']}}]),/memory_stale/);
  assert.equal((await f.active())[0].text,'Cedar lives in Oslo');
});

for(const text of ['Cedar is also known as Pine, but that is false','Cedar is also known as Pine. That is incorrect.',
  'Cedar is also known as Pine, supposedly','Cedar is also known as Pine, but actually it is Elm']){
  test('Contradicted alias must not reach approval: '+text,async t=>{
    const f=await setup(t);
    await f.run('Cedar lives in Oslo');
    await assert.rejects(f.run(text,[{title:'Pine',aliasFor:'prior1'}]),/memory_stale/);
    assert.deepEqual((await f.active())[0].tags,[]);
  });
}

test('Inline alias cannot place Elm under a different new canonical title',async t=>{
  const f=await setup(t);
  await assert.rejects(f.run('Cedar met Elm. Elm is also known as Maple',[
    {title:'Cedar',details:{entity:'Elm',aliases:['Maple']}}]),/memory_stale/);
  assert.equal((await f.active()).length,0);
});

test('A direct update can still introduce a reviewed alias for the same identity',async t=>{
  const f=await setup(t);
  await f.run('Cedar lives in Oslo');
  const draft=await f.run('Cedar lives in Rome. Cedar is also known as Pine',[
    {content:'Cedar lives in Rome',update:'prior1',details:{entity:'Cedar',aliases:['Pine']}}]);
  assert.equal((await f.active())[0].text,'Cedar lives in Oslo');
  await f.approve(draft);
  assert.equal(advancedHits(f.service,'A',[],{title:'Pine'})[0].item.title,'Cedar');
});

test('Inline aliases require review before they can affect shared search',async t=>{
  const f=await setup(t);
  const pending=await f.run('Cedar is also known as Maple',[{details:{entity:'Cedar',aliases:['Maple']}}]);
  assert.equal((await f.active()).length,0);
  await f.approve(pending);
  assert.equal(advancedHits(f.service,'A',[],{title:'Maple'})[0].item.title,'Cedar');
});

test('Shared corrections can still quote a single explicit Chinese statement',async t=>{
  const f=await setup(t);
  await f.run('小林住在北京',[{title:'小林'}]);
  await f.run('更正：小林住在上海。',[{title:'小林',content:'小林住在上海',update:'prior1'}]);
  assert.deepEqual((await f.active()).map(i=>i.text),['小林住在上海']);
});

test('An alias cue for a different pair cannot authorize aliasFor',async t=>{
  const f=await setup(t);
  await f.run('Cedar lives in Oslo');
  await assert.rejects(f.run('Cedar met Elm. Elm is also known as Maple',[{title:'Maple',aliasFor:'prior1'}]));
  assert.deepEqual((await f.active())[0].tags,[]);
});

test('Alias references need explicit user evidence and later search resolves the canonical node',async t=>{
  const f=await setup(t);
  await f.run('Cedar lives in Oslo',[{details:{entity:'Cedar'}}]);
  const pending=await f.run('Cedar is also known as Pine',[{title:'Pine',aliasFor:'prior1'}]);
  assert.ok(!(await f.active())[0].tags.includes('Pine'));
  await f.approve(pending);
  const nodes=await f.active();
  assert.equal(nodes.length,1);
  assert.ok(nodes[0].tags.includes('Pine'));
  await f.run('Correction: Cedar lives in Rome',[{update:'prior1',details:{entity:'Cedar'}}]);
  assert.equal(advancedHits(f.service,'A',[],{title:'Pine'})[0]?.item.title,'Cedar');
  await f.run('Pine visited Rome',({related})=>{
    assert.equal(related[0].title,'Cedar');
    return [];
  });
  await assert.rejects(f.run('Cedar and Maple are friends',[{title:'Maple',aliasFor:'prior1'}]));
  assert.equal((await f.active()).length,1);
});
test('Typed weighted links work between newly extracted nodes and prior nodes',async t=>{
  const f=await setup(t);
  await f.run('Cedar and Elm are part of a forest',[{content:'Cedar tree'},{title:'Elm',content:'Elm tree',
    link:{target:'new1',type:'partOf',weight:0.6,description:'Forest'}}]);
  const hits=advancedHits(f.service,'A',[],{title:'Elm',direction:'out',linkType:'partOf'});
  assert.equal(hits[0].item.title,'Cedar');
  assert.equal((await f.action(view)).spaces.links[0].weight,0.6);
  await f.run('Cedar grows next to Oak',[{title:'Oak',link:{target:'prior1',type:'related'}}]);
  assert.equal((await f.action(view)).spaces.links.length,2);
});
test('Classification keeps explicit folders, normalizes nested paths and files uncategorized records',async t=>{
  const f=await setup(t);
  await f.run('Cedar station',[{folder:' Travel // Stations '}]);
  await f.run('A new train',[{title:'Train'}]);
  const nodes=await f.active();
  assert.equal(nodes.find(i=>i.title==='Cedar').folder,'Travel/Stations');
  assert.ok(nodes.find(i=>i.title==='Train').folder);
});

test('Existing unfiled entries are classified by reference, at most ten per call, without moving filed entries',async t=>{
  const calls=[];
  const f=await setup(t,async (input,scope)=>{
    scope.check();
    calls.push(input);
    return input.entries.map(({reference},i)=>({reference,folder:'Route / '+i})).reverse();
  });
  for(let i=0;i<12;i++)await f.run('Station number '+i);
  const items=await f.active();
  await f.action({action:'label',ids:items.slice(1).map(m=>m.id),folder:''});
  await f.action({action:'label',ids:[items[0].id],folder:'Manual'});
  const op={action:'spaceClassify',space:f.space};
  await f.action(op);
  await f.action(op);
  await f.action(op);
  assert.deepEqual(calls.map(c=>c.entries.length),[10,1]);
  assert.ok(calls[0].folders.includes('Manual'));
  assert.equal((await f.active()).find(i=>i.id===items[0].id).folder,'Manual');
  for(const batch of calls)for(const [i,entry] of batch.entries.entries()){
    assert.equal((await f.active()).find(m=>m.text===entry.excerpt).folder,'Route/'+i);
  }
});

test('Classification rejects bad references and concurrent changes without partial writes',async t=>{
  let phase=0;
  const f=await setup(t,async packet=>{
    if(phase++===0)return [{reference:'entry1',folder:'A'},{reference:'entry1',folder:'B'}];
    f.db.prepare("UPDATE memory_entities SET folder='Hand edited' WHERE id=?").run(items[0].id);
    return packet.entries.map(e=>({reference:e.reference,folder:'Unwanted'}));
  });
  await f.run('Station one');
  await f.run('Station two');
  const items=await f.active();
  await f.action({action:'label',ids:items.map(m=>m.id),folder:''});
  const op={action:'spaceClassify',space:f.space};
  await assert.rejects(f.action(op));
  assert.ok((await f.active()).every(i=>!i.folder));
  await assert.rejects(f.action(op),/memory_stale/);
  assert.deepEqual((await f.active()).map(i=>i.folder).sort(),['','Hand edited']);
  f.configure({read:false});
  await assert.rejects(f.action(op),/memory_extraction_paused/);
  assert.equal(phase,2);
});

test('Cross-space targets and invalid graph references cannot commit even the first entry',async t=>{
  const f=await setup(t);
  await f.run('Cedar station');
  const old=(await f.active())[0];
  const other=(await f.action({action:'spaceCreate',name:'Other'})).spaces.choices[1].id;
  await f.action({action:'spaceBind',target:other});
  let checked=false;
  await assert.rejects(f.run('Cedar station and Elm',scope=>{
    checked=true;
    assert.ok(!scope.related?.length);
    return [{title:'Elm',content:'Elm tree'},{title:'Cedar',link:{target:old.id,type:'related'}}];
  }));
  assert.ok(checked);
  assert.deepEqual(await f.active(),[]);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_relations').get().n,0);
});

test('Concurrent edits during extraction invalidate the shared model snapshot',async t=>{
  const f=await setup(t);
  await f.run('Cedar station');
  const [old]=await f.active();
  await assert.rejects(f.run('Cedar station moved',scope=>{
    assert.equal(scope.related[0].title,'Cedar');
    f.db.prepare("UPDATE memory_entities SET folder='Manual' WHERE id=?").run(old.id);
    return [{update:'prior1'}];
  }),/memory_stale/);
  assert.equal((await f.active())[0].id,old.id);
});

test('Rejecting an identity proposal leaves the original intact and no alias can cross into another space',async t=>{
  const f=await setup(t);
  await f.run('Cedar station');
  const draft=await f.run('Cedar is also known as Pine',[{title:'Pine',aliasFor:'prior1'}]);
  const job=draft.logs.find(l=>l.type==='review').job;
  await f.action({action:'reject',job});
  assert.deepEqual((await f.active())[0].tags,[]);
  await assert.rejects(f.action({action:'approve',job}));
});

test('Alias resolution also handles a newly introduced canonical entity in the same batch',async t=>{
  const f=await setup(t);
  const pending=await f.run('小林又名木木，喜欢蓝色。',[
    {title:'小林',content:'小林喜欢蓝色',details:{entity:'小林'}},
    {title:'木木',content:'小林又名木木',aliasFor:'new1'}]);
  assert.equal((await f.active()).length,0);
  await f.approve(pending);
  const rows=await f.active();
  assert.equal(rows.length,1);
  assert.equal(advancedHits(f.service,'A',[],{title:'木木'})[0].item.title,'小林');
});

async function mobileReview(t,f){
  const s=await f.action({action:'view',section:'organizer'});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/memory-settings.js',import.meta.url))});
  await page.evaluate(s=>{
    const same=x=>x;
    const ui=globalThis.createMemorySettings({tr:same,esc:same,status:same,group:same,row:same,link:same,
      live:true,relationNames:()=>({}),organizeButton:()=>'',btn:(key,label,style,attrs)=>'<button data-key="'+key+'" '+attrs+'>'+label+'</button>'});
    globalThis.document.body.innerHTML=ui.organizerPage(s);
  },s);
  return page;
}

test('Mobile organizer shows the exact inline alias before approval',async t=>{
  const f=await setup(t);
  await f.run('小林又名木木，喜欢蓝色。',[{title:'小林',content:'小林喜欢蓝色',details:{entity:'小林',aliases:['木木']}}]);
  const page=await mobileReview(t,f);
  assert.match(await page.locator('body').innerText(),/确认别名 · 小林 → 木木/);
  assert.equal((await f.active()).length,0);
});

test('Mobile organizer shows both shared originals and enables review of their merge',async t=>{
  const f=await setup(t);
  await f.run('Cedar station opens early');
  await f.run('Cedar station opens at dawn',[{title:'Cedar station'}]);
  await f.run('Cedar station opens at dawn every day',[{merge:['prior1','prior2']}]);
  const page=await mobileReview(t,f);
  assert.deepEqual((await page.locator('li').allTextContents()).sort(),['Cedar station opens at dawn','Cedar station opens early']);
  assert.equal(await page.locator('[data-key^="approve:"]').isEnabled({timeout:2000}),true);
});

test('Private mobile organizer can review both originals and approve a structured merge',async t=>{
  const f=await setup(t);
  await f.action({action:'spaceBind',target:'private'});
  await f.run('Cedar station opens early');
  await f.run('Cedar station opens at dawn',[{title:'Cedar station'}]);
  f.writer.extractor.extract=async([m])=>({main:null,new:[],update:[],links:[],merge:[
    {title:'Cedar',content:m.text,importance:6,domain:'fact',tags:[],folder:'Travel',
      sources:[m.id],reason:'Same station',merge:['prior1','prior2']}]});
  await f.run('Cedar station opens at dawn every day');
  const page=await mobileReview(t,f);
  assert.deepEqual((await page.locator('li').allTextContents()).sort(),['Cedar station opens at dawn','Cedar station opens early']);
  assert.equal(await page.locator('[data-key^="approve:"]').isEnabled({timeout:2000}),true);
});

for(const shared of [false,true])for(const mode of ['visible','hidden','identical','batch','changed'])
  test('Mobile relation review distinguishes authorized endpoints '+[shared,mode],async t=>{
    const f=await setup(t);
    if(!shared)await f.action({action:'spaceBind',target:'private'});
    await f.run('Cedar station north');
    await f.run('Cedar station south');
    const [one,two]=await f.active();
    if(mode==='identical')f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.content',?) WHERE id=?").run(one.text,two.id);
    f.configure({review:true});
    f.writer.extractor.extract=async([m])=>({main:null,merge:[],update:[],
      new:mode==='batch'?[{title:'Cedar',content:'Cedar new platform',domain:'fact',tags:[],folder:'Rail',importance:6,sources:[m.id]}]:[],
      links:[{source:mode==='batch'?'new1':'prior1',target:'prior2',type:'samePerson',weight:0.4,description:'Station comparison',sources:[m.id]}]});
    const run=await f.run('Cedar');
    const log=run.logs.find(l=>l.type==='review');
    const [edge]=log.reviewLinks;
    const text=id=>[one,two].find(n=>n.id===id).text;
    if(mode==='hidden')f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.hidden',1) WHERE id=?").run(edge.target);
    if(mode==='changed')f.db.prepare("UPDATE memory_entities SET folder='Manual' WHERE id=?").run(edge.target);
    const page=await mobileReview(t,f);
    const body=await page.locator('body').innerText();
    const button=page.locator('[data-key^="approve:"]');
    if(['hidden','identical','changed'].includes(mode)){
      assert.equal(await button.isEnabled(),false);
      if(mode==='hidden'){
        const organizer=await f.action({action:'view',section:'organizer'});
        assert.ok(!JSON.stringify(organizer).includes(text(edge.target)));
        assert.ok(!body.includes(text(edge.target)));
        assert.doesNotMatch(body,/Station comparison/);
      }
      return;
    }
    const source=mode==='batch'?'Cedar new platform':text(edge.source);
    assert.ok(body.includes(source)&&body.includes(text(edge.target)));
    assert.ok(body.indexOf(source)<body.indexOf('→')&&body.indexOf('→')<body.indexOf(text(edge.target)));
    assert.match(body,/已有/);
    if(mode==='batch')assert.match(body,/本批/);
    assert.equal(await button.isEnabled(),true);
    await f.action({action:'approve',job:log.job});
    assert.equal((await f.action(view)).spaces.links.length,1);
  });

for(const shared of [false,true])for(const change of ['update','merge','alias','read','retrieve','structure','binding','cycle','missing','content']){
  test('Review validates dependent targets and redacts derived data '+[shared,change],async t=>{
    const f=await setup(t);
    if(!shared)await f.action({action:'spaceBind',target:'private'});
    await f.run('Cedar north original');
    await f.run('Cedar Elm original',[{title:'Elm'}]);
    await f.run('Cedar Ash original',[{title:'Ash'}]);
    const old=await f.active();
    const id=title=>old.find(n=>n.title===title).id;
    f.db.prepare('UPDATE memory_entities SET tags=? WHERE id=?').run(JSON.stringify(['Cedar']),id('Ash'));
    f.configure({review:true});
    f.writer.extractor.extract=async([m],{related})=>{
      const ref=title=>related.find(n=>n.title===title).reference;
      const item=(title,content)=>({title,content,domain:'fact',importance:6,folder:'Rail',tags:[],sources:[m.id]});
      const link=(source,target,description)=>({source,target,description,weight:0.5,type:'related',sources:[m.id]});
      const p={main:null,new:[item('West','Independent west'),item('East','Independent east')],update:[],merge:[],links:[]};
      let target='update1';
      if(change==='merge'){
        p.merge.push({...item('Station','Derived secret'),merge:[ref('Cedar'),ref('Elm')],reason:'Sensitive rationale'});
        target='merge1';
      }else if(change==='alias'||change==='cycle'){
        p.new.push({...item('Pine','Derived secret'),aliasFor:ref('Cedar')});
        target='new3';
      }else p.update.push({...item('Cedar','Derived secret'),update:ref('Cedar'),reason:'Sensitive rationale'});
      p.links=[link(ref('Ash'),target,'Sensitive description'),link('new1','new2','Independent comparison')];
      return p;
    };
    const result=await f.run(change==='alias'||change==='cycle'?'Cedar is also known as Pine':'Cedar Elm Ash');
    const job=result.logs.find(l=>l.type==='review').job;
    const read=async()=> (await f.action({action:'view',section:'organizer'})).logs.find(l=>l.job===job);
    const live=await read();
    assert.equal(live.reviewLinks[0].description,'Sensitive description');
    assert.equal(live.reviewLinks[1].description,'Independent comparison');
    if(['read','retrieve','structure'].includes(change))f.configure({[change]:false});
    else if(change==='binding')await f.action({action:'spaceBind',target:shared?'private':f.space});
    else if(['cycle','missing','content'].includes(change)){
      const saved=JSON.parse(f.db.prepare('SELECT candidates FROM memory_jobs WHERE id=?').get(job).candidates);
      if(change==='cycle')saved.items[2].aliasFor='new3';
      if(change==='missing')saved.items[0].graph.refs=[];
      if(change==='content')saved.items[0].content=' ';
      f.db.prepare('UPDATE memory_jobs SET candidates=? WHERE id=?').run(JSON.stringify(saved),job);
    }else if(change==='update')f.db.prepare("UPDATE memory_entities SET folder='Manually moved' WHERE id=?").run(id('Cedar'));
    else f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.authorized',0) WHERE id=?").run(id(change==='merge'?'Elm':'Cedar'));
    const log=await read();
    if(change==='binding'){
      assert.equal(log,undefined);
      await assert.rejects(f.action({action:'approve',job}),{code:'memory_stale'});
      const page=await mobileReview(t,f);
      assert.equal(await page.locator('[data-key^="approve:"]').count(),0);
      assert.doesNotMatch(await page.locator('body').innerText(),/Derived secret|Sensitive description|Independent comparison/);
      return;
    }
    assert.deepEqual(log.reviewLinks[0],{unavailable:true});
    assert.doesNotMatch(JSON.stringify(log),/Derived secret|Sensitive rationale|Sensitive description/);
    if(['read','retrieve','structure','binding'].includes(change))assert.deepEqual(log.reviewLinks[1],{unavailable:true});
    else assert.equal(log.reviewLinks[1].description,'Independent comparison');
    const page=await mobileReview(t,f);
    assert.equal(await page.locator('[data-key^="approve:"]').isEnabled(),false);
    assert.doesNotMatch(await page.locator('body').innerText(),/Derived secret|Sensitive description/);
  });
}

for(const flag of ['locked','pin','anchor'])test('Automatic replacement respects '+flag,async t=>{
  const f=await setup(t);
  await f.run('Cedar departs at noon');
  const [{id}]=await f.active();
  if(flag==='locked'){
    const {setLabel}=await import('../dist/memory/catalog.js');
    setLabel(f.writer,'A',id,{locked:true});
  }else{
    await assert.rejects(f.action({action:flag,id,value:true}),/memory_forbidden/);
    f.db.prepare("UPDATE memory_entities SET value=json_set(value,?,json('true')) WHERE id=?").run(flag==='pin'?'$.pinned':'$.anchor',id);
    const {setLabel}=await import('../dist/memory/catalog.js');
    setLabel(f.writer,'A',id,{locked:true});
  }
  const result=await f.run('Correction: Cedar departs at three',[{update:'prior1'}]);
  assert.deepEqual((await f.active()).map(i=>i.id),[id]);
  assert.ok(result.logs.some(l=>l.type==='failed'||l.type==='review'));
  if(result.logs.some(l=>l.type==='review'))await assert.rejects(f.approve(result));
});

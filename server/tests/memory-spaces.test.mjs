/* global document, window, createAccountMemory, createMemoryCatalog, createCharacters -- Playwright page callbacks */
import {chromium} from 'playwright';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture,extractClaim} from './memory-15-fixture.mjs';
import {advancedHits} from '../dist/memory/query.js';
import {MemoryService} from '../dist/memory/service.js';
import {CloudEmbeddings} from '../dist/memory/cloud.js';

function setup(t,options={}){
  const f=memoryFixture(t,{account:true,legacyStore:true,...options});
  f.configure({organize:true,read:true,retrieve:true,structure:true,write:true,review:false});
  const ref=f.service.bind('other',randomUUID(),'B',Date.now()+300000,1);
  return {...f,b:op=>f.service.handle('other',ref,op)};
}
const manage={action:'view',section:'manage'};
const note=(space,content='Cedar train departs Sunday')=>({action:'writeNote',request:randomUUID(),space,
  title:'Cedar train',content,category:4,tags:['Sunday'],folder:'Travel'});
const bind=target=>({action:'spaceBind',target});
test('only the changing account task advances its binding across a commit',async t=>{
  const {action,service,ref,b}=setup(t);
  await action({action:'spaceCreate',name:'East'});
  const [east,west]=(await action({action:'spaceCreate',name:'West'})).spaces.choices;
  let live=true;
  const pin=operation=>service.pinTask('owner',{ref,operation},()=>live);
  const old=pin(manage),follow=bind('follow'),change=pin(follow);
  await service.handle('owner',ref,follow,undefined,change);
  const forbidden=e=>e.status===403;
  assert.throws(()=>old.current('owner',ref),forbidden);
  const queued=pin(bind('private'));
  await action(bind(east.id));
  assert.throws(()=>queued.current('owner',ref),forbidden);
  const switchTask=pin(follow);
  await b({action:'spaceSelect',id:west.id});
  await assert.rejects(service.handle('owner',ref,follow,undefined,switchTask),forbidden);
  assert.equal((await action(manage)).spaces.target,east.id);
  const logout=pin(follow);
  live=false;
  await assert.rejects(service.handle('owner',ref,follow,undefined,logout),forbidden);
  assert.equal((await action(manage)).spaces.target,east.id);
});
for(const change of ['switch','logout','role replacement']){
  test('a committed change cannot return a stale account receipt after '+change,async t=>{
    const {action,service,ref,writer,db}=setup(t);
    await action({action:'spaceCreate',name:'East'});
    const west=(await action({action:'spaceCreate',name:'West'})).spaces.choices[1].id;
    const op=bind('follow');
    let live=true;
    const task=service.pinTask('owner',{ref,operation:op},()=>live);
    const run=writer.run.bind(writer);
    t.mock.method(writer,'run',async(...args)=>{
      const result=await run(...args);
      assert.equal(result.spaces.target,'follow');
      if(change==='logout')live=false;
      if(change==='role replacement')db.prepare("UPDATE memory_runtime_registry SET space=? WHERE role_id='A'").run(randomUUID());
      if(change==='switch'){
        db.prepare('UPDATE memory_spaces SET active=0 WHERE active=1').run();
        db.prepare('UPDATE memory_spaces SET active=1 WHERE id=?').run(west);
      }
      return result;
    });
    await assert.rejects(service.handle('owner',ref,op,undefined,task),e=>e.status===403);
  });
}
test('Space directory resolves only the caller’s private space and checks the active selection again',async t=>{
  const {action,b,db}=setup(t);
  const options={action:'spaceOptions'};
  const own=(await action(manage)).spaces;
  assert.deepEqual(own.choices.map(c=>c.id),['private:A']);
  assert.deepEqual(own.members.map(m=>m.id),['A']);
  assert.deepEqual(own.bindings.map(c=>c.target),['private']);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_spaces').get().n,0);
  await action(profile(own,'Only A'));
  const first=(await action({action:'spaceCreate',name:'First'})).spaces.choices[0].id;
  const second=(await action({action:'spaceCreate',name:'Second'})).spaces.choices[1].id;
  const other=await b(options);
  assert.deepEqual(other.choices.map(c=>c.id),[first,second,'private:B']);
  assert.deepEqual(other.bindings.map(c=>c.target),['private','follow',first,second]);
  assert.doesNotMatch(JSON.stringify(other),/private:A|Only A/);
  await assert.rejects(b(bind(own.space)),/memory_missing/);
  await assert.rejects(b({action:'spaceSelect',id:own.space}),/memory_missing/);
  await b({action:'spaceSelect',id:second,expectedActive:first});
  await assert.rejects(action({...bind('follow'),expected:'private',expectedActive:first}),/memory_stale/);
  await assert.rejects(action({action:'spaceSelect',id:first,expectedActive:first}),/memory_stale/);
  assert.equal((await action(options)).target,'private');
  await action(bind(second));
  assert.deepEqual((await b(manage)).spaces.members.map(m=>m.id),['B']);
  const back=(await action(bind('private'))).spaces;
  assert.equal(back.markdown,'Only A');
  assert.deepEqual(back.members.map(m=>m.id),['A']);
});
test('Shared libraries use only the approved embedding destination and fall back after a route change',async t=>{
  let approved=true,base='https://provider.example/v1/',bad=false;
  const sent=[];
  const cloud=new CloudEmbeddings({
    snapshot(revision,scene){
      assert.equal(scene,'memory-organize');
      return {id:'mock',revision:1,protocol:'openai-compatible',key:'synthetic-secret',base};
    },isApproved:()=>approved
  },async(url,req)=>{
    assert.equal(url.href,'https://provider.example/v1/embeddings');
    assert.equal(req.beforeSend(),true);
    assert.equal(req.headers.authorization,'Bearer synthetic-secret');
    const {input,model}=JSON.parse(req.body.toString());
    assert.equal(model,'mock-2');
    sent.push(...input);
    return Response.json({data:input.map((_,index)=>({index,embedding:bad?[0,0]:[3,4]})).reverse()});
  });
  const f=setup(t,{cloud});
  const space=(await f.action({action:'spaceCreate',name:'Shared'})).spaces.choices[0].id;
  const view=await f.action(bind(space));
  await f.action(note(space));
  assert.equal(sent.length,0);
  const embedding={model:'mock-2',dimensions:2,provider:view.spaces.provider.provider};
  const op={action:'spacePolicy',space,revision:0,embedding,weights:{...view.weights,semantic:1}};
  const saved=await f.action(op);
  assert.doesNotMatch(JSON.stringify(saved),/synthetic-secret/);
  const rebuild={action:'indexBatch',restart:true};
  await assert.rejects(f.action({...rebuild,library:view.libraryPolicy}),/memory_stale/);
  assert.equal(sent.length,0);
  assert.equal((await f.action(rebuild)).ready,1);
  assert.equal(sent.length,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM memory_vectors').get().n,1);
  const preview=await f.action({action:'rankPreview',query:'Sunday | Cedar train',weights:saved.weights,library:saved.libraryPolicy});
  assert.equal(preview.channels.semantic,1);
  assert.equal(sent.at(-1),'query: Cedar train');
  assert.deepEqual(sent.slice(1),['query: Sunday','query: Cedar train']);
  f.configure({retrieve:false});
  await assert.rejects(f.action(rebuild),/memory_search_disabled/);
  f.configure({retrieve:true});
  bad=true;
  await assert.rejects(f.action(rebuild),/memory_native_unavailable/);
  bad=false;
  const count=sent.length;
  approved=false;
  await assert.rejects(f.action(rebuild),/memory_native_unavailable/);
  approved=true;base='https://other.example/v1/';
  await assert.rejects(f.action(rebuild),/memory_native_unavailable/);
  assert.match((await f.recall('Cedar train')).text,/Sunday/);
  assert.equal(sent.length,count);
  await f.action({...op,revision:1,embedding:null});
  assert.equal((await f.action(manage)).spaces.policy.embedding,null);
});
test('Space controls share settings, preserve private preferences and reject stale edits',async t=>{
  const f=setup(t);
  const before=(await f.action(manage)).settings;
  const id=(await f.action({action:'spaceCreate',name:'Team'})).spaces.choices[0].id;
  await f.action(bind('follow'));
  const view=await f.b(bind(id));
  assert.deepEqual(view.spaces.members.map(m=>m.id).sort(),['A','B']);
  const weights={enabled:true,lexical:2,semantic:0,tags:1,links:0.3};
  const save={action:'spacePolicy',space:id,revision:0,interval:12,rules:'Keep train times',weights};
  await f.action(save);
  const other=await f.b(manage);
  assert.deepEqual(other.settings.hybrid,weights);
  assert.equal(other.settings.selectionPreferences,save.rules);
  assert.equal(other.spaces.policy.interval,12);
  await assert.rejects(f.b(save),/memory_stale/);
  await f.action(bind('private'));
  assert.deepEqual((await f.action(manage)).settings,before);
  await assert.rejects(f.action({...save,revision:1}),/memory_stale/);
});
const profile=({space,revision},markdown,locked=false)=>({action:'spaceProfile',space,revision,markdown,automatic:true,locked});

test('Binding hides old private facts and routes foreground writes to the current shared library',async t=>{
  const f=setup(t);
  const old=f.add('Private Cedar plan');
  await f.action({action:'writeNote',request:randomUUID(),title:'Cedar',category:3,content:'Private Cedar plan',folder:'',tags:[]});
  f.remember('Private Cedar plan',{sources:[old]});
  const id=(await f.action({action:'spaceCreate',name:'Trip'})).spaces.choices[0].id;
  await f.action(bind('follow'));
  assert.doesNotMatch((await f.recall('Cedar plan')).text,/Private Cedar/);
  assert.equal((await f.action(manage)).items.length,0);
  const message=f.add('Take the Cedar train on Friday');
  const save=()=>f.writer.rememberFromChat('A',message,message,{title:'Cedar',domain:'event',content:'Cedar train on Friday'},()=>{});
  assert.equal((await save()).status,'saved');
  assert.equal((await save()).status,'unchanged');
  const other=await f.b(bind(id));
  assert.deepEqual(other.items.map(i=>i.text),['Cedar train on Friday']);
  assert.deepEqual(other.items[0].sourceIds,[]);
  assert.equal(f.records.A.length,1);
  assert.equal((await f.action(bind('private'))).items[0].text,'Private Cedar plan');
});
test('Card fields come from the saved role and the profile follows active space changes',async t=>{
  const f=setup(t);
  const card={name:'Lin',identity:'Artist',behavior:'Speak slowly',personality:'Gentle',chatPrompt:'Ask about tea'};
  f.db.prepare("UPDATE profiles SET payload=? WHERE id='A'").run(JSON.stringify(card));
  const id=f.add('hello');
  const input={current:{text:'hello',id},history:[]};
  f.service.prepare('owner',{...f.ref,message:id},id,input);
  assert.deepEqual(input.persona,card);
  assert.throws(()=>f.service.prepare('owner',{...f.ref,message:id},id,{...input,persona:{behavior:'Forged'}}),/memory_profile_mismatch/);
  await f.action({action:'spaceCreate',name:'One'});
  const second=(await f.action({action:'spaceCreate',name:'Two'})).spaces.choices[1].id;
  const initial=(await f.action(bind('follow'))).spaces;
  await f.action(profile(initial,'Mint tea'));
  const prior=f.service.userProfile('A');
  assert.equal(prior.text,'Mint tea');
  const next=(await f.action({action:'spaceSelect',id:second})).spaces;
  assert.equal(prior.verify(),false);
  assert.equal(f.service.userProfile('A'),undefined);
  await f.action(profile(next,'Coffee'));
  assert.equal(f.service.userProfile('A').text,'Coffee');
  await f.action(bind(initial.space));
  assert.equal(f.service.userProfile('A').text,'Mint tea');
});
test('Mobile library controls save an interval and reload the shared policy in a fresh context',async t=>{
  const f=setup(t);
  const space=(await f.action({action:'spaceCreate',name:'Shared'})).spaces.choices[0].id;
  await f.action(bind(space));
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.exposeFunction('libraryAction',op=>f.action(op));
  await page.setContent('<main></main>');
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/memory-account.js',import.meta.url))});
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/memory-catalog.js',import.meta.url))});
  await page.evaluate(async()=>{
    const view=document.querySelector('main'),identity=x=>x;
    const btn=(key,label)=>'<button data-action="'+key+'">'+label+'</button>';
    const account=createAccountMemory({view,tr:identity,esc:identity,btn,group:identity,row:(a,b)=>a+b,status:identity});
    const catalog=createMemoryCatalog({view,account,phoneDialogs:{confirm:async()=>true},tr:identity,esc:identity,group:identity,link:identity,title:identity,
      status:identity,row:(a,b)=>a+b,btn:(key,label)=>'<button data-action="'+key+'">'+label+'</button>',
      sync:async(s,op)=>{await window.libraryAction(op);await draw()}});
    async function draw(){
      const state={...await window.libraryAction({action:'view',section:'manage'}),screen:{key:'catalog',limit:10}};
      view.innerHTML=catalog.catalogPage(state);
      view.onclick=e=>catalog.catalogAction(state,e.target.dataset.action);
    }
    await draw();
  });
  const field=page.locator('[data-fact="interval"]');
  assert.equal(await field.inputValue(),'5');
  await field.fill('13');
  await page.locator('[data-action="catInterval"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-fact="interval"]').defaultValue==='13');
  assert.equal((await f.action(manage)).spaces.policy.interval,13);
  const values=key=>page.locator('[data-fact="'+key+'"] option').evaluateAll(nodes=>nodes.map(n=>n.value));
  assert.deepEqual(await values('activeSpace'),[space]);
  assert.deepEqual(await values('binding'),['private','follow',space]);
  await page.locator('[data-fact="binding"]').selectOption('private');
  await page.locator('[data-action="catSpaceBind"]').click();
  await field.waitFor({state:'detached'});
  assert.match(await page.locator('main').innerText(),/空间成员\s*A/);
  assert.equal((await f.action(manage)).spaces.space,'private:A');
});

test('A mobile card selects a fixed space, follows active space and reloads the server binding',async t=>{
  const f=setup(t);
  const id=(await f.action({action:'spaceCreate',name:'Shared'})).spaces.choices[0].id;
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.exposeFunction('saveSpace',(role,operation)=>{assert.equal(role,'A');return f.action(operation)});
  await page.setContent('<main></main>');
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/memory-account.js',import.meta.url))});
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/memory-catalog.js',import.meta.url))});
  await page.addScriptTag({path:fileURLToPath(new URL('../../frontend/characters.js',import.meta.url))});
  await page.evaluate(()=>{
    const view=document.querySelector('main'),char={id:'A',name:'Lin'};
    const editor=createCharacters({view,role:()=>char,state:{roles:[char]},route:{editing:true},accountMode:true,
      cardMemory:window.saveSpace,phoneDialogs:{confirm:async()=>true},forumText:x=>x,avatar:()=>'',menuKey:()=>'',roleMenu:()=>'',
      headingAction:()=>'',field:(_,key,value)=>'<input name="'+key+'" value="'+(value||'')+'">',
      saveState:async({roleEdit})=>{roleEdit.saved=char;return true}});
    window.showCard=()=>{editor.beginRole(true);view.innerHTML=editor.characterForm();editor.clickRole({dataset:{roleStep:'1'}})};
    window.saveCard=()=>editor.submitRole(view.querySelector('form'),new FormData(view.querySelector('form')));
    window.showCard();
  });
  for(const target of [id,'follow','private']){
    const select=page.locator('[data-card-space]:enabled');
    await select.waitFor();
    assert.deepEqual(await select.locator('option').evaluateAll(nodes=>nodes.map(n=>n.value)),['private','follow',id]);
    await select.selectOption(target);
    await page.evaluate(()=>window.saveCard());
    assert.equal((await f.action({action:'spaceOptions'})).target,target);
    await page.evaluate(()=>window.showCard());
    assert.equal(await select.inputValue(),target);
  }
});

test('Card choices contain no profile text and stale binding updates cannot override a newer selection',async t=>{
  const f=setup(t);
  const id=(await f.action({action:'spaceCreate',name:'Trip'})).spaces.choices[0].id;
  const choices=await f.action({action:'spaceOptions'});
  assert.equal(choices.target,'private');
  assert.equal(choices.markdown,undefined);
  await f.action({...bind(id),expected:'private',card:true});
  await assert.rejects(f.action({...bind('follow'),expected:'private',card:true}),/memory_stale/);
  assert.equal((await f.action({action:'spaceOptions'})).target,id);
});
test('Private by default, fixed and following roles share only selected space nodes and tags',async t=>{
  const {action,b,recall,db}=setup(t);
  const initial=(await action(manage)).spaces;
  await action(note(initial.space,'Private content'));
  const one=(await action({action:'spaceCreate',name:'First'})).spaces.choices[0].id;
  const two=(await action({action:'spaceCreate',name:'Second'})).spaces.choices[1].id;
  await action(bind('follow'));
  await assert.rejects(action(note(initial.space)),/memory_stale/);
  const saved=await action(note(one));
  assert.equal(saved.items.length,1);
  assert.equal((await b(manage)).items.length,0);
  const shared=await b(bind(one));
  assert.deepEqual(shared.spaces.members.map(m=>m.id),['A','B']);
  assert.equal(shared.items[0].text,'Cedar train departs Sunday');
  assert.deepEqual(shared.items[0].tags,['Sunday']);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_materials').get().n,0);
  const result=await recall('Cedar train');
  assert.match(result.text,/Sunday/);
  await action({action:'spaceSelect',id:two});
  assert.throws(()=>result.verify(),/memory_stale/);
  assert.deepEqual((await action(manage)).spaces.members.map(m=>m.id),['A']);
  assert.deepEqual((await b(manage)).spaces.members.map(m=>m.id),['B']);
  assert.equal((await action(manage)).items.length,0);
  assert.equal((await b(manage)).items.length,1);
  assert.doesNotMatch((await recall('Cedar train')).text,/Sunday/);
  assert.equal((await action(bind('private'))).items[0].text,'Private content');
  await assert.rejects(b(bind(initial.space)),/memory_missing/);
});
test('Shared search applies tag weights with embeddings off and preserves private settings on permission edits',async t=>{
  const f=setup(t);
  const before=(await f.action(manage)).settings;
  const space=(await f.action({action:'spaceCreate',name:'Shared'})).spaces.choices[0].id;
  await f.action(bind(space));
  await f.action(note(space));
  const weights={enabled:true,lexical:1,tags:1,semantic:0,links:0};
  const saved=await f.action({action:'spacePolicy',space,revision:0,weights,rules:'Train times'});
  const preview=tags=>f.action({action:'rankPreview',query:'Sunday',weights:{...weights,tags}});
  assert.equal((await preview(1)).channels.tags,1);
  assert.equal((await preview(0)).channels.tags,0);
  await f.action({action:'settings',value:{...saved.settings,review:true}});
  assert.deepEqual((await f.action(bind('private'))).settings,{...before,review:true});
});
test('Document chunks, edges and durable vectors follow version, model and access',async t=>{
  let inputs=0;
  const encoder={version:'test',dimensions:2,async encode(texts){inputs+=texts.length;return texts.map(()=>new Float32Array([1,0]))}};
  const {action,writer,db,service,configure}=setup(t,{encoder});
  configure({advancedQueries:true});
  const {space}= (await action(manage)).spaces;
  const source=(await action(note(space))).items[0].id;
  const doc={action:'attachDocument',request:randomUUID(),title:'Schedule',content:'first line\nsecond line',authorized:true,folder:'',tags:[],space};
  const target=(await action(doc)).documents[0].id;
  const count=table=>db.prepare('SELECT count(*) n FROM '+table).get().n;
  assert.equal(count('memory_chunks'),2);
  await action({action:'spaceLink',source,target,space,remove:false});
  assert.equal(count('memory_relations'),1);
  assert.deepEqual(advancedHits(service,'A',[],{title:'Cedar train',direction:'out'}).map(h=>h.item.content),['first line','second line']);
  await action({action:'indexBatch'});
  assert.equal(count('memory_vectors'),3);
  const next=new MemoryService(writer,encoder);
  const ref=next.bind('new',randomUUID(),'A',Date.now()+300000,1);
  inputs=0;
  await next.handle('new',ref,{action:'indexBatch'});
  assert.equal(inputs,0);
  encoder.version='new-model';
  await next.handle('new',ref,{action:'indexBatch'});
  assert.equal(inputs,3);
  await action({action:'documentAccess',id:target,version:1,authorized:false});
  assert.equal(count('memory_chunks'),0);
  assert.deepEqual(advancedHits(service,'A',[],{title:'Cedar train',direction:'out'}),[]);
  assert.equal(count('memory_vectors'),1);
  await action({action:'removeDocument',id:target,version:2,confirm:true});
  assert.equal(count('memory_relations'),0);
});
test('Foreground shared writes never reuse a hidden, differently scoped or unauthorized target',async t=>{
  const f=setup(t);
  const space=(await f.action({action:'spaceCreate',name:'Shared'})).spaces.choices[0].id;
  await f.action(bind(space));
  const write=async(domain='fact')=>{
    const id=f.add('Cedar leaves at noon');
    return f.writer.rememberFromChat('A',id,id,{domain,title:'Train',content:'Cedar leaves at noon'},()=>{});
  };
  const first=await write();
  assert.equal(first.status,'saved');
  assert.deepEqual(await write(),{status:'unchanged',id:first.id});
  assert.notEqual((await write('event')).id,first.id);
  f.db.prepare("UPDATE memory_entities SET value=json_set(value,'$.hidden',1) WHERE id=?").run(first.id);
  const before=f.db.prepare('SELECT value FROM memory_entities WHERE id=?').get(first.id).value;
  const next=await write();
  assert.equal(next.status,'saved');
  assert.notEqual(next.id,first.id);
  f.configure({retrieve:false});
  assert.equal((await write()).status,'saved');
  assert.equal(f.db.prepare('SELECT value FROM memory_entities WHERE id=?').get(first.id).value,before);
  assert.equal((await f.action(manage)).items.some(m=>m.id===first.id),false);
  const fresh=f.add('Cedar leaves at four');
  const saved=await f.writer.rememberFromChat('A',fresh,fresh,{domain:'fact',title:'Train',content:'Cedar leaves at four'},()=>{});
  assert.equal(saved.status,'saved');
  assert.notEqual(saved.id,first.id);
});

test('Shared extraction reuses an exact visible fact across roles and keeps separate receipts',async t=>{
  const f=setup(t,{extractor:{async extract([m]){
    return [{domain:'fact',importance:6,title:'Train',content:m.text,sources:[m.id]}];
  }}});
  f.db.exec("UPDATE memory_settings SET value=(SELECT value FROM memory_settings WHERE role_id='A') WHERE role_id='B'");
  const space=(await f.action({action:'spaceCreate',name:'Trip'})).spaces.choices[0].id;
  await f.action(bind(space));
  await f.b(bind('follow'));
  const text='Cedar leaves at noon';
  const first=f.add(text);
  await extractClaim(f);
  assert.deepEqual((await f.b(manage)).items[0].sourceIds,[]);
  const second=f.add(text,{role:'B'});
  await extractClaim(f,'B');
  const view=await f.b(manage);
  assert.equal(view.items.length,1);
  const receipts=f.db.prepare('SELECT role_id,bucket,sources FROM memory_write_records ORDER BY role_id').all();
  assert.deepEqual(receipts.map(r=>[r.role_id,r.bucket,JSON.parse(r.sources)]),
    [['A',view.items[0].id,[first]],['B',view.items[0].id,[second]]]);
  assert.deepEqual(view.items[0].sourceIds,[second]);
  assert.deepEqual((await f.action(manage)).items[0].sourceIds,[first]);
  f.add('Cedar leaves at three');
  await extractClaim(f);
  assert.equal((await f.action(manage)).items.length,2);
  const another=(await f.action({action:'spaceCreate',name:'Other'})).spaces.choices[1].id;
  await f.action(bind(another));
  f.add(text);
  await extractClaim(f);
  assert.notEqual((await f.action(manage)).items[0].id,view.items[0].id);
});

test('A shared profile and extracted entities never inherit earlier private messages or background',async t=>{
  let background;
  const f=setup(t,{extractor:{async extract(messages,scope){
    background=scope.background;
    return messages.map(m=>({domain:'fact',importance:6,title:'Train',content:'Fact about '+m.text,sources:[m.id]}));
  }}});
  f.add('Private archive');
  const id=(await f.action({action:'spaceCreate',name:'Travel'})).spaces.choices[0].id;
  const shared=(await f.action(bind(id))).spaces;
  await f.action(profile(shared,'# Travel'));
  await extractClaim(f);
  assert.equal((await f.b(bind('follow'))).spaces.markdown,'# Travel');
  assert.equal((await f.b(manage)).items.length,0);
  f.add('Cedar express');
  await extractClaim(f);
  const view=await f.b(manage);
  assert.deepEqual(background,[]);
  assert.equal(view.items.length,1);
  assert.equal(view.items[0].text,'Fact about Cedar express');
  assert.deepEqual(view.items[0].sourceIds,[]);
  assert.equal(view.spaces.markdown,'# Travel\n- Fact about Cedar express');
  assert.equal(f.records.A.length,0,'Private work stays pending while another space is selected');
  await f.action(bind('private'));
  await extractClaim(f);
  const own=(await f.action(manage)).items;
  assert.equal(own[0].text,'Fact about Private archive');
  assert.equal(own.length,1);
  assert.equal(own[0].material.space,'private:A');
  assert.equal(f.records.A.length,0);
  assert.equal((await f.b(bind('private'))).items.length,0);
});

test('Profile markdown updates after accepted extraction, obeys locks, revisions and role read permission',async t=>{
  const f=setup(t,{extractor:{async extract([m]){return [{domain:'preference',importance:6,title:'Tea',content:m.text,sources:[m.id]}]}}});
  const first=(await f.action(manage)).spaces;
  await f.action(profile(first,'# Profile'));
  await assert.rejects(f.action(profile(first,'stale')),/memory_stale/);
  const proof=f.service.userProfile('A');
  f.add('I like cedar tea');
  await extractClaim(f);
  assert.equal(proof.verify(),false);
  const next=(await f.action(manage)).spaces;
  assert.equal(next.markdown,'# Profile\n- I like cedar tea');
  assert.equal((await f.b(manage)).spaces.markdown,'');
  await f.action(profile(next,'Locked',true));
  f.add('I like mint tea');
  await extractClaim(f);
  assert.equal(f.service.userProfile('A').text,'Locked');
  f.configure({read:false});
  assert.equal(f.service.userProfile('A'),undefined);
});

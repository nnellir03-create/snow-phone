import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'node:net';
import {test} from 'node:test';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {backupLibrary} from '../dist/business/library-backup.js';

test('E3 original home and /snow-phone submit SQLite changes and reject stale pages and interrupted switches',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-authority-'));

  const candidate=new ProfileRepository(join(root,'seed.sqlite3'),join(root,'media'));
  const data={user:{name:'合成'},roles:[{id:'a',name:'角色'}],messages:[],notes:[{id:'older',body:'更早'},{id:'n',title:'原笔记',body:'旧正文'}],
    wallet:{nextSalaryMonth:25000,ledger:[{id:'opening',cents:1000}]}};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(data),books:async()=>[]},'synthetic');
  const base=join(root,'base'),live=join(root,'live');
  try{
    await importCandidate(candidate,input,()=>{});
    await backupLibrary(candidate,base);
  }finally{candidate.close();}
  const audit=await auditCandidate(base,input,root);
  await assert.rejects(publishCandidate(live,base,{...audit,blockers:['bad']}));
  await publishCandidate(live,base,audit);
  const authority=await openAuthority(live);
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const bootstrap=randomUUID();
  const app=createCore({port,bootstrap,authority,repository:new ConfigRepository(':memory:'),
    transport:()=>assert.fail('Unexpected model request')});
  t.after(async()=>{await browser.close();await app.close();await rm(root,{recursive:true,force:true});});
  const origin=await app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();

  const context=await browser.newContext();
  await context.route('https://**/*',route=>route.abort());
  assert.equal((await context.cookies()).length,0);
  const pages=[];
  for(const path of ['/','/snow-phone']){
    const page=await context.newPage();
    pages.push(page);
    page.on('pageerror',error=>t.diagnostic(error.message));
    page.on('dialog',dialog=>dialog.dismiss());
    page.on('response',response=>{if(response.status()>=400)t.diagnostic(response.url()+' '+response.status());});
    await page.goto(origin+path);
    await page.waitForLoadState('networkidle');
    for(let i=1;i<await page.locator('[data-desktop-page]').count();i++){
      if(await page.locator('[data-desktop-app="备忘录"]').count())break;
      await page.locator('[data-desktop-page]').nth(i).click();
    }
    await page.locator('[data-desktop-app="备忘录"]').first().evaluate(element=>element.click(),null,{timeout:4000});
    await page.locator('[data-note-open="n"]').click({timeout:3000});
  }
  for(const [index,page] of pages.entries()){
    await page.locator('dialog textarea[name="body"]').fill(index?'迟到覆盖':'新正文',{timeout:2000});
    const response=page.waitForResponse(res=>res.url().endsWith('/business/page')&&res.request().method()==='PUT',{timeout:4000});
    await page.locator('dialog button.primary').click();
    const saved=await response;
    assert.equal(saved.status(),index?409:200,await saved.text());
    assert.equal(await page.evaluate(()=>localStorage.getItem('xiaoshouji-demo-v1')),null);
  }
  assert.equal(authority.repo.apps.read().notes[0].value.body,'新正文');
  await pages[0].reload();
  await pages[0].waitForLoadState('networkidle');
  assert.deepEqual(await pages[0].evaluate(async generation=>
    (await globalThis.openSnowPhonePage(generation)).readState().notes.map(row=>row.id),authority.generation),['n','older']);
  const dir=join(live,authority.generation);
  const version=authority.repo.watermark();
  assert.equal(version.sequence,1);
  let sent;
  await pages[0].route('**/business/page',async route=>{
    if(route.request().method()!=='PUT')return route.continue();
    sent=route.request().postDataJSON();
    const response=await route.fetch();
    assert.equal(response.status(),200);
    authority.repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id:'older',revision:1,value:{body:'并发'}});
    await route.abort('failed');
  });
  const saved=await pages[0].evaluate(async generation=>{
    const store=await globalThis.openSnowPhonePage(generation),data=store.readState();
    data.notes.unshift({id:'first',body:'新建'});
    data.wallet.ledger.push({id:'transfer:y',cents:-10,kind:'transfer'});
    data.messages.push({role:'a',id:'payment',author:'user',text:'转账',kind:'transfer',transferId:'y',transferCents:10});
    await store.commitRaw(JSON.stringify(data),store.readVersion());
    const blocked=await store.commitRaw(JSON.stringify(data),store.readVersion()).then(()=>false,error=>error.cause==='conflict');
    return [store.readState().notes[0].id,blocked];
  },authority.generation);
  assert.deepEqual(saved,['first',true]);
  await pages[0].unroute('**/business/page');
  const retries=await pages[0].evaluate(async batch=>{
    const send=()=>globalThis.SnowPhoneModelClient.pageTransaction(batch);
    const results=await Promise.all([send(),send()]);
    batch.sequence++;
    return [...results.map(row=>row.sequence),await send().catch(error=>error.message)];
  },sent);
  assert.deepEqual(retries,[2,2,'business_operation_conflict']);
  assert.equal(authority.repo.watermark().sequence,3);
  assert.equal(authority.repo.apps.read().wallet.balance,990);
  assert.equal(authority.repo.apps.read().notes.find(row=>row.id==='older').value.body,'并发');
  await pages[0].reload();
  await pages[0].waitForLoadState('networkidle');
  assert.deepEqual(await pages[0].evaluate(async generation=>{
    const state=(await globalThis.openSnowPhonePage(generation)).readState();
    return [state.notes.map(row=>row.id),state.messages.filter(row=>row.id==='payment').length];
  },authority.generation),[['first','n','older'],1]);
  const book=await pages[0].evaluate(async generation=>{
    const store=await globalThis.openSnowPhonePage(generation);
    await store.books('readwrite',tx=>tx.put({id:'new',title:'新书',format:'txt',text:'甲😀乙'}));
    await store.books('readwrite',tx=>tx.put({id:'progress:new',readingState:{anchor:3,progress:0.75,discussion:[{anchor:1,text:'共读'}]}}));
    return store.readBook('new');
  },authority.generation);
  assert.equal(book.text,'甲😀乙');
  assert.equal(book.anchor,3);
  assert.equal(book.discussion[0].text,'共读');
  const chat=await pages[0].evaluate(async generation=>{
    const store=await globalThis.openSnowPhonePage(generation);
    const data=store.readState();
    const save=()=>store.commitRaw(JSON.stringify(data),store.readVersion());
    data.messages.push({id:'u',role:'a',author:'user',text:'你好'});
    await save();
    data.messages.at(-1).turnId='turn';
    await save();
    data.messages.push(...['b','c'].map(id=>({id,role:'a',author:'char',text:id,turnId:'turn',attemptId:'one'})));
    await save();
    data.messages.pop();
    Object.assign(data.messages.at(-1),{text:'重生',attemptId:'two'});
    await save();
    return (await globalThis.openSnowPhonePage(generation)).readState().messages;
  },authority.generation);
  assert.deepEqual(chat.filter(row=>row.id!=='payment').map(row=>row.text),['你好','重生']);
  const media=await pages[0].evaluate(async generation=>{
    const page=await globalThis.openSnowPhonePage(generation);
    const data=page.readState();
    data.messages.push({id:'voice',role:'a',author:'user',kind:'voiceMessage',recording:{mime:'audio/ogg',base64:btoa('OggS1234567890')}});
    await page.commitRaw(JSON.stringify(data),page.readVersion());
    const fresh=await globalThis.openSnowPhonePage(generation);
    const saved=fresh.readState().messages.find(row=>row.id==='voice');
    return (await fresh.audio(saved.recording.base64)).text();
  },authority.generation);
  assert.equal(media,'OggS1234567890');
  const final=authority.repo.watermark();
  const files=authority.repo.library.files;
  const publish=files.publishBytes.bind(files);
  const started=Promise.withResolvers(),release=Promise.withResolvers(),closed=Promise.withResolvers();
  const finished=Promise.withResolvers();
  files.publishBytes=async (...args)=>{started.resolve();await release.promise;try{return await publish(...args);}finally{finished.resolve();}};
  app.server.on('request',(req,res)=>{
    if(req.method==='PUT'&&req.url==='/api/v1/business/page')res.once('close',closed.resolve);
  });
  const cancelPage=pages[1];
  const saving=cancelPage.evaluate(async generation=>{
    const store=await globalThis.openSnowPhonePage(generation);
    await store.books('readwrite',tx=>tx.put({id:'cancelled',title:'取消',text:'迟到'}));
  },authority.generation).catch(()=>{});
  try{
    await Promise.race([started.promise,saving.then(()=>{throw Error('Write never staged');})]);
    await cancelPage.close();
    await closed.promise;
  }finally{release.resolve();files.publishBytes=publish;}
  await saving;
  await finished.promise;
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(authority.repo.watermark(),final);
  await writeFile(join(live,'switch.pending'),'frozen',{flag:'wx'});
  const {recoverGeneration}=await import('../dist/business/recovery.js');
  assert.equal(await recoverGeneration(join(dir,'baseline'),join(root,'replayed'),join(dir,'history.sqlite3'),join(dir,'recovery-media'),final),final.sequence);
  const recoveredRoot=join(root,'recovered');
  const {publishRecovery}=await import('../dist/business/authority.js');
  await publishRecovery(recoveredRoot,join(dir,'baseline'),join(dir,'history.sqlite3'),join(dir,'recovery-media'),final);
  const restored=await openAuthority(recoveredRoot);
  try{
    assert.equal(restored.repo.conversations.get('a','b').profile.text,'重生');
    assert.equal(restored.repo.library.readBook('new').progress.anchor,3);
    assert.notEqual(restored.generation,authority.generation);
    assert.deepEqual(restored.repo.apps.read().notes.map(row=>row.id),['first','n','older']);
    assert.equal(restored.repo.apps.read().wallet.balance,990);
    assert.equal(restored.repo.pageReceipt(sent.changes[0].body.operationId).sequence,2);
    assert.deepEqual(restored.repo.library.readBook('new').discussion,book.discussion);
  }finally{restored.repo.close();}
  const oldCookie=(await context.cookies()).map(row=>row.name+'='+row.value).join('; ');
  const restarted=createCore({port,bootstrap:randomUUID(),authority:await openAuthority(recoveredRoot),repository:new ConfigRepository(':memory:')});
  try{
    const result=await restarted.inject({url:'/api/v1/business/page',headers:{host:'127.0.0.1:'+port,cookie:oldCookie}});
    assert.equal(result.statusCode,401);
    const stale=await restarted.inject({method:'PUT',url:'/api/v1/business/page',payload:sent,
      headers:{host:'127.0.0.1:'+port,origin,'x-snow-phone-generation':authority.generation}});
    assert.equal(stale.statusCode,409);
  }finally{await restarted.close();}
  assert.throws(authority.guard);
  assert.equal((await context.request.get(origin+'/api/v1/business/page')).status(),503);
  assert.throws(()=>authority.repo.apps.apply(randomUUID(),{action:'settle-salary',revision:1}));
  await assert.rejects(openAuthority(live),/Incomplete/);
});

test('E3 publication interruption at every durable boundary leaves old and incomplete roots sealed',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-cuts-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const seed=new ProfileRepository(join(root,'seed.sqlite3'),join(root,'media'));
  const input=await snapshot.capture({readRaw:()=>JSON.stringify({user:{name:'User'},roles:[],
    wallet:{nextSalaryMonth:25000,ledger:[]}}),books:async()=>[]},'synthetic');
  const base=join(root,'base'),old=join(root,'old');
  try{await importCandidate(seed,input,()=>{});await backupLibrary(seed,base);}finally{seed.close();}
  const audit=await auditCandidate(base,input,root);
  await publishCandidate(old,base,audit);
  const previous=await openAuthority(old);
  try{
    await writeFile(join(old,'switch.pending'),'frozen',{flag:'wx'});
    for(const point of ['pending','restored','baseline','ready','active','published']){
      const broken=join(root,point);
      await assert.rejects(publishCandidate(broken,base,audit,step=>{if(step===point)throw Error('cut:'+point);}),new RegExp('cut:'+point));
      await assert.rejects(openAuthority(broken),/Incomplete/);
      await assert.rejects(openAuthority(old),/Incomplete/);
      assert.throws(()=>previous.repo.apps.apply(randomUUID(),{action:'settle-salary',revision:1}));
      const fresh=join(root,'replacement-'+point);
      await publishCandidate(fresh,base,audit);
      const next=await openAuthority(fresh);
      try{
        assert.notEqual(next.generation,previous.generation);
        assert.throws(previous.guard);
        assert.equal(next.repo.watermark().sequence,0);
      }finally{next.repo.close();}
    }
  }finally{previous.repo.close();}
});

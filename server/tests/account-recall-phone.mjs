import {probePhone} from '../../tests/phone-fixture.cjs';
import {mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {accountRecall,prepareAccountRecall} from '../dist/memory/account-recall.js';
import {hash} from '../dist/memory/ob.js';
import {routeGateway} from './gateway-route.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Agent,request} from 'node:http';
import {chromium} from 'playwright';
import snapshot from '../../storage/snapshot.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {createCore} from '../dist/core/app.js';
import {accountClient} from '../dist/core/account-page.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {mock} from './sdk-provider.mjs';

const total=5085;
async function archiveFixture(root){
  const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
  const base64=Buffer.from('524946460c000000574156456461746100000000','hex').toString('base64');
  const specials={
    5083:{revoked:true,text:'Withdrawn body'},5082:{text:'<button>Do not render</button>'},
    5081:{photo},5080:{transferCents:1205,text:''},5079:{generatedVoice:{base64,mime:'audio/wav'}},
    5078:{replyToId:'h5083',replyToContent:'Withdrawn body'},5077:{replyToId:'h2',replyToContent:'Available quote'}
  };
  const messages=Array.from({length:total},(_,i)=>({
    id:'h'+(i+1),role:'a',text:'Archive only '+(i+1),createdAt:1710000000000+i,
    author:i%60===43?'system':i%2?'char':'user',...specials[i+1]
  }));
  const state={user:{name:'Synthetic'},roles:['a','b'].map(id=>({id,name:id,permissions:{}})),messages,
    settings:{behavior8:true,behavior0:true,behavior1:false,history:0},desktopNotes:[{roleId:'a',author:'a',text:'Synthetic note',createdAt:Date.now()}]};
  const source=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  const repo=new ProfileRepository(join(root,'source'),join(root,'media'));
  const base=join(root,'base'),target=join(root,'candidate'),live=join(root,'business');
  try{
    await importCandidate(repo,source,()=>{});
    await backupLibrary(repo,base);
    const audit=await auditCandidate(base,source,root);
    assert.deepEqual(audit.blockers,[]);
    assert.equal(repo.conversations.stageAccountHistory(audit.sourceDigest),total);
    const staged=await backupLibrary(repo,target);
    await publishCandidate(live,target,{...audit,...staged});
    return openAuthority(live);
  }finally{repo.close()}
}

test('Account owner can edit a reviewed OB memory twice and reauthorize an older local revision',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'sp-owner-recall-')));
  const account=randomUUID(),generation=randomUUID(),role='a';
  const cfg={root:join(root,'memory'),python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER,
    ...accountRecall(root,account,generation)};
  const repo=new ProfileRepository(join(root,'fixture.sqlite3'));
  const writer=new MemoryWriter(repo,cfg,{extract(){assert.fail('No extraction')}},undefined,true);
  t.after(async()=>{
    try{await writer.shutdown()}finally{repo.close();await rm(root,{recursive:true,force:true})}
  });
  writer.db.exec(`INSERT INTO profiles VALUES('char','a',0,1,'{}');
    INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{"behavior0":true}','remaining-app');
    INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload)
      VALUES('m','a',0,1,'user','turn','{"text":"clocktower","createdAt":1}')`);
  writer.initialize(role);
  const runtime=fn=>writer.manager.run(role,randomUUID(),fn);
  const original=await runtime(async ob=>{
    await ob.hold('The clocktower is blue.','Clocktower','event',6,'synthetic');
    const [row]=await ob.list();
    await ob.update(row.id,{pinned:1});
    return ob.get(row.id);
  });
  const {id}=original;
  const grant=await prepareAccountRecall(writer,account,generation,role,new Map([[id,writer.digest(role,original)]]));
  mkdirSync(join(root,'approved-recall'),{mode:0o700});
  writeFileSync(join(root,'approved-recall',account+'.json'),JSON.stringify(grant),{flag:'wx',mode:0o600});
  const service=new MemoryService(writer);
  const ref=service.bind('owner',randomUUID(),role,Date.now()+60000,1);
  const act=op=>service.handle('owner',ref,op);
  const read=async()=>(await act({action:'view',section:'library'})).items.find(row=>row.id===id);
  let verifyPrevious;
  const recall=async()=>{
    const context={messages:[{role:'user',content:'clocktower'}],tokens:{memory:0}};
    const check=await service.recall('owner',{...ref,message:'m'},'turn',randomUUID(),'clocktower',context,AbortSignal.timeout(5000));
    check();
    verifyPrevious=check;
    return context.messages.slice(0,-1).map(row=>JSON.parse(row.content.split('\n').at(-1)).memory);
  };
  for(const text of ['The clocktower is green.','The clocktower is gold.']){
    const {title,date,category,legacyRevision,readable}=await read();
    assert.equal(readable,true);
    await act({action:'edit',legacyRevision,item:{id,title,text,date,category}});
    if(verifyPrevious)assert.throws(verifyPrevious,{code:'memory_stale'});
    const saved=await read();
    assert.equal(saved.text,text);
    assert.equal(saved.readable,true);
    assert.deepEqual(await recall(),[text]);
  }
  // The old editor only updated OB and the local decision, without a new owner approval.
  const text='The clocktower is silver.';
  await runtime(async ob=>{
    await ob.update(id,{content:text});
    const changed=await ob.get(id);
    repo.transaction(()=>writer.recordDecision(role,changed,'local'));
  });
  const local=await read();
  assert.equal(local.readable,false);
  assert.deepEqual(await recall(),[]);
  await act({action:'reauthorize',id,legacyRevision:local.legacyRevision});
  assert.equal((await read()).readable,true);
  assert.deepEqual(await recall(),[text]);
  const {title,category,legacyRevision}=await read();
  const date='2025-03-21';
  await act({action:'edit',legacyRevision,item:{id,title,text,date,category}});
  const dated=await runtime(ob=>ob.get(id));
  assert.deepEqual(dated.domain,original.domain);
  assert.deepEqual(dated.tags,[...original.tags,'date:'+date]);
  assert.equal(dated.content,text);
  assert.equal((await read()).date,date);
  assert.equal((await read()).readable,true);
  assert.deepEqual(await recall(),[text]);
});

test('An account phone applies private history windows independently of approved recall and memory revocation',{timeout:90000},async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'sp-chat-')));
  const authority=await archiveFixture(root),repository=new ConfigRepository(join(root,'models.sqlite3'));
  const base='https://model.example.test/v1/',protocol='openai-compatible';
  repository.approve(base,repository.read().revision);
  const id=repository.save({base,protocol,label:'synthetic',model:'synthetic',key:'fixture-phone-key',parameters:{}},repository.read().revision);
  repository.activate(id,repository.read().revision);
  const packets=[],errors=[],pages=[],dispatched=[];
  let revoke=false;
  const checkSend=Promise.withResolvers();
  const transport=async(url,input)=>{
    if(revoke){
      const recalled=input.body.toString().includes('lilac festival');
      unlinkSync(join(root,'approved-recall',account+'.json'));
      const blocked=input.beforeSend?.()===false;
      checkSend.resolve({recalled,blocked,archive:input.body.toString().match(/Archive only [0-9]+/g)});
      throw Error('Cancelled synthetic dispatch');
    }
    if(input.beforeSend&&!input.beforeSend())throw Error('cancelled');
    dispatched.push(performance.now());
    const body=JSON.parse(input.body.toString());
    packets.push(body);
    const response=mock(protocol,body.stream,false,false,{id:'c',text:JSON.stringify({reply:'Synthetic reply'})});
    return new Response(response,{headers:{'content-type':body.stream?'text/event-stream':'application/json'}});
  };
  const origin='https://phone.example',host='phone.example',pool=new Agent({keepAlive:true,maxSockets:3});
  const socketPath=process.platform==='win32'?'\\\\.\\pipe\\'+randomUUID():join(root,'app.sock');
  const account=randomUUID(),generation=authority.generation,role='a';
  const python=process.env.SNOW_PHONE_OB_PYTHON,server=process.env.SNOW_PHONE_OB_SERVER;
  assert.ok(python&&server);
  const cfg={root:join(root,'memory'),python,server,...accountRecall(root,account,generation)};
  const creator=new MemoryWriter(authority.repo,cfg,{extract(){assert.fail('No extraction')}});
  creator.initialize();
  const space=creator.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=?').get(role).space;
  assert.ok(creator.permissions(role).read);
  try{
    await creator.manager.run(role,randomUUID(),async()=>{});
    const dir=join(cfg.root,hash(space+'\0'+role),'vault','dynamic','event');
    mkdirSync(dir,{recursive:true});
    const expected=new Map();
    const created=new Date().toISOString().slice(0,19);
    for(let i=1;i<=897;i++){
      const id=i.toString(16).padStart(12,'0');
      const title=i===897?'Lilac clocktower':i===896?'Private clocktower':'Museum pebble '+i;
      const content=i===897?'The clocktower hosts a lilac festival every spring.':i===896?'The clocktower contains a private toy.':'Pebble '+i+' belongs to the rock collection in the museum.';
      const meta={id,title,name:created+' '+title,type:'dynamic',domain:['event'],tags:['event','synthetic'],
        importance:6,activation_count:0,imported:true,source_tool:'import_memory',created,last_active:created,valence:0.5,arousal:0.3};
      writeFileSync(join(dir,id+'.md'),'---\n'+JSON.stringify(meta)+'\n---\n'+content+'\n',{flag:'wx'});
      if(i!==896)expected.set(id,creator.digest(role,{...meta,content}));

    }
    const grant=await prepareAccountRecall(creator,account,generation,role,expected);
    assert.equal(grant.records.length,896);
    mkdirSync(join(root,'approved-recall'),{mode:0o700});
    writeFileSync(join(root,'approved-recall',account+'.json'),JSON.stringify(grant),{flag:'wx',mode:0o600});
  }finally{

    await creator.shutdown();
  }
  const app=createCore({port:8765,bootstrap:randomUUID(),authority,repository,accountId:account,memoryConfig:cfg,
    accountActive:()=>true,accountClaim:()=>true,chat:{transport,approveAddress:async()=>{}},
    proxy:{origin,path:socketPath,isHealth:()=>false,accept:req=>req.headers.host===host}});
  let browser,disposeRoute,deny=false,hold;
  t.after(async()=>{
    await disposeRoute?.();await browser?.close();pool.destroy();await app.close();
    await rm(root,{recursive:true,force:true});
  });
  await app.listen({path:socketPath});
  browser=await chromium.launch();
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  disposeRoute=await routeGateway(context,async route=>{
    const info=route.request(),url=new URL(info.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/account-client.js')return route.fulfill({contentType:'text/javascript',body:accountClient});
    if(url.pathname==='/api/v1/b2/sense')return route.fulfill({json:{paired:false}});
    const headers=await info.allHeaders();
    if(url.pathname==='/api/v1/business/archived-messages'){
      pages.push({role:url.searchParams.get('role'),limit:url.searchParams.get('limit'),generation:headers['x-snow-phone-generation']});
      if(deny)return route.fulfill({status:403,json:{error:'forbidden'}});
    }
    if(url.pathname.endsWith('/settings-session')&&headers.origin===origin&&info.resourceType()==='fetch'){
      Object.assign(headers,{'sec-fetch-mode':'same-origin','sec-fetch-site':'same-origin','sec-fetch-dest':'empty'});
    }
    delete headers['accept-encoding'];
    let inputData=info.postDataBuffer();
    if(revoke&&url.pathname==='/api/v1/b2/private-chat'){
      const input=JSON.parse(inputData);
      delete input.personal;
      inputData=Buffer.from(JSON.stringify(input));
      headers['content-length']=String(inputData.length);
      t.diagnostic('memory only');
    }
    const result=await new Promise((resolve,reject)=>{
      const req=request({socketPath,agent:pool,path:url.pathname+url.search,method:info.method(),headers:{...headers,host}},res=>{
        const parts=[];res.on('data',data=>parts.push(data));
        res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(parts)}));
      });
      req.on('error',reject);req.end(inputData);
    });
    if(result.status>=400)errors.push([url.pathname,result.status]);
    if(url.pathname==='/api/v1/business/archived-messages'&&hold)await hold.promise;
    for(const h of ['connection','transfer-encoding','content-length'])delete result.headers[h];
    if(result.headers['set-cookie'])result.headers['set-cookie']=result.headers['set-cookie'].join('\n');
    if(info.isNavigationRequest())result.body=probePhone(result.body.toString(),
      'globalThis.fixture={state,messageMenu,chat:id=>go("chat",id),ready:()=>!pageWrites.outstandingSaves&&!pageWrites.pendingStateSave};');
    await route.fulfill(result);
  });
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(()=>!!globalThis.fixture);
  await page.evaluate(()=>globalThis.fixture.chat('a'));
  // A regular foreground visit, without opening the memory center.
  await page.locator('#thread [data-archived-id]').first().waitFor();
  assert.equal(await page.locator('dialog.archived-chat,[data-archived-chat]').count(),0);
  const ask=async()=>{
    const startAt=Date.now();
    const start=packets.length;
    await page.locator('#chatForm textarea[name=message]').fill('clocktower');
    const clicked=performance.now();
    await page.locator('#chatForm .chat-send[type=submit]').click();
    await page.waitForFunction(n=>globalThis.fixture.ready()&&globalThis.fixture.state.messages.filter(m=>m.author==='char'&&m.text==='Synthetic reply').length===n,start+1);
    assert.equal(packets.length,start+1);
    t.diagnostic('Synthetic click to authorized model dispatch (ms) '+Math.round(dispatched[start]-clicked));
    const text=JSON.stringify(packets.at(-1));
    assert.doesNotMatch(text,/Archive only|Withdrawn body|Do not render|Available quote|private toy/);
    const log=authority.repo.enableMemory().prepare('SELECT count(*) AS n FROM memory_recall_logs').get().n;
    t.diagnostic('logs '+log+' packets '+packets.length+' elapsed '+(Date.now()-startAt)+' memoryEnabled '+await page.evaluate(()=>globalThis.SnowPhoneModelClient.memoryEnabled));
    return text.includes('lilac festival');
  };
  const first=await ask();
  const second=await ask();
  const third=await ask(),fourth=await ask();
  t.diagnostic('first='+first+' second='+second+' third='+third+' fourth='+fourth);
  assert.ok(first);
  assert.ok(second);
  assert.ok(third&&fourth);
  assert.deepEqual(errors,[]);
  // Follow the real message binding through the HTTP gateway and turn log.
  await page.evaluate(()=>{
    const {state,messageMenu}=globalThis.fixture;
    state.settings.systemLanguage='zh-CN';
    messageMenu(state.messages.findLast(m=>m.author==='char'&&m.text==='Synthetic reply'));
  });
  await page.locator('[data-message=turnMemory]').tap();
  const turnDialog=page.getByRole('dialog',{name:'本轮记忆'});
  const details=turnDialog.locator('.turn-recall-details');
  await details.waitFor({timeout:5000});
  assert.equal(await page.locator('dialog[open] .message-actions').count(),0);
  assert.match(await page.locator('[data-turn-memory]').first().innerText(),/lilac festival/);
  await details.locator('summary').tap();
  await page.locator('.turn-recall-details[open] dl').first().waitFor({timeout:5000});
  assert.match(await details.innerText(),/普通长期记忆\s*1/);
  assert.doesNotMatch(await details.innerText(),/private toy|Archive only|Withdrawn body/);
  await page.keyboard.press('Escape');
  await turnDialog.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
  // Four live turns leave one older turn in this private window.
  await page.evaluate(()=>{globalThis.fixture.state.settings.history=5;});
  revoke=true;
  // A memory-only account request without optional app tools still needs the send-time check.
  await page.locator('#chatForm textarea[name=message]').fill('clocktower');
  await page.locator('#chatForm .chat-send[type=submit]').click();
  assert.deepEqual(await checkSend.promise,{recalled:true,blocked:true,archive:['Archive only 5085']});
});

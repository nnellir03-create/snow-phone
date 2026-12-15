import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import snapshot from '../../storage/snapshot.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {backupLibrary,restoreLibraryBackup,verifyLibraryBackup} from '../dist/business/library-backup.js';

for(const cursor of [undefined,-1,1.5,Number.MAX_SAFE_INTEGER+1]){
  test('E3 blocks invalid salary cursor '+String(cursor)+' without a receipt',async t=>{
    const root=await mkdtemp(join(tmpdir(),'snow-phone-cursor-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const input=await snapshot.capture({readRaw:()=>JSON.stringify({wallet:{nextSalaryMonth:cursor,
      ledger:[{id:'opening',cents:750}]}}),books:async()=>[]},'synthetic');
    const repo=open(root);
    const backup=join(root,'before');
    try{
      await importCandidate(repo,input,()=>{});
      await backupLibrary(repo,backup);
    }finally{repo.close();}
    const audit=await auditCandidate(backup,input,root);
    assert.ok(audit.blockers.includes('business_salary_cursor_missing'));
    const copy=join(root,'copy');
    await restoreLibraryBackup(backup,copy);
    const restored=open(copy);
    try{
      const before=restored.apps.read();
      assert.throws(()=>restored.apps.apply(randomUUID(),{action:'settle-salary',revision:before.wallet.revision}),
        {status:409,code:'business_salary_cursor_missing'});
      assert.deepEqual(restored.apps.read(),before);
      await backupLibrary(restored,join(root,'after'));
      const after=await auditCandidate(join(root,'after'),input,root);
      assert.deepEqual(after.inventory,audit.inventory);
    }finally{restored.close();}
  });
}
test('E3 restored wallet crosses December and January fifth once',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date(2031,0,4,12).getTime()});
  const root=await mkdtemp(join(tmpdir(),'snow-phone-boundary-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const input=await snapshot.capture({readRaw:()=>JSON.stringify({wallet:{nextSalaryMonth:2030*12+11,ledger:[]}}),books:async()=>[]},'synthetic');
  const repo=open(root);
  const backup=join(root,'before');
  try{
    await importCandidate(repo,input,()=>{});
    await backupLibrary(repo,backup);
  }finally{repo.close();}
  assert.deepEqual((await auditCandidate(backup,input,root)).blockers,[]);
  const copy=join(root,'copy');
  await restoreLibraryBackup(backup,copy);
  const restored=open(copy);
  const key=randomUUID();
  const command={action:'settle-salary',revision:2};
  try{
    assert.equal(restored.apps.apply(randomUUID(),{...command,revision:1}).paid,1);
    t.mock.timers.setTime(new Date(2031,0,5,12).getTime());
    assert.equal(restored.apps.apply(key,command).paid,1);
  }finally{restored.close();}
  t.mock.timers.setTime(new Date(2031,0,6,12).getTime());
  const next=open(copy);
  try{
    assert.equal(next.apps.apply(key,command).replayed,true);
    assert.equal(next.apps.apply(randomUUID(),{...command,revision:3}).paid,0);
    assert.deepEqual(next.apps.read().wallet.ledger.map(row=>row.id),['salary:2030-12-05','salary:2031-01-05']);
  }finally{next.close();}
});
test('E3 inconsistent existing salary cannot advance cursor',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date(2031,0,5,12).getTime()});
  const root=await mkdtemp(join(tmpdir(),'snow-phone-duplicate-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const input=await snapshot.capture({readRaw:()=>JSON.stringify({wallet:{nextSalaryMonth:2030*12+11,
    ledger:[{id:'salary:2031-01-05',kind:'salary',cents:1}]}}),books:async()=>[]},'synthetic');
  const repo=open(root);
  try{
    await importCandidate(repo,input,()=>{});
    const before=repo.apps.read();
    assert.throws(()=>repo.apps.apply(randomUUID(),{action:'settle-salary',revision:1}),{status:409,code:'business_salary_entry_conflict'});
    assert.deepEqual(repo.apps.read(),before);
    await backupLibrary(repo,join(root,'before'));
    assert.ok((await auditCandidate(join(root,'before'),input,root)).blockers.includes('business_salary_entry_conflict'));
  }finally{repo.close();}
});

test('E3 only settles due local fifths once and persists the cursor through restart',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-e3-wallet-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const now=new Date();
  const due=now.getFullYear()*12+now.getMonth()-(now.getDate()<5?1:0);
  const input=await snapshot.capture({readRaw:()=>JSON.stringify({wallet:{nextSalaryMonth:due-1,ledger:[]}}),books:async()=>[]},'synthetic');
  const key=randomUUID();
  const command={action:'settle-salary',revision:1};
  const repo=open(root);
  try{
    await importCandidate(repo,input,()=>{});
    assert.equal(repo.apps.read().wallet.balance,0);
    assert.equal(repo.apps.apply(key,command).paid,2);
    assert.equal(repo.apps.read().wallet.balance,1200000);
    assert.throws(()=>repo.apps.apply(randomUUID(),command));
  }finally{repo.close();}
  const next=open(root);
  try{
    assert.equal(next.apps.apply(key,command).replayed,true);
    assert.equal(next.apps.apply(randomUUID(),{...command,revision:2}).paid,0);
    assert.equal(next.apps.read().wallet.value.nextSalaryMonth,due+1);
    for(const entry of next.apps.read().wallet.ledger)assert.match(entry.id,/^salary:\d{4}-\d{2}-05$/);
  }finally{next.close();}
});
test('E3 Chromium freezes Legacy, imports through Fastify and reads all adapters after reload',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-e3-browser-'));
  const socket=createServer();
  await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));
  const {port}=socket.address();
  await new Promise(resolve=>socket.close(resolve));
  const bootstrap=randomUUID();
  const app=createCore({port,bootstrap,repository:new ConfigRepository(':memory:'),businessProfiles:open(root),
    transport:()=>assert.fail('unexpected upstream')});
  t.after(async()=>{await app.close();await rm(root,{recursive:true,force:true});});
  const origin=await app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route(origin+'/storage/*',route=>route.fulfill({contentType:'text/javascript',
    path:fileURLToPath(new URL('../..'+new URL(route.request().url()).pathname,import.meta.url))}));
  await page.route(origin+'/fixture',route=>route.fulfill({contentType:'text/html',body:
    '<script src="/storage/legacy-store.js"></script><script src="/storage/snapshot.js"></script><script src="/ai/core-client.js"></script>'}));
  await page.goto(origin+'/fixture');
  const token=await page.evaluate(async ({bootstrap,raw})=>{
    const legacy=globalThis.SnowPhoneLegacyStore.createStore();
    legacy.writeState(raw);
    await legacy.books('readwrite',store=>store.put({id:'book',text:'原书',title:'书',format:'txt'}));
    const initial=legacy.readVersion();
    const token=await legacy.freezeMigration(initial);
    const frozen=legacy.readVersion();
    const archive=await legacy.withSaveLock(async()=>{
      legacy.requireVersion(frozen);
      const result=await globalThis.SnowPhoneSnapshot.capture(legacy,globalThis.location.origin);
      legacy.requireVersion(frozen);
      return result;
    });
    const second=globalThis.SnowPhoneLegacyStore.createStore();
    let release;
    await legacy.withSaveLock(async()=>{
      release=second.releaseMigration(token);
      const concurrent=await globalThis.SnowPhoneSnapshot.capture(legacy,globalThis.location.origin);
      legacy.requireVersion(frozen);
      if(JSON.parse(concurrent.payload).raw!==initial.raw)throw Error('Inconsistent frozen snapshot');
    });
    await release;
    try{
      legacy.commitRaw(initial.raw,initial);
      throw Error('Stale writer accepted');
    }catch(error){if(error.cause!=='conflict')throw error;}
    legacy.writeState({...legacy.readState(),notes:[{id:'n',body:'冻结间写入'}]});
    const finalToken=await legacy.freezeMigration(legacy.readVersion());
    const client=globalThis.SnowPhoneModelClient;
    await client.connectCore(bootstrap);
    const apps=client.remainingAppsStore({source:'sqlite'});
    const finalArchive=await legacy.withSaveLock(()=>globalThis.SnowPhoneSnapshot.capture(legacy,globalThis.location.origin));
    if(finalArchive.payload===archive.payload)throw Error('Stale capture');
    await apps.importBackup(finalArchive);
    if((await apps.read()).notes[0].value.body!=='冻结间写入')throw Error('Lost intervening write');
    await apps.save({operationId:crypto.randomUUID(),command:{action:'edit',kind:'note',id:'n',revision:1,value:{body:'服务端'}}});
    return finalToken;
  },{bootstrap,raw});
  await page.reload();
  const result=await page.evaluate(async ({bootstrap,token})=>{
    const client=globalThis.SnowPhoneModelClient;
    await client.connectCore(bootstrap);
    const mode={source:'sqlite'};
    const legacy=globalThis.SnowPhoneLegacyStore.createStore();
    const profile=await client.profileStore(mode).read();
    const messages=await client.conversationStore(mode).messages('a');
    const life=await client.characterLifeStore(mode).read('a');
    const social=await client.socialStore(mode).read();
    const library=await client.libraryStore(mode).book('book');
    const apps=await client.remainingAppsStore(mode).read();
    const original=legacy.readState().notes[0].body;
    await legacy.releaseMigration(token);
    return [profile.roles.length,messages.items.length,life.collections.diary.length,social.moments.length,
      library.book.title,apps.notes[0].value.body,original];
  },{bootstrap,token});
  assert.deepEqual(result,[1,3,1,1,'书','服务端','冻结间写入']);
});

const text='原文📚\r\n'.repeat(150000);
const image=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de','hex');
const audio=Buffer.from('524946460c000000574156456461746100000000','hex');
const message={role:'a',author:'user',text:' 相同原文 ',createdAt:10,extension:{kept:true}};
const raw={
  user:{name:'User',avatar:'data:image/png;base64,'+image.toString('base64')},
  roles:[{id:'a',chatDaily:{diaries:[{day:'2030-01-01',text:'旧日记'}],schedule:{day:'2030-01-01',text:'活动'}}}],
  messages:[{...message,id:'m',shopOrderId:'o'},message,{...message,id:'m',generatedVoice:{mime:'audio/wav',base64:audio.toString('base64')}}],
  callHistory:[{id:'c',role:'a',turns:[{author:'char',text:'通话'}]}],
  posts:[{id:'p',text:'动态',visibility:'public',comments:['评论']}],
  forum:{profile:{name:'User'},posts:[{id:'post',author:'self',text:'论坛'}]},
  couples:{a:{acceptedAt:10,garden:{journal:{rose:{count:1}}},keepsakes:{m:{id:'m',text:'收藏'}}}},
  notes:[{id:'n',body:'旧便签'}],worldbooks:[{id:'w',roles:['a'],entries:[{content:'规则'}]}],
  sharedMusicPlaylists:{a:{title:'歌单',tracks:[{id:'track'}]}},
  shopping:{orders:[{id:'o',roleId:'a',lines:[{cents:125,qty:2}]}],cart:[]},
  wallet:{nextSalaryMonth:2030*12,ledger:[{id:'opening',cents:1000},{id:'shopping:o',cents:-250}]},
  inspectedPhones:{a:{extension:'快照'}}
};
async function source(){
  return snapshot.capture({readRaw:()=>JSON.stringify(raw),books:async()=>[
    {id:'b',title:'书',text,anchor:1},{id:'progress:b',readingState:{anchor:7,charId:'a',
      discussion:[{charId:'a',anchor:7,answer:'共读'}]}}]},'synthetic');
}
function open(dir){
  return new ProfileRepository(join(dir,'snow-phone-business.sqlite3'),join(dir,'media'));
}
test('E3 full synthetic candidate, replay, independent restore and preservation of later writes',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-e3-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const input=await source();
  const repo=open(root);
  const first=join(root,'first'),second=join(root,'second');
  try{
    let checks=0;
    await assert.rejects(importCandidate(repo,input,()=>{if(++checks===2)throw Error('freeze');}),/freeze/);
    assert.equal(repo.source(),'legacy');
    const imported=await importCandidate(repo,input,()=>{});
    assert.equal(imported.replayed,false);
    const originalDir=join(root,'original');
    await backupLibrary(repo,originalDir);
    const before=await auditCandidate(originalDir,input,root);
    const replay=await importCandidate(repo,input,()=>{});
    for(const key of ['conversation','life','social','library','apps'])assert.equal(replay[key].replayed,true);
    await backupLibrary(repo,first);
    const audit=await auditCandidate(first,input,root);
    assert.deepEqual(audit.blockers,[],JSON.stringify(audit.issues));
    assert.deepEqual(audit.inventory,before.inventory);
    assert.equal(audit.balance,750);
    assert.equal(audit.references,2);
    assert.equal(audit.files.length,3);
    assert.equal(audit.inventory.find(row=>row.table==='messages').stored,3);
    if(process.env.SNOW_PHONE_E3_SYNTHETIC_REPORT)await writeFile(process.env.SNOW_PHONE_E3_SYNTHETIC_REPORT,
      JSON.stringify({...audit,inventory:audit.inventory.map(row=>({...row,existingOnReplay:row.stored,addedOnReplay:0}))},null,2),{flag:'wx'});
    repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id:'n',revision:1,value:{body:'切换后新增内容'}});
    await backupLibrary(repo,second);
    const direct=new DatabaseSync(join(root,'snow-phone-business.sqlite3'));
    try{
      direct.exec("UPDATE messages SET payload=json_set(payload,'$.text','被改写') WHERE id='m'");
      direct.exec("UPDATE notes SET payload=json_set(payload,'$.body','changed')");
      direct.exec("UPDATE wallet_ledger SET cents=cents+1 WHERE ordinal=0");
    }finally{direct.close();}
    const altered=join(root,'altered');
    await backupLibrary(repo,altered);
    const rejected=await auditCandidate(altered,input,root);
    assert.ok(rejected.blockers.includes('message_identity_or_text'));
    assert.ok(rejected.blockers.includes('wallet_balance'));
    assert.ok(rejected.blockers.includes('notes_digest'));
  }finally{repo.close();}
  for(const [dir,expected] of [[first,'旧便签'],[second,'切换后新增内容']]){
    const restored=dir+'-restored';
    await restoreLibraryBackup(dir,restored);
    const reopened=open(restored);
    try{
      assert.equal(reopened.apps.read().notes[0].value.body,expected);
      assert.equal(reopened.conversations.get('a','m').profile.extension.kept,true);
      const library=reopened.library;
      const book=library.readBook('b');
      assert.equal(book.progress.anchor,7);
      assert.equal(book.discussion[0].answer,'共读');
      const body=library.body('b',book.version);
      assert.equal((await readFile(await library.files.verify(body))).toString('utf16le'),text);
      for(const [key,bytes] of [[{kind:'profile',id:'user',sub:'user'},image],
        [{kind:'message',id:reopened.conversations.list('a',10).items.find(row=>row.profile.generatedVoice).id,sub:''},audio]]){
        const ref=library.references(key)[0];
        assert.deepEqual(await readFile(await library.files.verify(library.content(ref.id))),bytes);
      }
    }finally{reopened.close();}
  }
  const inventory=await verifyLibraryBackup(second);
  const path=join(second,'media','objects',inventory.files[0].sha256);
  await writeFile(path,Buffer.alloc(inventory.files[0].bytes));
  await assert.rejects(verifyLibraryBackup(second));
  await rm(path);
  await assert.rejects(verifyLibraryBackup(second));
  await copyFile(join(second,'manifest.json'),join(first,'manifest.json'));
  await assert.rejects(verifyLibraryBackup(first),/mismatch/);
});

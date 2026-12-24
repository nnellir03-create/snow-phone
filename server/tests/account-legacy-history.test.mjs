import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import snapshot from '../../storage/snapshot.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate,auditCandidate} from '../dist/business/migration-audit.js';
import {backupLibrary} from '../dist/business/library-backup.js';
import {openAuthority,publishCandidate} from '../dist/business/authority.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {createCore} from '../dist/core/app.js';
import {clearInteractions} from '../dist/core/clear-interactions.js';

const photo='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';
const role='Alpha',other='Beta';
const makeState=()=>({
  user:{name:'Synthetic'},roles:[role,other].map(id=>({id,name:id})),
  messages:[...Array.from({length:5085},(_,i)=>({role,id:'m'+i,author:i>=5000?'system':i%2?'char':'user',
    text:i===5?'withdrawn sentinel':'synthetic '+i,createdAt:100+Math.floor(i/2),
    ...i===5?{revoked:true}:i===4?{photo}:i===7?{replyToId:'m4'}:{}})),
    {role:other,id:'other',author:'user',text:'other role',createdAt:99999}],
  couples:{Alpha:{keepsakes:{m4:{by:'user',text:'synthetic 4'}}}}
});
async function prepare(context,stage,change=()=>{}){
  const root=await mkdtemp(join(tmpdir(),'sp-h-'));
  context.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
  const state=makeState();change(state);
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  const repo=new ProfileRepository(join(root,'db.sqlite3'),join(root,'media'));
  const base=join(root,'raw'),target=join(root,'candidate'),online=join(root,'isolated');
  try{
    await importCandidate(repo,input,()=>{});
    await backupLibrary(repo,base);
    const audit=await auditCandidate(base,input,root);
    assert.deepEqual(audit.blockers,[]);
    if(stage){
      // Stage the audited, detached database only. The original remains sealed.
      const count=repo.conversations.stageAccountHistory(audit.sourceDigest);
      assert.equal(count,5086);
      assert.equal(repo.conversations.stageAccountHistory(audit.sourceDigest),count);
      const updated=await backupLibrary(repo,target);
      await publishCandidate(online,target,{...audit,...updated});
    }else await publishCandidate(online,base,audit);
    return {open:()=>openAuthority(online),root,base,online};
  }finally{repo.close()}
}
async function openForeground(a){
  const repository=new ConfigRepository(':memory:',true);
  const offline=async()=>assert.fail('Unexpected network access');
  try{
    const app=createCore({port:8765,bootstrap:randomUUID(),authority:a,accountId:randomUUID(),accountActive:()=>false,
      repository,proxy:{origin:'https://phone.example',accept:()=>false,isHealth:()=>false},managed:false,
      chat:{transport:offline,approveAddress:offline}});
    await app.ready();
    return app;
  }catch(e){repository.close();a.repo.close();throw e}
}
test('raw imports remain sealed, even on the account foreground',async context=>{
  const t=await prepare(context,false);
  await assert.rejects(openForeground(await t.open()),/Foreground access unavailable/);
});
test('Published local imports remain read-only when a page quotes them',async context=>{
  const fixture=await prepare(context,false);
  const authority=await fixture.open();
  const c=authority.repo.conversations;
  try{
    const target={id:'m0',revision:c.get(role,'m0').revision};
    const write=command=>c.saveMessages(role,randomUUID(),command,{session:'owner'});
    write({action:'append',messages:[{id:'live',profile:{author:'user',text:'Follow-up',quotes:[{id:target.id}]}}]});
    for(const command of [{action:'edit',target,patch:{text:'Changed'}},{action:'delete',target},
      {action:'remember',target,remembered:true},{action:'withdraw',targets:[target]}])
      assert.throws(()=>write(command),e=>e.code==='app_tool_permission_denied');
    assert.throws(()=>c.bindUserTurn(role,randomUUID(),target,'new-turn'),e=>e.code==='app_tool_permission_denied');
    const {db,library}=authority.repo;
    const file=db.prepare("SELECT object_id FROM media_references WHERE owner_kind='message' AND owner_id='m4'").get();
    const key={kind:'message',id:target.id,sub:''};
    assert.throws(()=>library.setReference(randomUUID(),key,['photo'],0,library.uploadedMedia(file.object_id)),
      e=>e.code==='app_tool_permission_denied');
    assert.equal(c.get(role,target.id).revision,target.revision);
    assert.deepEqual(library.references(key),[]);
    assert.equal(c.get(role,target.id).profile.photo,undefined);
    assert.equal(c.get(role,target.id).profile.text,'synthetic 0');
  }finally{authority.repo.close()}
});

test('an isolated account history starts and reopens without making an old message writable',async context=>{
  const t=await prepare(context,true);
  const a=await t.open();
  const app=await openForeground(a);
  try{
    const c=a.repo.conversations;
    assert.equal(c.hasImportedHistory(),false);
    const live=c.list(role,100);
    assert.deepEqual(live.items,[]);
    assert.equal(live.archivedCount,5085);
    assert.throws(()=>c.get(role,'m4'));
    let after,ids=[],pages=0,picture;
    do{
      const page=c.archivedMessages(role,100,after);
      assert.equal(page.total,5085);
      assert.ok(page.items.every(x=>x.historyOnly&&x.role===role));
      for(const x of page.items){
        if(x.id==='m5')assert.ok(x.profile.revoked&&!JSON.stringify(x).includes('sentinel'));
        if(x.id==='m4')picture=x.profile.photo;
        if(x.id==='m7')assert.equal(x.profile.replyToId,'m4');
      }
      ids=[...page.items.map(x=>x.id),...ids];pages++;after=page.next;
    }while(after);
    assert.equal(pages,51);
    assert.deepEqual(ids,Array.from({length:5085},(_,i)=>'m'+i));
    assert.equal(c.archivedMessages(other,100).total,1);
    assert.throws(()=>c.archivedMessages(other,1,c.archivedMessages(role,1).next));
    assert.throws(()=>c.archivedMessages('missing',1));
    assert.throws(()=>c.saveMessages(role,randomUUID(),{action:'delete',target:{id:'m4',revision:1}}));
    assert.throws(()=>c.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'m4',profile:{id:'m4',author:'user',role,text:'duplicate'}}]}));
    assert.throws(()=>c.stageAccountHistory('bad'));
    c.saveMessages(role,randomUUID(),{action:'append',messages:[{id:'new',profile:{id:'new',role,author:'user',text:'new',createdAt:123456}}]});
    assert.equal(c.list(role,100).items.length,1);
    assert.equal(c.archivedMessages(role,100).total,5085);
    a.repo.transaction(()=>a.repo.library.attachPageMedia(new Map()));
    assert.equal(a.repo.library.content(picture.split(':').at(-1)).mime,'image/png');
    assert.equal(a.repo.social.read().keepsakes[0].sourceMessageId,'m4');
  }finally{await app.close()}
  const b=await t.open();
  try{
    assert.equal(b.repo.conversations.list(role,100).items[0].id,'new');
    assert.equal(b.repo.conversations.archivedMessages(role,1).items[0].id,'m5084');
    const copy=join(t.root,'clear.sqlite3');
    b.repo.backupTo(copy);
    const db=new DatabaseSync(copy);
    try{
      db.exec('DROP TABLE recovery_head');
      clearInteractions(db,role,new Set());
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_history_messages WHERE role_id=?').get(role).n,0);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM account_history_messages WHERE role_id=?').get(other).n,1);
      assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined);
    }finally{db.close()}
  }finally{b.repo.close()}
});
test('Withdrawn history media stays inaccessible through old reference IDs after a save and restart',async context=>{
  const voice={mime:'audio/wav',base64:Buffer.from('524946460c000000574156456461746100000000','hex').toString('base64')};
  const t=await prepare(context,true,state=>{
    Object.assign(state.messages[5],{photo,generatedVoice:voice});
    state.messages[3].generatedVoice=voice;
  });
  let hidden;
  for(let i=0;i<2;i++){
    const a=await t.open();
    try{
      const {db,library}=a.repo;
      const key=id=>({kind:'message',id,sub:''});
      const records=db.prepare("SELECT id FROM media_references WHERE owner_kind='message' AND owner_id='m5' AND state='published' ORDER BY field").all();
      assert.equal(records.length,2);
      hidden??=records.map(row=>row.id);
      assert.deepEqual(records.map(row=>row.id),hidden);
      for(const [id,mime] of [['m4','image/png'],['m3','audio/wav']]){
        const [visible]=library.references(key(id));
        assert.equal(library.content(visible.id).mime,mime);
        assert.equal(library.describe(visible.id).role,role);
      }
      for(const id of hidden){
        assert.throws(()=>library.content(id),e=>e.status===404);
        assert.throws(()=>library.describe(id),e=>e.status===404);
      }
      assert.throws(()=>library.references(key('m5')),e=>e.status===404);
      if(!i)a.repo.transaction(()=>library.attachPageMedia(new Map()));
    }finally{a.repo.close()}
  }
});

test('Direct image withdrawal detaches only that message reference before a restart',async context=>{
  const fixture=await prepare(context,true);
  const first=await fixture.open();
  const {library,db,conversations}=first.repo;
  const id='live-image',key={kind:'message',id,sub:''};
  try{
    conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,profile:{id,role,author:'user',text:'Image'}}]});
    const object=db.prepare("SELECT object_id FROM media_references WHERE owner_kind='message' AND owner_id='m4'").get();
    library.setReference(randomUUID(),key,['photo'],0,library.uploadedMedia(object.object_id));
    const [image]=library.references(key);
    assert.equal(library.content(image.id).mime,'image/png');
    conversations.saveMessages(role,randomUUID(),{action:'withdraw',targets:[{id,revision:conversations.get(role,id).revision}]},{session:'owner'});
    assert.equal(db.prepare('SELECT state FROM media_references WHERE id=?').get(image.id).state,'deleted');
    assert.throws(()=>library.content(image.id));
  }finally{first.repo.close()}
  const next=await fixture.open();
  try{
    const [{id:shared}]=next.repo.library.references({...key,id:'m4'});
    assert.equal(next.repo.library.content(shared).mime,'image/png');
    assert.equal(next.repo.conversations.get(role,id).profile.revoked,true);
  }finally{next.repo.close()}
});

test('offline account promotion is repeatable and preserves operations, quotes, media and memory boundaries',async context=>{
  const t=await prepare(context,true,state=>{
    state.messages[7].replyToContent='synthetic 4';
    state.messages[9].author='assistant';
    state.messages[10].turnId='old-turn';
    state.messages[11].turnId='old-turn';
    state.messages[5].photo=photo;
    state.messages[11].replyToId='m5';
    state.messages[11].replyToContent='withdrawn sentinel';
  });
  const source=join(t.root,'snapshot'),output=join(t.root,'promoted'),live=join(t.root,'opened');
  const before=await t.open();
  try{
    before.repo.enableMemory();
    before.repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[
      {id:'recent',profile:{role,id:'recent',text:'new question',author:'user',turnId:'t',createdAt:123456,quotes:[{id:'m4',archived:true}]}}
    ]});
    await backupLibrary(before.repo,source);
  }finally{before.repo.close()}
  const {promoteAccountHistory}=await import('../dist/business/promote-account-history.js');
  const {verifyLibraryBackup}=await import('../dist/business/library-backup.js');
  const {MemoryWriter}=await import('../dist/memory/jobs.js');
  const saved=await verifyLibraryBackup(source);
  const result=await promoteAccountHistory(source,output);
  assert.equal(result.count,5086);
  assert.deepEqual(await verifyLibraryBackup(source),saved);
  await assert.rejects(promoteAccountHistory(source,output));
  await assert.rejects(promoteAccountHistory(t.base,join(t.root,'raw-output')));
  const repeated=join(t.root,'again');
  const replay=await promoteAccountHistory(output,repeated);
  assert.equal(replay.count,0);
  await publishCandidate(live,repeated,replay);
  const a=await openAuthority(live);
  const writer=new MemoryWriter(a.repo,{}, {extract(){assert.fail('No extraction')}});
  try{
    const c=a.repo.conversations;
    const write=command=>c.saveMessages(role,randomUUID(),command,{session:'owner'});
    const row=id=>c.get(role,id);
    const ref=id=>({id,revision:row(id).revision});
    const ids=[];
    let after;
    do{
      const page=c.list(role,100,after);
      assert.ok(page.items.every(m=>!m.historyOnly));
      ids.push(...page.items.map(m=>m.id));after=page.next;
    }while(after);
    assert.deepEqual(ids,[...Array.from({length:5085},(_,i)=>'m'+i),'recent']);
    assert.equal(c.archivedMessages(role,1).total,0);
    assert.equal(row('m9').profile.author,'char');
    assert.equal(row('m5').profile.revoked,true);
    assert.ok(!JSON.stringify([row('m5'),row('m11')]).includes('sentinel'));
    assert.deepEqual(row('m7').profile.quotes,[{id:'m4'}]);
    assert.deepEqual(row('recent').profile.quotes,[{id:'m4'}]);
    assert.equal(a.repo.social.read().keepsakes[0].sourceMessageId,'m4');
    const media=row('m4').profile.photo.split(':').at(-1);
    assert.equal(a.repo.library.content(media).mime,'image/png');
    assert.equal(c.get(other,'other').profile.text,'other role');
    assert.throws(()=>c.get(other,'m4'));
    assert.throws(()=>write({action:'withdraw',targets:[ref('m9')]}));
    write({action:'edit',target:ref('m4'),patch:{text:'edited'}});
    write({action:'delete',target:ref('m6')});
    assert.throws(()=>row('m6'));
    assert.equal(writer.source(role,'m4').text,'edited');
    assert.deepEqual(writer.pending(role).map(r=>r.id),['recent']);
    assert.equal(writer.pending(role,true)[0].total,1);
    const chat=()=>c.chatContext({role,id:'recent'},'t','new question',6000);
    assert.equal(chat().quotes[0].preview,'edited');
    const {turnId}=await import('../dist/contracts.js');
    const sourceTurn=row('m10').profile.turnId;
    assert.equal(turnId.safeParse(sourceTurn).success,true);
    assert.equal(row('m11').profile.turnId,sourceTurn);
    const oldChat=c.chatContext({role,id:'m10'},sourceTurn,'synthetic 10',3);
    assert.equal(oldChat.history.find(r=>r.ref?.id==='m9').ref.withdrawable,true);
    write({action:'withdraw',targets:[ref('m4')]});
    assert.equal(chat().quotes[0],null);
    assert.equal(writer.source(role,'m4'),undefined);
    assert.throws(()=>a.repo.library.content(media));
    assert.throws(()=>a.repo.library.references({kind:'message',id:'m5',sub:''}));
    assert.ok(!JSON.stringify(chat()).includes('edited'));
    write({action:'regenerate',source:ref('m10'),replaces:[ref('m11')],messages:[{
      id:'m11',profile:{role,author:'char',turnId:sourceTurn,attemptId:randomUUID(),text:'Fresh reply'}
    }]});
    assert.equal(row('m11').profile.text,'Fresh reply');
    assert.deepEqual(writer.pending(role).map(r=>r.id),['m11','recent']);
  }finally{await writer.shutdown();a.repo.close()}
  const opened=await openAuthority(live);
  try{
    const c=opened.repo.conversations;
    assert.equal(c.get(role,'m4').profile.revoked,true);
    assert.equal(c.get(role,'m4').profile.text,'');
    assert.equal(c.archivedMessages(role,1).total,0);
    assert.equal(c.chatContext({role,id:'recent'},'t','new question',1).quotes[0],null);
    const {recoverGeneration}=await import('../dist/business/recovery.js');
    const generation=join(live,opened.generation),copy=join(t.root,'recovered-copy');
    const replayed=await recoverGeneration(join(generation,'baseline'),copy,join(generation,'history.sqlite3'),
      join(generation,'recovery-media'),opened.repo.watermark());
    assert.ok(replayed>0);
    const db=new DatabaseSync(join(copy,'snow-phone-business.sqlite3'));
    try{
      assert.equal(JSON.parse(db.prepare("SELECT payload FROM messages WHERE id='m4'").get().payload).revoked,true);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM account_history_messages").get().n,0);
      db.exec('DROP TABLE recovery_head');
      clearInteractions(db,role,new Set());
      assert.deepEqual(db.prepare('SELECT message_id FROM account_message_origins').all().map(r=>r.message_id),['other']);
      assert.equal(db.prepare('PRAGMA foreign_key_check').get(),undefined);
    }finally{db.close()}
  }finally{opened.repo.close()}
});

test('promotion resolves old quoted IDs within their role, never guesses duplicates, and preserves explicit archive IDs',async context=>{
  const turnId=randomUUID();
  const fixture=await prepare(context,true,state=>{
    Object.assign(state.messages[0],{role:other,id:'shared'});
    Object.assign(state.messages[2],{id:'shared',attemptId:null});
    Object.assign(state.messages[6],{turnId,replyToId:'shared',replyToContent:'old copy'});
    state.messages[3].attemptId='replacement';
    Object.assign(state.messages[10],{turnId:randomUUID(),quotes:[
      {id:'m3',attemptId:'original'},{id:'m3',attemptId:'replacement'}]});
    state.messages[8].id=state.messages[9].id='ambiguous';
    Object.assign(state.messages[12],{turnId:randomUUID(),replyToId:'ambiguous',replyToContent:'ambiguous copy'});
  });
  const source=join(fixture.root,'snapshot'),target=join(fixture.root,'candidate2'),live=join(fixture.root,'new');
  const before=await fixture.open();
  let stable;
  try{
    stable=before.repo.db.prepare('SELECT id FROM account_history_messages WHERE role_id=? AND source_ordinal=2').get(role).id;
    assert.notEqual(stable,'shared');
    before.repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[
      {id:'recent',profile:{role,id:'recent',text:'live',author:'user',turnId:randomUUID(),createdAt:123456,
        quotes:[{id:stable,archived:true},{id:'ambiguous',archived:true}]}}
    ]});
    await backupLibrary(before.repo,source);
  }finally{before.repo.close()}
  const {promoteAccountHistory}=await import('../dist/business/promote-account-history.js');
  const audit=await promoteAccountHistory(source,target);
  await publishCandidate(live,target,audit);
  const after=await openAuthority(live);
  try{
    const c=after.repo.conversations;
    const row=id=>c.get(role,id);
    const quotes=id=>c.chatContext({role,id},row(id).profile.turnId,row(id).profile.text,0).quotes;
    assert.deepEqual(row('m6').profile.quotes,[{id:stable}]);
    assert.equal(row(stable).profile.attemptId,undefined);
    assert.equal(quotes('m6')[0].preview,'synthetic 2');
    assert.equal(quotes('m12')[0],null);
    assert.deepEqual(quotes('m10').map(q=>q?.preview??null),[null,'synthetic 3']);
    assert.ok(!JSON.stringify(row('m12')).includes('ambiguous copy'));
    assert.deepEqual(quotes('recent').map(q=>q?.preview),['synthetic 2','synthetic 8']);
    c.saveMessages(role,randomUUID(),{action:'withdraw',targets:[{id:stable,revision:row(stable).revision}]},{session:'owner'});
    assert.equal(quotes('m6')[0],null);
    assert.equal(quotes('recent')[0],null);
    assert.equal(quotes('recent')[1].preview,'synthetic 8');
    assert.equal(c.get(other,'shared').profile.text,'synthetic 0');
  }finally{after.repo.close()}
});

test('promotion blocks remapped and ambiguous keepsakes and reports only the count',async context=>{
  const fixture=await prepare(context,true,state=>{
    Object.assign(state.messages[0],{role:other,id:'m4'});
    state.messages[8].id=state.messages[9].id='ambiguous';
    state.couples[role].keepsakes.ambiguous={by:'user',text:'saved text'};
  });
  const source=join(fixture.root,'snapshot'),target=join(fixture.root,'candidate2');
  const before=await fixture.open();
  try{await backupLibrary(before.repo,source);}finally{before.repo.close()}
  const {promoteAccountHistory}=await import('../dist/business/promote-account-history.js');
  const {verifyLibraryBackup}=await import('../dist/business/library-backup.js');
  const {access}=await import('node:fs/promises');
  const baseline=await verifyLibraryBackup(source);
  await assert.rejects(promoteAccountHistory(source,target),{message:'Unsafe account keepsake links: 2'});
  await assert.rejects(access(target),{code:'ENOENT'});
  assert.deepEqual(await verifyLibraryBackup(source),baseline);
});

for(const scenario of ['dot-prefixed child','linked parent']){
  test('offline staging rejects a '+scenario+' inside the source before writing',async context=>{
    const {symlink,readdir,mkdir}=await import('node:fs/promises');
    const {execFile}=await import('node:child_process');
    const {promisify}=await import('node:util');
    const {fileURLToPath}=await import('node:url');
    const root=await mkdtemp(join(tmpdir(),'sp-stage-'));
    context.after(()=>rm(root,{recursive:true,force:true,maxRetries:4}));
    const source=join(root,'source'),alias=join(root,'alias');
    await mkdir(source);
    if(scenario==='linked parent')await symlink(source,alias,process.platform==='win32'?'junction':'dir');
    const stage=scenario==='linked parent'?join(alias,'candidate'):join(source,'..prefix');
    await assert.rejects(promisify(execFile)(process.execPath,[
      fileURLToPath(new URL('../../scripts/promote-account-history.mjs',import.meta.url)),source,stage
    ]),error=>error.stderr.includes('Choose a separate staging directory'));
    assert.deepEqual(await readdir(source),[]);
  });
}

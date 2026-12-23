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

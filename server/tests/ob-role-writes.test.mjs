import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';

const item={title:'Trail',content:'Walk in the hills',domain:'event'};
const changed={...item,content:'Walk along the river'};
const denied={status:'unavailable'};
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'ob-turn-'));
  const repo=new ProfileRepository(join(root,'synthetic.sqlite3'),undefined,
    {generation:randomUUID(),path:join(root,'history.sqlite3'),initialize:true});
  const writer=new MemoryWriter(repo,{root},{extract(){assert.fail('No extra model call is allowed')}});
  t.after(async()=>{await writer.shutdown();repo.close();rmSync(root,{recursive:true,force:true})});
  const db=writer.db,rows=[],sent=[];
  const ob={
    health:async()=>{},
    list:async()=>structuredClone(rows),
    get:async id=>structuredClone(rows.find(r=>r.id===id)),
    async hold(content,title,domain,importance,tag,guard){
      ob.before?.();
      guard();
      sent.push('hold');
      rows.push({id:'bucket',title,content,domain:[domain],importance,tags:[tag],
        created:'2026-01-01',archived:false,hidden:false,pinned:false,anchor:false});
      ob.after?.();
    },
    async update(id,fields,guard){
      ob.before?.();
      guard();
      sent.push('trace');
      Object.assign(rows.find(r=>r.id===id),fields);
      ob.after?.();
    }
  };
  writer.manager.run=async(role,job,fn)=>fn(ob);
  const sql=query=>repo.transaction(()=>db.exec(query));
  repo.transaction(()=>{
    db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,?,'remaining-app')")
      .run(JSON.stringify({behavior0:true,behavior1:true}));
    for(const [index,role] of ['a','b'].entries()){
      db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(role,index);
      for(let n=0;n<4;n++){
        db.prepare('INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,?,?,?)')
          .run(role+n,role,n,n===3?'char':'user','turn'+n,JSON.stringify({text:'Question '+n}));
      }
    }
  });
  writer.initialize();
  const policy=patch=>repo.transaction(()=>db.prepare("UPDATE memory_settings SET value=? WHERE role_id='a'")
    .run(JSON.stringify({...writer.permissions('a').value,organize:true,...patch})));
  policy({});
  const remember=(n,value=item,previous,guard=()=>{})=>writer.rememberFromChat('a','turn'+n,'a'+n,value,guard,previous);
  const service=new MemoryService(writer),ref=service.bind('owner',randomUUID(),'a',Date.now()+60000,1);
  const view=()=>service.handle('owner',ref,{action:'view'});
  return {writer,db,sql,ob,rows,sent,remember,policy,view};
}

test('Chat hold and trace reuse the native bucket, preserve original sources and are idempotent',async t=>{
  const {remember,view,rows,sent,writer,db}=fixture(t);
  assert.deepEqual(await remember(0),{status:'saved',id:'bucket'});
  assert.deepEqual(await remember(0),{status:'unchanged',id:'bucket'});
  assert.deepEqual(await remember(0,changed),denied);
  rows[0].anchor=true;
  const original=structuredClone(rows[0]);
  assert.deepEqual(await remember(1,changed,original),{status:'updated',id:'bucket'});
  assert.deepEqual(await remember(1,changed,original),{status:'unchanged',id:'bucket'});
  assert.deepEqual(sent,['hold','trace']);
  assert.deepEqual(rows,[{...original,content:changed.content}]);
  const [saved]=(await view()).items;
  assert.deepEqual(saved.sourceIds.sort(),['a0','a1']);
  assert.equal(saved.autoOrganizedAt,db.prepare("SELECT MAX(created) t FROM memory_jobs WHERE mode='auto' AND state='done'").get().t);
  assert.deepEqual(writer.pending('a').map(m=>m.id),['a2','a3']);
  assert.equal(db.prepare('SELECT count(*) n FROM memory_write_records').get().n,2);
});

test('Chat writes respect current permissions, source identity and cancellation at dispatch',async t=>{
  const {remember,writer,policy,sql,sent,ob}=fixture(t);
  for(const setting of [{write:false},{organize:false},{review:true}]){
    policy({write:true,review:false,...setting});
    assert.deepEqual(await remember(0),denied);
  }
  policy({write:true,review:false});
  assert.deepEqual(await writer.rememberFromChat('a','turn1','a0',item,()=>{}),denied);
  assert.deepEqual(await writer.rememberFromChat('a','turn0','b0',item,()=>{}),denied);
  assert.deepEqual(await remember(3),denied);
  let cancelled=false;
  ob.before=()=>{cancelled=true};
  assert.deepEqual(await remember(0,item,undefined,()=>{if(cancelled)throw Error('cancelled')}),denied);
  ob.before=()=>policy({write:false});
  assert.deepEqual(await remember(1),denied);
  policy({write:true});
  ob.before=()=>sql("UPDATE messages SET payload=json_set(payload,'$.revoked',json('true')) WHERE id='a2'");
  assert.deepEqual(await remember(2),denied);
  assert.deepEqual(sent,[]);
});

test('Chat trace requires a current visible native record and cannot silently change its domain',async t=>{
  const {remember,rows,policy,writer,sent,ob}=fixture(t);
  await remember(0);
  const row=structuredClone(rows[0]);
  policy({read:false});
  assert.deepEqual(await remember(1,changed,row),denied);
  policy({read:true});
  assert.deepEqual(await remember(1,{...changed,domain:'fact'},row),denied);
  for(const key of ['archived','hidden','pinned','anchor']){
    rows[0][key]=true;
    assert.deepEqual(await remember(1,changed,row),denied);
    rows[0][key]=false;
  }
  rows[0].hidden=true;
  assert.deepEqual(await remember(1),denied);
  rows[0].hidden=false;
  ob.before=()=>policy({read:false});
  assert.deepEqual(await remember(1,changed,row),denied);
  policy({read:true});
  ob.before=undefined;
  writer.repo.transaction(()=>writer.recordDecision('a',row,'local'));
  assert.deepEqual(await remember(2,changed,row),denied);
  assert.deepEqual(await remember(2),denied);
  assert.deepEqual(sent,['hold']);
});

test('Chat writes need a real read-back and never report an unconfirmed write as saved',async t=>{
  const {remember,ob,db,view,rows,sent}=fixture(t);
  ob.after=()=>{rows[0].content='Different text'};
  assert.deepEqual(await remember(0),denied);
  assert.deepEqual(await remember(0),denied);
  assert.deepEqual((await view()).items,[]);
  assert.deepEqual(sent,['hold']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM memory_write_records').get().n,0);
});

test('An in-flight chat write reserves its source and reconciles an interrupted receipt without another hold',async t=>{
  const {remember,ob,writer,sent,sql,view}=fixture(t);
  let duringDispatch;
  ob.after=()=>{duringDispatch=writer.pending('a').map(m=>m.id)};
  sql("CREATE TEMP TRIGGER interrupt_chat_receipt BEFORE INSERT ON memory_write_records BEGIN SELECT RAISE(ABORT,'test interruption'); END");
  assert.deepEqual(await remember(0),denied);
  sql('DROP TRIGGER interrupt_chat_receipt');
  assert.deepEqual(duringDispatch,['a1','a2','a3']);
  assert.deepEqual((await view()).items,[]);
  assert.deepEqual(await remember(0,changed),denied);
  assert.deepEqual(await remember(0),{status:'saved',id:'bucket'});
  assert.deepEqual(sent,['hold']);
  assert.equal((await view()).items.length,1);
});

test('A lost trace reply is reconciled only against the exact original and resulting versions',async t=>{
  const {remember,ob,rows,sent,view}=fixture(t);
  await remember(0);
  const previous=structuredClone(rows[0]);
  ob.after=()=>{throw Error('lost response')};
  assert.deepEqual(await remember(1,changed,previous),denied);
  assert.deepEqual((await view()).items,[]);
  assert.deepEqual(await remember(1,changed,{...previous,anchor:true}),denied);
  assert.deepEqual(await remember(1,changed,previous),{status:'unchanged',id:'bucket'});
  assert.deepEqual(sent,['hold','trace']);
  assert.deepEqual((await view()).items[0].sourceIds.sort(),['a0','a1']);
});

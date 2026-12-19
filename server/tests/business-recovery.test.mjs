import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm,writeFile,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import snapshot from '../../storage/snapshot.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {importCandidate} from '../dist/business/migration-audit.js';
import {backupLibrary,verifyLibraryBackup} from '../dist/business/library-backup.js';
import {recoverGeneration,replayFrozen} from '../dist/business/recovery.js';

const filename='snow-phone-business.sqlite3';
const image=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de','hex');
test('E3 frozen recovery survives latest snapshot damage, detects gaps and replays receipts, money, deletion and media once',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-recovery-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const replica=join(root,'replica'),media=join(root,'media'),history=join(root,'history.sqlite3'),generation=randomUUID();
  const options={generation,path:history};
  const repo=new ProfileRepository(join(root,filename),media,{...options,initialize:true});
  repo.library.files.mirrorTo(replica);
  const now=new Date(),month=now.getFullYear()*12+now.getMonth()-(now.getDate()<5?1:0);
  const state={user:{name:'User'},roles:[{id:'a'}],notes:[{id:'old',body:'旧'}],
    wallet:{nextSalaryMonth:month,ledger:[{id:'opening',cents:1000}]}};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify(state),books:async()=>[]},'synthetic');
  const base=join(root,'base'),latest=join(root,'latest'),target=join(root,'target');
  const salary=randomUUID(),transfer=randomUUID();
  const command={action:'ledger',revision:2,value:{id:'transfer:x',cents:-10,kind:'transfer'},
    messages:[{role:'a',id:'m',value:{author:'user',text:'转账',kind:'transfer',transferId:'x',transferCents:10}}]};
  let final;
  try{
    await importCandidate(repo,input,()=>{});
    await backupLibrary(repo,base);
    repo.apps.apply(salary,{action:'settle-salary',revision:1});
    repo.apps.apply(transfer,command);
    repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id:'old',value:{},remove:true,revision:1});
    const file=await repo.library.files.publishBytes(image,'image/png');
    repo.library.registerUpload(file);
    repo.library.setReference(randomUUID(),{kind:'profile',sub:'user',id:'user'},['avatar'],0,file);
    const next=await repo.library.files.publishBytes(Buffer.concat([image,Buffer.from([1])]),'image/png');
    repo.library.registerUpload(next);
    repo.library.setReference(randomUUID(),{kind:'profile',sub:'user',id:'user'},['avatar'],1,next);
    final=repo.watermark();
    await backupLibrary(repo,latest);
    await writeFile(join(media,"objects",file.sha256),"damaged");
  }finally{repo.close();}
  await writeFile(join(latest,filename),'corrupt');
  await assert.rejects(verifyLibraryBackup(latest));
  const broken=join(root,'broken.sqlite3');
  await copyFile(history,broken);
  const db=new DatabaseSync(broken);
  db.exec('DELETE FROM envelopes WHERE sequence=3');
  db.close();
  await assert.rejects(recoverGeneration(base,join(root,'gap'),broken,replica,final),/gap/);
  assert.equal(await recoverGeneration(base,target,history,replica,final),7);
  assert.equal(await replayFrozen(target,history,replica,final),0);
  await assert.rejects(replayFrozen(target,broken,replica,final),/gap/);
  const restored=new ProfileRepository(join(target,filename),join(target,'media'),options);
  try{
    assert.equal(restored.apps.apply(salary,{action:'settle-salary',revision:1}).replayed,true);
    assert.equal(restored.apps.apply(transfer,command).replayed,true);
    assert.equal(restored.apps.read().wallet.balance,600990);
    assert.equal(restored.apps.read().notes.length,0);
    assert.equal(restored.conversations.get('a','m').profile.text,'转账');
    const ref=restored.library.references({kind:'profile',sub:'user',id:'user'})[0];
    await restored.library.files.verify(restored.library.content(ref.id));
    assert.deepEqual(restored.watermark(),final);
  }finally{restored.close();}
});

test('E3 recovery preserves existing discussions, ordered edits, receipts and whole-book deletion',async t=>{
  const root=await mkdtemp(join(tmpdir(),'snow-phone-reading-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const history=join(root,'history.sqlite3'),media=join(root,'media'),base=join(root,'base');
  const repo=new ProfileRepository(join(root,filename),media,{generation:randomUUID(),path:history,initialize:true});
  const original={text:'旧讨论',anchor:1},extra={text:'新讨论',anchor:2};
  const input=await snapshot.capture({readRaw:()=>JSON.stringify({user:{name:'User'},roles:[]}),
    books:async()=>[{id:'book',text:'正文内容',title:'书',format:'txt'}]},'synthetic');
  const rows=directory=>{
    const db=new DatabaseSync(join(directory,filename),{readOnly:true});
    try{return ['reading_discussions','reading_states','books','operations','recovery_head'].map(table=>
      db.prepare('SELECT * FROM '+table+' ORDER BY 1,2').all());}finally{db.close();}
  };
  try{
    await importCandidate(repo,input,()=>{});
    const update=(anchor,discussion)=>{
      const row=repo.library.readBook('book');
      repo.library.updateReading(randomUUID(),'book',row.revision,row.version,{anchor},discussion);
    };
    update(1,[original]);
    await backupLibrary(repo,base);
    for(const [index,list] of [undefined,[original,extra],[extra],null].entries()){
      if(list===null)repo.library.deleteBook(randomUUID(),'book',repo.library.readBook('book').revision);
      else update(index+2,list);
      const target=join(root,'target'+index),expected=repo.watermark();
      const actual=rows(root);
      assert.equal(actual[0].length,[1,2,1,0][index]);
      assert.equal(await recoverGeneration(base,target,history,media,expected),index+1);
      assert.deepEqual(rows(target),actual);
      assert.equal(await replayFrozen(target,history,media,expected),0);
      assert.deepEqual(rows(target),actual);
    }
  }finally{repo.close();}
});

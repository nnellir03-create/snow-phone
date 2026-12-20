import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {memorySchema} from '../dist/memory/schema.js';
import {OBAdapter} from '../dist/memory/ob.js';
import {readRoleLetters,writeRoleLetter} from '../dist/memory/role-letters.js';

const letter={title:'星图',content:'明天去看 [[双子座]]。'};
const pass=()=>{};
function writerFor(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE profiles (kind TEXT,id TEXT,payload TEXT, PRIMARY KEY(kind,id));"+memorySchema);
  for(const role of ['A','B']){
    db.prepare("INSERT INTO profiles VALUES('char',?,?)").run(role,JSON.stringify({name:'Star '+role}));
    db.prepare('INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)').run(role,'space-'+role);
  }
  const repo={commits:0,transaction(fn){
    db.exec('BEGIN');
    try{const result=fn();db.exec('COMMIT');repo.commits++;return result}
    catch(error){db.exec('ROLLBACK');throw error}
  }};
  return {db,repo};
}

test('role letters accept only open records and never expose envelope metadata or hidden text',async()=>{
  const visible={...letter,date:'2026-12-12',author:'user'};
  const open={...visible,locked:false,lock_type:'none'};
  let checks=0;
  const ob={async native(args){
    assert.deepEqual(args,{action:'roleLetters',query:'双子座'});
    assert(checks>0);
    return {letters:[{...open,id:'not-returned',source:'not-returned'},
      {locked:true,lock_type:'timed',id:'envelope'},
      {...open,locked:true,content:'forbidden'},
      {...open,lock_type:'permanent',content:'forbidden'},
      {...visible,content:'not verified'}]};
  }};
  assert.deepEqual(await readRoleLetters(ob,'双子座',()=>checks++),[visible]);
  assert(checks>=2);
});

test('role letter writes bind the author to the stored profile and only dispatch once per role and turn',async t=>{
  const writer=writerFor(t);
  const requests=[];
  const ob={async native(args){
    assert(writer.repo.commits>0);
    assert.equal(writer.db.isTransaction,false);
    requests.push(args);
    return {ok:true,created:true,id:'0123456789ab'};
  }};
  const write=(role,text)=>writeRoleLetter(ob,{...writer},role,'turn',{...text,author:'user',writer:'override'},pass);
  const [first,second]=await Promise.all([write('A',letter),write('A',letter)]);
  assert.equal(first.status,'saved');
  assert.notEqual(second.status,'saved');
  assert(writer.repo.commits>=2);
  assert.equal((await write('A',letter)).status,'unchanged');
  assert.equal((await write('A',{title:'new',content:'new'})).status,'unavailable');
  assert.equal((await write('B',letter)).status,'saved');
  assert.deepEqual(requests,['A','B'].map(role=>({action:'roleLetter',...letter,writer:'Star '+role})));
  const ledger=writer.db.prepare('SELECT * FROM memory_intents').all();
  assert.equal(ledger.length,2);
  assert(!JSON.stringify(ledger).includes(letter.content));
});

test('role letter failed writes and incomplete receipts never cause a blind retry',async t=>{
  const writer=writerFor(t);
  for(const mode of ['ambiguous','old','incomplete']){
    let calls=0;
    const ob={async native(){
      calls++;
      if(mode==='ambiguous')throw Error('transport unavailable');
      return mode==='old'?{ok:true,id:'0123456789ab'}:{ok:true,created:true};
    }};
    for(let attempt=0;attempt<2;attempt++)
      assert.equal((await writeRoleLetter(ob,writer,'A',mode,letter,pass)).status,'unavailable');
    assert.equal(calls,1);
  }
});

test('role letter checks deny stale sessions before dispatch and after awaiting OB',async t=>{
  const writer=writerFor(t);
  for(const op of ['read','write']){
    let allowed=false,calls=0;
    const check=()=>{if(!allowed)throw Error('permission revoked')};
    const ob={async native(){
      calls++;
      allowed=false;
      return op==='read'?{letters:[]}:{ok:true,created:true,id:'0123456789ab'};
    }};
    const run=()=>op==='read'?readRoleLetters(ob,'',check):writeRoleLetter(ob,writer,'A','turn',letter,check);
    await assert.rejects(run,/permission revoked/);
    assert.equal(calls,0);
    allowed=true;
    await assert.rejects(run,/permission revoked/);
    assert.equal(calls,1);
  }
});

test('anchor and release recheck authorization after waking the OB process',async()=>{
  const ob=Object.create(OBAdapter.prototype);
  let calls=0,ready=false;
  ob.health=async()=>{ready=true};
  ob.rpc=async()=>{calls++;return {content:[]}};
  for(const value of [true,false]){
    ready=false;
    await assert.rejects(ob.anchor('sample',value,()=>{assert(ready);throw Error('revoked')}),/revoked/);
  }
  assert.equal(calls,0);
});

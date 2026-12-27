// Run with the isolated OB installation. Never takes a path to a live vault.
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {VaultIndex,currentFiles} from '../dist/memory/vault-index.js';
import {memoryFixture} from './memory-15-fixture.mjs';
import {randomUUID} from 'node:crypto';

async function editable(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'sp-edit-recall-')));
  const real={root,python:process.env.SNOW_PHONE_OB_PYTHON,server:process.env.SNOW_PHONE_OB_SERVER};
  const f=memoryFixture(t,{real});
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}));
  f.writer.manager.indexed=true;
  f.configure({organize:true,write:true,review:false,retrieve:true});
  const run=work=>f.writer.manager.run('A',randomUUID(),work);
  const row=await run(async ob=>{
    await ob.hold('The clocktower is painted blue','Clocktower','event',6,'synthetic');
    return (await ob.list())[0];
  });
  f.remember(row.content,{...row,domain:'event'});
  return {...f,run,row};
}

for(const [name,args,status] of [
  ['update_character_memory',{title:'Clocktower',content:'The clocktower is painted violet'},'updated'],
  ['anchor_character_memory',{anchored:true},'anchored'],
  ['forget_character_memory',{},'forgotten']
])test('Indexed automatic evidence survives its own verified '+status+' operation',async t=>{
  const f=await editable(t);
  const turn=await f.recall('clocktower',{tools:true});
  const ref=turn.text.match(/"ref":"([^"]+)"/)?.[1];
  assert.ok(ref);
  const result=await turn.tool.use({name,arguments:{...args,ref},callId:'edit'},AbortSignal.timeout(15000));
  assert.equal(result.status,status);
  turn.verify();
  assert.equal(f.db.prepare("SELECT count(*) n FROM memory_jobs WHERE state='dispatched'").get().n,0);
  const next=await f.run(async ob=>(await ob.indexed(()=>{})).rows);
  if(status==='updated')assert.equal(next[0].content,args.content);
  if(status==='anchored')assert.equal(next[0].anchor,true);
  if(status==='forgotten')assert.equal(next.length,0);
});

for(const change of ['hidden','archived','replaced','revoked'])test('A tool-only read rejects a record later '+change,async t=>{
  const f=await editable(t);
  const turn=await f.recall('unrelated',{tools:true});
  assert.equal(turn.injected.length,0);
  const hit=await turn.tool.use({name:'recall_character_memory',arguments:{query:'clocktower'},callId:'read'},AbortSignal.timeout(15000));
  assert.equal(hit.items.length,1);
  turn.verify();
  if(change==='revoked')f.configure({read:false});
  else if(change==='archived')await f.run(ob=>ob.archive(f.row.id));
  else await f.run(ob=>ob.update(f.row.id,change==='hidden'?{dont_surface:1}:{content:'A new clocktower'}));
  assert.throws(turn.verify,{code:'memory_stale'});
});

function vault(t){
  const base=realpathSync(mkdtempSync(join(tmpdir(),'synthetic-index-')));
  const dir=join(base,'dynamic','event');
  mkdirSync(dir,{recursive:true});
  const index=new VaultIndex(process.env.SNOW_PHONE_OB_PYTHON,base,base,
    {...process.env,OMBRE_BUCKETS_DIR:base,PYTHONIOENCODING:'utf-8'});
  t.after(()=>{index.close();rmSync(base,{recursive:true,force:true,maxRetries:3})});
  const write=(id,content,extra={})=>{
    const path=join(dir,id+'.md');
    writeFileSync(path,'---\n'+JSON.stringify({type:'dynamic',title:'Fair',domain:['event'],id,...extra})+'\n---\n'+content);
    return path;
  };
  return {index,write};
}
test('Incremental refresh detects same-size rewrites, hiding, revocation and removal without refreshing other rows',async t=>{
  const {index,write}=vault(t);
  const path=write('a','cobalt');write('b','bright');
  const a=(await index.refresh()).find(row=>row.id==='a');
  const b=index.search('bright')[0];
  assert.ok(currentFiles([a]));
  write('a','violet');
  assert.equal(currentFiles([a]),false);
  await index.refresh();
  assert.equal(index.search('bright')[0],b);
  assert.equal(index.search('cobalt').length,0);
  assert.equal(index.search('violet').length,1);
  write('a','violet',{dont_surface:true});
  await index.refresh();
  assert.deepEqual(index.search('violet'),[]);
  write('a','violet',{digested:true});
  await index.refresh();
  assert.deepEqual(index.search('violet'),[]);
  unlinkSync(path);
  assert.equal((await index.refresh()).length,1);
});
test('Single Chinese terms and specific questions work without a second retrieval channel',async t=>{
  const {index,write}=vault(t);
  write('a','养了一只猫');write('b','The lilac clocktower is blue.');write('c','The blue Alice clocktower.');
  await index.refresh();
  assert.deepEqual(index.search('猫').map(r=>r.id),['a']);
  assert.deepEqual(index.search('Please tell me about the lilac clocktower again.').map(r=>r.id),['b']);
  assert.deepEqual(index.search("Where is Tom's clocktower?"),[]);
  assert.deepEqual(index.search('hi'),[]);
});
test('A malformed record cannot keep a stale entry or break other evidence',async t=>{
  const {index,write}=vault(t);
  const path=write('a','fern');write('b','marigold');
  await index.refresh();
  writeFileSync(path,'invalid');
  await index.refresh();
  assert.equal(index.search('fern').length,0);
  assert.equal(index.search('marigold').length,1);
  write('a','orchid');
  await index.refresh();
  assert.equal(index.search('orchid').length,1);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {saveMaterial} from '../dist/memory/catalog.js';
import {fuse,standardWeights} from '../dist/memory/hybrid.js';

test('Broad catalog tags must not promote unrelated memories when semantic recall is enabled',()=>{
  const rows=Array.from({length:30},(_,i)=>({id:String(i),content:'record '+i,tags:['event','common']}));
  rows[0].tags.push('lilac');
  rows[4].tags.push('lilac');
  const result=fuse(rows,[rows[0]],[],'clocktower',standardWeights);
  assert.deepEqual(result.rows.map(r=>r.id),['0','4']);
});

function attach(f,content){
  saveMaterial(f.writer,'A',{id:'material-'+randomUUID(),kind:'document',title:'Synthetic',
    content,domain:'reference',importance:6,created:1,updated:1,version:1,authorized:true,archived:false});
}
function receipt(f,turn){
  const message=f.add('OK',{author:'char',turn:turn.message,hours:0});
  f.db.prepare('UPDATE messages SET attempt_id=? WHERE id=?').run(turn.attempt,message);
  return f.action({action:'turn',message});
}
test('A reference must not suppress a verified ordinary topic or masquerade as that source',async t=>{
  const f=memoryFixture(t);
  f.remember('The lilac clocktower is in the main square.');
  attach(f,'The clocktower opens at nine.');
  const turn=await f.recall('Please tell me about the clocktower again.');
  assert.match(turn.text,/lilac/);
  assert.match(turn.text,/opens at nine/);
  const {diagnostics:d}=await receipt(f,turn);
  assert.equal(d.regular,1);
  assert.equal(d.materials,1);
  assert.equal(d.lookup,'ok');
  assert.equal(d.lexical,1);
  assert.ok(d.elapsedMs>=0);
  assert.doesNotMatch(JSON.stringify(d),/lilac|clocktower|main square/);
});
test('A selected document cannot hide an ordinary search timeout in the receipt',async t=>{
  const f=memoryFixture(t);
  attach(f,'The clocktower opens at nine.');
  f.writer.manager.run=async(role,job,action)=>action({search:()=>new Promise(r=>setTimeout(()=>r([]),1950))});
  const turn=await f.recall('clocktower');
  assert.equal(turn.injected.length,1);
  const {diagnostics:d}=await receipt(f,turn);
  assert.equal(d.lookup,'timeout');
  assert.equal(d.regular,0);
  assert.equal(d.materials,1);
  assert.equal(d.semantic,'unavailable');
  assert.ok(!JSON.stringify(turn.injected).includes('diagnostics'));
});
test('Filtered, present, over-budget and count-limited entries are reported without disclosing text',async t=>{
  const f=memoryFixture(t);
  f.configure({count:1,budget:600});
  f.remember('Cedar hidden',{hidden:true});
  f.remember('Cedar in history');
  f.remember('Cedar '+'x'.repeat(2000));
  f.remember('Cedar in the museum');
  f.remember('Cedar at the park');
  const turn=await f.recall('Cedar',{recent:['Cedar in history']});
  const {diagnostics:d}=await receipt(f,turn);
  assert.equal(d.raw,5);
  for(const k of ['regular','filtered','present','budget','count'])assert.equal(d[k],1,k);
  assert.equal(JSON.stringify(d).includes('Cedar'),false);
  f.configure({read:false});
  assert.equal((await receipt(f,turn)).diagnostics,undefined);
});
test('A weak reference fragment cannot crowd out a concrete unrelated topic',async t=>{
  const f=memoryFixture(t);
  attach(f,'我们经常聊天。');
  f.remember('孔雀石陈列在北厅。');
  const turn=await f.recall('我们上次说的孔雀石');
  assert.match(turn.text,/北厅/);
  assert.equal(turn.injected.some(i=>i.material),false);
});
test('An identical reference and ordinary answer are one fact, conflicting locations remain ambiguous',async t=>{
  const f=memoryFixture(t);
  const answer='周六在山茶广场的集合地点是西门。',query='周六在山茶广场的集合地点还记得吗？';
  f.remember(answer);
  attach(f,answer);
  const turn=await f.recall(query);
  assert.equal(turn.injected.length,1);
  assert.equal(turn.injected[0].material,undefined);
  assert.ok(turn.text.includes(answer));
  attach(f,'周六在山茶广场的集合地点是东门。');
  assert.equal((await f.recall(query)).injected.length,0);
});
test('An indexed timeout cannot queue another wait for the same quoted topic',async t=>{
  const f=memoryFixture(t);
  f.writer.manager.indexed=true;
  let calls=0;
  f.writer.manager.run=async()=>{
    calls++;
    return new Promise(resolve=>setTimeout(()=>resolve({items:[]}),1950));
  };
  const turn=await f.recall('还记得“Cedar”吗？',{tools:true});
  assert.equal(turn.context.selection.memory,'timeout');
  const before=performance.now();
  assert.deepEqual(await turn.tool.preload(turn.context,AbortSignal.timeout(5000)),[]);
  assert.equal(calls,1);
  assert.ok(performance.now()-before<250);
});
test('A partial encoder outage never discards ordinary lexical evidence or blocks the full deadline',async t=>{
  const f=memoryFixture(t,{encoder:{dimensions:2,version:'stall',encode:async(_inputs,signal)=>
    new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}))}});
  f.remember('A clocktower at the port.');
  const start=performance.now();
  const result=await f.recall('clocktower');
  assert.ok(performance.now()-start<800,'An optional encoder held the reply');
  assert.match(result.text,/port/);
  assert.equal((await receipt(f,result)).diagnostics.semantic,'timeout');
});

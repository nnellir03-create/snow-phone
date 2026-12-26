import assert from 'node:assert/strict';
import test from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';
import {setLabel} from '../dist/memory/catalog.js';

test('Editable references require the exact native version in the current role',t=>{
  const f=memoryFixture(t);
  const row=f.remember('  原文\r\nCedar  ');
  const other=f.remember('Other role',{role:'B'});
  const changed={...row,content:row.content.trim()};
  const material={...row,material:{origin:'document'}};
  const candidates=[changed,other,row,material];
  assert.deepEqual([...f.writer.editableCandidates('A',candidates)],[row]);
  f.writer.recordDecision('A',row,'local');
  assert.equal(f.writer.editableCandidates('A',candidates).size,0);
});

for(const mode of ['automatic','tool'])test(mode+' recall checks candidate locks in one batch and refreshes next turn',async t=>{
  const f=memoryFixture(t);
  f.configure({organize:true,write:true,review:false,retrieve:true,count:10,budget:8000});
  const rows=Array.from({length:8},(_,i)=>f.remember('Cedar '+i));
  setLabel(f.writer,'A',rows[0].id,{locked:true});
  setLabel(f.writer,'B',rows[1].id,{locked:true});
  let queries=0;
  const prepare=f.db.prepare.bind(f.db);
  t.mock.method(f.db,'prepare',sql=>{
    const statement=prepare(sql);
    if(/memory_catalog/i.test(sql)&&/locked/i.test(sql))for(const method of ['get','all']){
      const execute=statement[method].bind(statement);
      t.mock.method(statement,method,(...args)=>{queries++;return execute(...args)});
    }
    return statement;
  });
  async function check(locked){
    queries=0;
    const turn=await f.recall(mode==='tool'?'unrelated':'Cedar',{tools:true});
    if(mode==='tool'){
      const {items}=await turn.tool.use({name:'recall_character_memory',arguments:{query:'Cedar'},callId:'read'},AbortSignal.timeout(3000));
      assert.deepEqual(items.map(i=>i.content),rows.map(r=>r.content));
      assert.deepEqual(items.map(i=>!!i.ref),rows.map((_,i)=>i!==locked));
    }else{
      for(const row of rows)assert.ok(turn.text.includes(row.content));
      assert.equal(turn.text.match(/"ref":/g)?.length,7);
    }
    assert.equal(queries,1);
  }
  await check(0);
  setLabel(f.writer,'A',rows[0].id,{locked:false});
  setLabel(f.writer,'A',rows[1].id,{locked:true});
  await check(1);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {memoryFixture} from './memory-15-fixture.mjs';
import {materialRows,materials} from '../dist/memory/catalog.js';

test('One thousand ready vectors use bounded SQL reads and recheck mutations, corruption and role binding',async t=>{
  const vector=new Float32Array(384);
  vector[0]=1;
  const f=memoryFixture(t,{account:true,encoder:{version:'fixture',dimensions:384,async encode(batch){return batch.map(()=>vector.slice())}}});
  const insert=f.db.prepare("INSERT INTO memory_entities(id,role_id,space,kind,value) VALUES(?,'A','private:A','written',?)");
  f.repo.transaction(()=>{
    for(let i=0;i<1000;i++)insert.run('item-'+i,JSON.stringify({title:'Note '+i,content:'Example '+i,created:100,
      updated:100,version:1,domain:'fact',importance:5,authorized:true,archived:false}));
  });
  const rows=materialRows(materials(f.writer,'A')),index=f.writer.analysisIndex('A');
  await index.update('A',rows,AbortSignal.timeout(30000),()=>{},rows.length);
  const prepared=t.mock.method(f.db,'prepare');
  const start=performance.now();
  assert.equal(index.status('A',rows).ready,1000);
  t.diagnostic('ready lookup ms '+(performance.now()-start).toFixed(2)+' SQL statements '+prepared.mock.callCount());
  assert.ok(prepared.mock.callCount()<=5,'one binding and a bounded batched lookup');
  assert.equal(index.status('B',rows).ready,0);
  f.db.exec(`UPDATE memory_entities SET value=json_set(value,'$.archived',1) WHERE id='item-0';
    UPDATE memory_entities SET value=json_set(value,'$.version',2) WHERE id='item-1';
    UPDATE memory_entities SET value=json_set(value,'$.authorized',0) WHERE id='item-2';
    UPDATE memory_entities SET value=json_set(value,'$.hidden',1) WHERE id='item-3';
    UPDATE memory_vectors SET vector='AAAA' WHERE entity='item-4';
    UPDATE memory_vectors SET fingerprint='old' WHERE entity='item-5';
    DELETE FROM memory_vectors WHERE entity='item-6';`);
  assert.equal(index.status('A',rows).ready,993);
  assert.equal(index.readySearch('A',rows,vector,()=>{},true).length,993);
});

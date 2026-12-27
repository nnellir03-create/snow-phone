import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryFixture} from './memory-15-fixture.mjs';
import {checkMaterials,materialRows,materials,saveMaterial} from '../dist/memory/catalog.js';

function seed(t){
  const f=memoryFixture(t);
  const content=Array.from({length:2000},(_,i)=>'🙂 clock '+i).join('\r\n');
  const doc={id:'material-index',kind:'document',title:'Clock',content,domain:'document',importance:6,
    created:1,updated:1,version:1,authorized:true,archived:false};
  saveMaterial(f.writer,'A',doc);
  const batch=materialRows(materials(f.writer,'A')).slice(-4);
  assert.equal(batch.length,4);
  return {...f,doc,batch};
}

test('A four-passage check reads only its requested documents and does not split the original again',t=>{
  const {writer,doc,batch}=seed(t);
  const unrelated='Unrelated synthetic document';
  saveMaterial(writer,'A',{...doc,id:'material-other',content:unrelated});
  let cuts=0,extra=0;
  const matchAll=String.prototype.matchAll;
  t.mock.method(String.prototype,'matchAll',function(...args){
    if(String(this)===doc.content)cuts++;
    return matchAll.apply(this,args);
  });
  const parse=JSON.parse;
  t.mock.method(JSON,'parse',function(text,...rest){
    if(String(text).includes(unrelated))extra++;
    return parse(text,...rest);
  });
  for(let i=0;i<3;i++)assert.deepEqual(checkMaterials(writer,'A',batch),new Set(batch.map(row=>row.id)));
  assert.deepEqual({cuts,extra},{cuts:0,extra:0});
});

test('Known passage offsets never grant stale content, versions, privileges or metadata',t=>{
  const {writer,doc,batch,configure,db}=seed(t);
  const check=()=>checkMaterials(writer,'A',batch).size;
  assert.equal(check(),4);
  assert.equal(checkMaterials(writer,'B',batch).size,0);
  assert.equal(checkMaterials(writer,'A',structuredClone(batch)).size,4);
  const last=batch.at(-1);
  last.material.start++;
  assert.equal(check(),3);
  last.material.start--;
  configure({retrieve:false});
  assert.equal(check(),0);
  configure({retrieve:true});
  for(const patch of [{hidden:true},{archived:true},{authorized:false},{version:2},{title:'Other'},
    {content:doc.content.replace('clock 0','clock 1')},{content:doc.content.replace('clock 1999','clock 9999')}]){
    saveMaterial(writer,'A',{...doc,...patch});
    assert.equal(check(),0);
  }
  saveMaterial(writer,'A',doc);
  assert.equal(check(),4);
  db.prepare('DELETE FROM memory_materials WHERE role_id=? AND id=?').run('A',doc.id);
  assert.equal(check(),0);
});

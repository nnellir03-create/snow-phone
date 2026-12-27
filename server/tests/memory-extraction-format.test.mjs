import test from 'node:test';
import assert from 'node:assert/strict';
import {MemoryExtractor} from '../dist/memory/jobs.js';
import {memoryFixture} from './memory-15-fixture.mjs';

const messages=[{id:'m1',revision:1,author:'user',text:'I keep my sketchbook in a blue drawer.'}];
const fact={title:'Sketchbook',content:messages[0].text,domain:'fact',importance:6,sources:['m1']};
const phase={sections:[{column:'Notes',text:messages[0].text,sources:['m1']}],events:[]};
const scope={role:'A',job:'synthetic',check:()=>true};
const fence=(text,lang='json')=>'\x60\x60\x60'+lang+'\r\n'+text+'\r\n\x60\x60\x60';

function provider(content,finish='stop'){
  const requests=[];
  const extractor=new MemoryExtractor({snapshot:(_revision,scene)=>({
    model:scene,protocol:'openai-compatible',base:'https://synthetic.example.test/v1/',key:'synthetic',
    parameters:{tokens:4096}
  })},async(_url,init)=>{
    requests.push(JSON.parse(init.body));
    return Response.json({choices:[{message:{role:'assistant',content},finish_reason:finish}]});
  });
  return {extractor,requests};
}

test('Extraction unwraps only complete JSON containers without extra requests or payload changes',async()=>{
  const array=JSON.stringify([fact]);
  for(const output of [array,fence(array),fence(array,''),JSON.stringify({items:[fact]}),
    fence(JSON.stringify({memories:[fact]}),'JSON')]){
    const {extractor,requests}=provider(output);
    assert.deepEqual(await extractor.extract(messages,scope),[fact]);
    assert.equal(requests.length,1);
    assert.equal(requests[0].max_tokens,2000);
    assert.deepEqual(JSON.parse(requests[0].messages[1].content),{messages});
  }
});

test('A complete fenced summary uses the same strict phase schema and a single summary request',async()=>{
  const {extractor,requests}=provider(fence(JSON.stringify(phase)));
  assert.deepEqual(await extractor.summarize({columns:['Notes'],messages},scope),phase);
  assert.equal(requests.length,1);
  assert.equal(requests[0].model,'memory-summary');
  assert.equal(requests[0].max_tokens,2000);
  for(const value of [{items:phase},{...phase,other:true},{...phase,events:[{topic:'drawing'}]}]){
    await assert.rejects(provider(fence(JSON.stringify(value))).extractor.summarize({columns:['Notes'],messages},scope));
  }
});

test('Incomplete, mixed, over-limit and ambiguous memory output cannot yield a partial write',async()=>{
  const array=JSON.stringify([fact]);
  for(const output of [array.slice(0,-1),fence(array).slice(0,-3),'Explanation '+fence(array),fence(array)+' extra',
    fence(array)+fence('[]'),fence(array,'javascript'),JSON.stringify({items:[fact],other:true}),
    JSON.stringify({items:[fact],memories:[]}),JSON.stringify({items:[fact,{...fact,sources:[]}]}),
    JSON.stringify({items:Array(7).fill(fact)}),JSON.stringify({items:[{...fact,other:true}]})]){
    const {extractor,requests}=provider(output);
    await assert.rejects(extractor.extract(messages,scope));
    assert.equal(requests.length,1);
  }
  await assert.rejects(provider(fence(array),'length').extractor.extract(messages,scope));
});

test('A wrapped candidate still requires a source from this exact batch before any write',async t=>{
  const {extractor,requests}=provider(fence(JSON.stringify({items:[{...fact,sources:['other-role']}]})));
  const f=memoryFixture(t,{extractor});
  f.configure({organize:true,review:false,write:true});
  f.add(messages[0].text,{id:'m1'});
  f.add(messages[0].text,{id:'other-role',role:'B'});
  await assert.rejects(f.writer.execute('A',f.writer.enqueue('A')),/Invalid evidence/);
  assert.equal(requests.length,1);
  assert.equal(f.records.A.length,0);
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM memory_write_records').get().n,0);
});

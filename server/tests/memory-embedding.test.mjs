import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {memoryFixture} from './memory-15-fixture.mjs';
import {CloudEmbeddings} from '../dist/memory/cloud.js';
import {ConfigRepository} from '../dist/b2/repository.js';

test('independent device connection is address bound and never becomes the text default',async t=>{
  const repo=new ConfigRepository(':memory:',true);
  t.after(()=>repo.close());
  const base='https://vectors.example/v1/',key='synthetic-device-only';
  const id=repo.saveEmbedding(base,key,0,true,'east');
  const cloud=new CloudEmbeddings(repo,async(url,req)=>{
    assert.equal(url.href,base+'embeddings');
    assert.equal(req.headers.authorization,'Bearer '+key);
    assert.ok(req.beforeSend());
    return Response.json({data:[{index:0,embedding:[3,4]}]});
  });
  assert.equal(repo.read().configs.length,0);
  const own=cloud.available(true,'east');
  assert.equal(own.base,base);
  assert.ok(!JSON.stringify(own).includes(key));
  const enc=cloud.encoder({...own,model:'test',dimensions:2,independent:true,space:'east'},()=>true);
  const run=()=>enc.encode(['hello'],AbortSignal.timeout(5000));
  await assert.rejects(run);
  await repo.device.run([{id,base,key,protocol:'openai-compatible'}],async()=>{
    assert.equal((await run())[0].length,2);
    assert.throws(()=>repo.saveEmbedding('https://other.example/',undefined,1,true,'east'),/new_key_required/);
    repo.saveEmbedding('https://west.example/v1/',key,1,true,'west');
    assert.equal(cloud.available(true,'east').base,base);
    assert.notEqual(cloud.available(true,'west').provider,own.provider);
    assert.equal((await run())[0].length,2);
    repo.revoke(base,2);
    await assert.rejects(run);
  });
});

test('stored vectors are classified by surviving fingerprint, scope and actual float count',async t=>{
  const f=memoryFixture(t,{account:true,cloud:new CloudEmbeddings({
    snapshot:()=>({id:'mock',revision:1,protocol:'openai-compatible',key:'synthetic',base:'https://mock.example/v1/'}),
    isApproved:()=>true
  },async(_url,req)=>Response.json({data:JSON.parse(req.body).input.map((_,index)=>({index,embedding:[1,0]}))}))});
  f.configure({read:true,retrieve:true,write:true});
  const view=()=>f.action({action:'view'});
  const {space,provider}= (await view()).spaces;
  await f.action({action:'writeNote',request:randomUUID(),space,title:'Test',content:'Cedar train',category:4,tags:[],folder:''});
  await f.action({action:'attachDocument',request:randomUUID(),space,title:'Rail',content:'Green station',authorized:true,folder:'',tags:[]});
  const set=async model=>f.action({action:'spacePolicy',space,revision:(await view()).spaces.schedule.revision,
    embedding:model?{model,dimensions:2,provider:provider.provider}:null});
  await set('one');
  await f.action({action:'indexBatch',restart:true});
  assert.deepEqual((await view()).index.distribution,{memories:{2:1},documents:{2:1}});
  await set('two');
  f.db.prepare('UPDATE memory_vectors SET vector=? WHERE ordinal>=0').run(Buffer.from(new Float32Array([1,0,0]).buffer).toString('base64'));
  const expected={memories:{2:1},documents:{3:1}};
  assert.deepEqual((await view()).index.historical,expected);
  const other=(await f.action({action:'spaceCreate',name:'Other'})).spaces.choices[0].id;
  await f.action({action:'spaceBind',target:other});
  assert.deepEqual((await view()).index.historical,{memories:{},documents:{}});
  await f.action({action:'spaceBind',target:'private'});
  await set(null);
  assert.deepEqual((await view()).index.historical,expected);
  f.db.prepare("UPDATE memory_vectors SET vector='AA==' WHERE ordinal>=0").run();
  assert.deepEqual((await view()).index.historical,{memories:{2:1},documents:{}});
  f.configure({retrieve:false});
  assert.deepEqual((await view()).index.historical,{memories:{},documents:{}});
});

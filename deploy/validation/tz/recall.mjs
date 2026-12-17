import {openAuthority} from '/app/server/dist/business/authority.js';
import {MemoryWriter} from '/app/server/dist/memory/jobs.js';
import assert from 'node:assert/strict';
const {repo}=await openAuthority('/state/business');
const env=process.env;
const writer=new MemoryWriter(repo,{root:env.SNOW_PHONE_MEMORY_ROOT,python:env.SNOW_PHONE_OB_PYTHON,server:env.SNOW_PHONE_OB_SERVER},{extract(){throw Error('no model')}});
try{
 writer.initialize();
 for(const role of ['a','b'])await writer.manager.run(role,'verify',async ob=>{
  const rows=await ob.list(), hits=await ob.search('skylight');
  assert.equal(rows.length,role==='a'?1:0);
  assert.equal(hits.length,rows.length);
  if(rows.length){assert.equal(rows[0].content,'synthetic skylight');assert.equal(writer.clearance(role,rows[0]),'native')}
  console.log('OB',role,rows.length,hits.length);
 });
 assert.equal(writer.pending('a').length,0);
}finally{await writer.shutdown();repo.close()}

import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ProfileRepository} from '../server/dist/business/profile-repository.js';
import {MemoryWriter} from '../server/dist/memory/jobs.js';
import {MemoryService} from '../server/dist/memory/service.js';
import {deliveryFromDescriptor} from '../server/dist/core/account-runtime.js';

assert.equal(process.versions.node,'24.13.0');
assert.equal(typeof deliveryFromDescriptor,'function');
for(const key of ['SNOW_PHONE_OB_SERVER','SNOW_PHONE_OB_PYTHON','NELLIE_OB_SERVER','NELLIE_OB_PYTHON'])
  assert.equal(process.env[key],undefined);
const repo=new ProfileRepository(':memory:');
const writer=new MemoryWriter(repo,undefined,{extract:assert.fail},undefined,true);
try{
  assert.throws(()=>writer.manager,/Legacy memory unavailable/);
  writer.db.exec(`INSERT INTO profiles VALUES('char','probe',0,1,'{}');
    INSERT INTO app_records(id,ordinal,revision,payload,domain)
    VALUES('settings',0,1,'{"behavior0":true,"behavior1":true}','remaining-app')`);
  writer.initialize('probe');
  const service=new MemoryService(writer);
  const ref=service.bind('owner',randomUUID(),'probe',Date.now()+60000,1);
  const action=op=>service.handle('owner',ref,op);
  await action({action:'settings',value:{...writer.permissions('probe').value,read:true,retrieve:true,write:true,structure:true}});
  await action({action:'writeNote',request:randomUUID(),title:'Cedar',content:'Cedar station',category:1,folder:'Travel',tags:[]});
  assert.equal((await action({action:'search',query:'Cedar'})).items[0].text,'Cedar station');
  assert.equal(writer.db.prepare('SELECT space FROM memory_entities').get().space,'private:probe');
}finally{await writer.shutdown();repo.close()}

// Optional browser integration runs only. This entry never exercises or replaces the live OB gate.
import {mock,after} from 'node:test';
import {CharacterMemoryManager} from '../dist/memory/ob.js';
import {memoryFixture} from './memory-15-fixture.mjs';

const vaults=new WeakMap();
mock.method(CharacterMemoryManager.prototype,'run',async function(role,id,work){
  if(!vaults.has(this))vaults.set(this,memoryFixture({after}));
  const fixture=vaults.get(this);
  const rows=fixture.records[role]??=[];
  return fixture.writer.manager.run(role,id,ob=>work({...ob,stop:async()=>{},
    async update(key,fields,check){
      await ob.update(key,fields,check);
      if('pinned' in fields)rows.find(r=>r.id===key).pinned=Boolean(fields.pinned);
    },
    async anchor(key,value){rows.find(r=>r.id===key).anchor=value}
  }));
});
console.log('Synthetic browser run with in-memory OB. Live OB is unverified.');
await import('./memory-live.mjs');

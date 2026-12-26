// Optional browser integration runs only. This entry never exercises or replaces the live OB gate.
import {mock,after} from 'node:test';
import {randomBytes} from 'node:crypto';
import {basename} from 'node:path';
import {CharacterMemoryManager} from '../dist/memory/ob.js';
import {memoryFixture} from './memory-15-fixture.mjs';

// The owner can read and change their own sealed letters. The character
// receives only the open projection from native.py, never the owner's inbox.
function mail(letters,op){
  if(op.action==='letters')return {letters:structuredClone(letters)};
  if(op.action==='roleLetters'){
    const query=op.query.trim().toLowerCase();
    return {letters:letters.filter(row=>row.lock_type==='none'&&
      [row.title,row.author,row.content].some(text=>text.toLowerCase().includes(query))).slice(0,10)
      .map(({title,author,content,date})=>({title,author,content,date,locked:false,lock_type:'none'}))};
  }
  const lock={lock_type:op.lockType??'none',unlock_date:op.unlockDate??null};
  if(op.lockType==='timed'&&!(Date.parse(op.unlockDate)>Date.now()))throw Error('OB operation rejected');
  if(op.action==='letterLock'){
    const letter=letters.find(row=>row.id===op.id);
    if(!letter?.lock_owner)throw Error('OB operation rejected');
    Object.assign(letter,lock);
    return {ok:true,id:letter.id};
  }
  const owner=op.action==='letter';
  if(!owner&&op.action!=='roleLetter')throw Error('OB operation rejected');
  const id=randomBytes(6).toString('hex'),created=new Date().toISOString();
  letters.unshift({id,created,date:created.slice(0,10),title:op.title,content:owner?op.text:op.content,
    author:owner?'user':op.writer,user_name:owner?op.writer:'',writer_name:op.writer,locked:false,lock_owner:owner,...lock});
  return {ok:true,id,...(!owner&&{created:true})};
}

// Small, deterministic wiki-link and literal-match fixtures for the UI.
// Only rows explicitly included in the native request may contribute.
function preview(rows,op){
  const selected=rows.filter(row=>op.ids.includes(row.id)&&!row.hidden&&!row.archived);
  if(op.action==='network'){
    const concepts=new Map();
    for(const row of selected)for(const [,label] of row.content.matchAll(/\[\[([^\]]+)\]\]/gu)){
      const id=label.toLowerCase();
      const node=concepts.get(id)??{id,label,kind:'wiki',freq:0,buckets:[],anchor:false};
      node.freq++;
      if(!node.buckets.includes(row.id))node.buckets.push(row.id);
      node.anchor||=row.anchor;
      concepts.set(id,node);
    }
    const nodes=[...concepts.values()],edges=[];
    for(const [i,a] of nodes.entries())for(const b of nodes.slice(i+1)){
      const weight=a.buckets.filter(id=>b.buckets.includes(id)).length;
      if(weight)edges.push({source:a.id,target:b.id,weight,kind:'cooccur'});
    }
    return {mode:'concept',nodes,edges};
  }
  const results=selected.map(row=>{
    const topic=row.content.includes(op.query)?100:0;
    return {id:row.id,normalized:topic,passed_threshold:topic>=20,scores:{topic,emotion:0,time:0,importance:row.importance}};
  });
  return {results,threshold:20,total_candidates:selected.length,passed_count:results.filter(r=>r.passed_threshold).length};
}

const vaults=new WeakMap();
mock.method(CharacterMemoryManager.prototype,'run',async function(role,id,work){
  if(basename(this.config.server??'')==='missing.py')throw Error('OB unavailable');
  if(!vaults.has(this))vaults.set(this,{...memoryFixture({after}),mailboxes:new Map()});
  const fixture=vaults.get(this);
  const rows=fixture.records[role]??=[];
  if(!fixture.mailboxes.has(role))fixture.mailboxes.set(role,[]);
  return fixture.writer.manager.run(role,id,ob=>work({...ob,stop:async()=>{},
    async native(op){
      return op.action==='network'||op.action==='breath'?preview(rows,op):mail(fixture.mailboxes.get(role),op);
    },
    async hold(...args){
      const key=await ob.hold(...args);
      Object.assign(rows.find(r=>r.id===key),{anchor:false,pinned:false,hidden:false,archived:false});
      return key;
    },
    async update(key,fields,check){
      await ob.update(key,fields,check);
      if('pinned' in fields)rows.find(r=>r.id===key).pinned=Boolean(fields.pinned);
    },
    async anchor(key,value,check){check?.();rows.find(r=>r.id===key).anchor=value}
  }));
});
console.log('Synthetic browser run with in-memory OB. Live OB is unverified.');
await import('./memory-live.mjs');

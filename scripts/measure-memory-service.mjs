// Run node scripts/measure-memory-service.mjs 5 [current|1be6822|94c2b42|snowphone/00-base] after the server build.
// The fixture uses in-memory SQLite and a mock OB list. No browser, process startup or network time.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRevision} from './measure-memory-account.mjs';

const rounds=Number(process.argv[2]??1),ref=process.argv[3]??'current';
assert.ok(Number.isSafeInteger(rounds)&&rounds>0);
await loadRevision(ref);
const {memoryFixture}=await import('../server/tests/memory-15-fixture.mjs');

function trace({db,writer,action}){
  let scans=0,sql=0;
  const run=writer.manager.run;
  writer.manager.run=(role,job,callback)=>run(role,job,ob=>{
    const list=ob.list;
    ob.list=(...args)=>{scans++;return list(...args)};
    return callback(ob);
  });
  const prepare=db.prepare.bind(db);
  db.prepare=query=>{
    const statement=prepare(query);
    for(const name of ['get','all','run']){
      const execute=statement[name].bind(statement);
      statement[name]=(...args)=>{sql++;return execute(...args)};
    }
    return statement;
  };
  return async operation=>{
    scans=sql=0;
    const start=performance.now();
    const value=await action(operation);
    const ms=Math.round((performance.now()-start)*100)/100;
    const json=JSON.stringify(value);
    return {value,json,stats:{ms,scans,sql,bytes:Buffer.byteLength(json)}};
  };
}

// Hold the synthetic job clock constant so complete JSON responses are comparable across revisions.
Date.now=()=>1800000000000;
for(const size of [8,1000]){
  let finish;
  const fixture=memoryFixture({after:cb=>finish=cb});
  const {add,remember,db}=fixture;
  try{
    for(let i=0;i<size;i++){
      const id='b'+i;
      const message=add('original '+i,{id:'msg'+i});
      remember('memory '+i,{id,sources:[message],domain:'fact',hidden:i%19===4,archived:i%23===5});
      if(i%4===1)db.prepare("INSERT INTO memory_catalog VALUES('A',?,'blue','[]',0)").run(id);
      if(i%17===2)db.prepare("UPDATE messages SET revision=2 WHERE id=?").run(message);
    }
    const measure=trace(fixture);
    for(let i=0;i<rounds;i++){
      const full=await measure({action:'view'});
      const digest=createHash('sha256').update(full.json).digest('hex');
      const active=full.value.items.filter(r=>!r.archived&&!r.pendingImport);
      const count=active.length,anchors=active.filter(r=>r.anchor).length;
      const home=ref==='snowphone/00-base'?full:await measure({action:'view',summary:true});
      if(home!==full)assert.deepEqual(home.value,{online:true,summary:{count,anchors}});
      const library=['current','1be6822'].includes(ref)?await measure({action:'view',section:'library'}):full;
      assert.deepEqual(library.value.items,full.value.items);
      console.log(JSON.stringify({ref,size,digest,count,anchors,full:full.stats,home:home.stats,library:library.stats}));
    }
  }finally{await finish()}
}

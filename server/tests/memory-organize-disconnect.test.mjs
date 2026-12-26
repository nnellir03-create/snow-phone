import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {memoryFixture} from './memory-15-fixture.mjs';

for(const scene of ['extract','summarize']){
  test(`Account disconnect during memory lookup stops ${scene} until the next request`,async t=>{
    const calls=[];
    const f=memoryFixture(t,{extractor:{
      async extract(){calls.push('extract');return []},
      async summarize(){calls.push('summarize');return {sections:[],events:[]}}
    }});
    const summary=scene==='summarize';
    f.configure({organize:true,retrieve:true,write:true,review:false,interval:1,
      stage:{enabled:summary,care:true,columns:['Mood']}});
    f.remember('The interview is next week.');
    for(let i=0;i<(summary?16:1);i++)f.add('Interview update '+i,{hours:0});

    let organize;
    f.service.register({
      addHook(){},
      post(path,handler){if(path==='/api/v1/b2/account-organize')organize=handler}
    },{authorize(){}},{ready:()=>true,allowed:role=>role==='A'});
    const raw=new EventEmitter();
    const run=f.writer.manager.run;
    f.writer.manager.run=(role,job,work)=>run(role,job,ob=>work({...ob,async list(){
      raw.emit('close');
      return ob.list();
    }}));
    await organize({},{raw});
    assert.deepEqual(calls,[]);
    if(!summary){
      const job=f.db.prepare("SELECT attempts,retry_at FROM memory_jobs WHERE state='pending'").get();
      assert.equal(job.attempts,0);
      assert.equal(job.retry_at,0);
    }

    f.writer.manager.run=run;
    await organize({},{raw:new EventEmitter()});
    assert.deepEqual(calls,[scene]);
  });
}

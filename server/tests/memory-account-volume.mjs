import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {accountRecall,prepareAccountRecall} from '../dist/memory/account-recall.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {hash} from '../dist/memory/ob.js';

test('Automatic recall after restart in a synthetic 897-record OB account',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'mv-')));
  let writer;
  t.after(async()=>{
    try{await writer?.shutdown()}finally{
      writer?.repo.close();
      rmSync(root,{recursive:true,force:true,maxRetries:4});
    }
  });
  const account=randomUUID(),generation=randomUUID(),space=randomUUID(),role='Alpha';
  const python=process.env.SNOW_PHONE_OB_PYTHON,server=process.env.SNOW_PHONE_OB_SERVER;
  assert.ok(python&&server,'Requires a local OB 3.6.14 test installation');
  const cfg={root:join(root,'memory'),python,server,...accountRecall(root,account,generation)};
  const open=()=>new MemoryWriter(new ProfileRepository(join(root,'fixture.sqlite3')),cfg,
    {extract(){assert.fail('No model extraction')}});
  const creator=open();
  let target;
  try{
    const db=creator.db;
    db.exec("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{\"behavior0\":true,\"behavior1\":false}','remaining-app')");
    db.prepare("INSERT INTO profiles VALUES('char',?,0,1,'{}')").run(role);
    db.prepare('INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)').run(role,space);
    db.prepare('INSERT INTO memory_settings VALUES(?,?)').run(role,JSON.stringify({read:true,organize:false,interval:20,
      idle:10,count:6,retrieve:true,write:false,budget:1200,review:true,retry:false}));
    db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES('m0',?,0,1,'user','t0','{\"text\":\"clocktower\",\"createdAt\":1}')").run(role);
    await creator.manager.run(role,randomUUID(),async()=>{});
    const dir=join(cfg.root,hash(space+'\0'+role),'vault','dynamic','event');
    mkdirSync(dir,{recursive:true});
    const expected=new Map();
    const created=new Date().toISOString().slice(0,19);
    for(let i=1;i<=897;i++){
      const id=i.toString(16).padStart(12,'0');
      const title=i===897?'Lilac clocktower':i===896?'Private clocktower':'Museum pebble '+i;
      const content=i===897?'The clocktower hosts a lilac festival every spring.':i===896?'The clocktower contains a private toy.':'Pebble '+i+' belongs to the rock collection in the museum.';
      const meta={id,title,name:created+' '+title,type:'dynamic',domain:['event'],tags:['event','synthetic'],
        importance:6,activation_count:0,imported:true,source_tool:'import_memory',created,last_active:created,valence:0.5,arousal:0.3};
      writeFileSync(join(dir,id+'.md'),'---\n'+JSON.stringify(meta)+'\n---\n'+content+'\n',{flag:'wx'});
      if(i!==896)expected.set(id,creator.digest(role,{...meta,content}));
      if(i===897)target=content;
    }
    const grant=await prepareAccountRecall(creator,account,generation,role,expected);
    assert.equal(grant.records.length,896);
    mkdirSync(join(root,'approved-recall'),{mode:0o700});
    writeFileSync(join(root,'approved-recall',account+'.json'),JSON.stringify(grant),{flag:'wx',mode:0o600});
  }finally{
    await creator.shutdown();creator.repo.close();
  }
  writer=open();
  const service=new MemoryService(writer);
  const ref=service.bind('owner',randomUUID(),role,Date.now()+120000,1);
  const timings=[];
  const recall=async()=>{
    const context={messages:[{role:'user',content:'clocktower'}],tokens:{memory:0}};
    const start=performance.now();
    const validate=await service.recall('owner',{...ref,message:'m0'},'t0',randomUUID(),'clocktower',context,AbortSignal.timeout(5000));
    validate();
    timings.push(Math.round(performance.now()-start));
    return context.messages.slice(0,-1).map(x=>JSON.parse(x.content.split('\n').at(-1)).memory);
  };
  const start=performance.now();
  const view=await service.handle('owner',ref,{action:'view'});
  t.diagnostic('First view after restart (ms) '+Math.round(performance.now()-start));
  assert.equal(view.items.length,896);
  assert.equal(view.effective.auto,false);
  const first=await recall(),second=await recall();
  t.diagnostic('Automatic recall (ms) '+timings.join(', '));
  assert.deepEqual(first,[target]);
  assert.deepEqual(second,[target]);
});

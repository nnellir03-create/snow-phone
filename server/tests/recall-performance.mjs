// Run inside the isolated OB test image. Times include the last permission check
// before dispatch. No provider, account export or user-supplied path is used.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,realpathSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {accountRecall} from '../dist/memory/account-recall.js';
import {saveMaterial} from '../dist/memory/catalog.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {hash,OBAdapter} from '../dist/memory/ob.js';
import {offlineEncoder} from './fixture-encoder.ts';
import {MemoryService} from '../dist/memory/service.js';

const {values}=parseArgs({options:{
  sizes:{type:'string',default:'933,1000,3000,5000'},rounds:{type:'string',default:'20'},
  'warmup-ms':{type:'string',default:'0'},'semantic-check':{type:'boolean',default:false}
}});
const sizes=values.sizes.split(',').map(Number),rounds=Number(values.rounds),warmup=Number(values['warmup-ms']);
assert.ok(sizes.every(n=>Number.isInteger(n)&&n>=100&&n<=10000));
assert.ok(Number.isInteger(rounds)&&rounds>=1&&rounds<=200);
assert.ok(Number.isInteger(warmup)&&warmup>=0&&warmup<=60000);
const python=process.env.SNOW_PHONE_OB_PYTHON,server=process.env.SNOW_PHONE_OB_SERVER;
assert.ok(python&&server,'Requires the isolated OB 3.6.14 test installation');
const role='North',other='South',targetText='The clocktower holds a lilac festival in spring.';
const nativeText='The terrarium contains a glass model of the observatory.';
const documentText='The clocktower closes at six.',otherText='The clocktower is beside a river.';
const deniedText='A clocktower contains an unapproved marker.';
const semanticCheck=values['semantic-check'],story='我们第一次见面是在海边的灯塔',paraphrase='咱俩初次相遇的地点在哪儿？';
const bucket=i=>i.toString(16).padStart(12,'0');
const percentile=(sorted,p)=>Math.round(sorted[Math.ceil(p*sorted.length)-1]*10)/10;
const log=fields=>console.log(JSON.stringify(fields));

async function measure(size,root){
  const account=randomUUID(),generation=randomUUID(),space=randomUUID(),channel=randomUUID();
  const cfg={root:join(root,'memory'),python,server,...accountRecall(root,account,generation)};
  const open=()=>new MemoryWriter(new ProfileRepository(join(root,'fixture.sqlite3')),cfg,
    {extract:()=>assert.fail('No model extraction during recall')},undefined,true);
  const grantFile=join(root,'approved-recall',account+'.json');
  const now=Date.now(),created=new Date(now).toISOString().slice(0,19);
  const settings=JSON.stringify({read:true,organize:false,interval:20,idle:10,count:4,retrieve:true,write:false,
    budget:1200,review:true,retry:false,hybrid:{enabled:true,lexical:1,semantic:1.5,tags:0.8,links:0.5}});
  const creator=open();
  let bytes=0;
  try{
    const db=creator.db;
    db.exec("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{\"behavior0\":true,\"behavior1\":false}','remaining-app')");
    for(const [index,name] of [role,other].entries()){
      db.prepare("INSERT INTO profiles VALUES('char',?,?,1,'{}')").run(name,index);
      db.prepare('INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)').run(name,index?randomUUID():space);
      db.prepare('INSERT INTO memory_settings VALUES(?,?)').run(name,settings);
      saveMaterial(creator,name,{id:'material-'+randomUUID(),kind:'document',title:'Hours',domain:'reference',
        content:index?otherText:documentText,importance:6,created:now,updated:now,version:1,authorized:true,archived:false});
    }
    // Create an empty, owned space without starting the Python search process.
    await creator.manager.run(role,randomUUID(),async()=>{});
    const dir=join(cfg.root,hash(space+'\0'+role),'vault','dynamic','event');
    mkdirSync(dir,{recursive:true});
    const records=[];
    creator.repo.transaction(()=>{
      for(let i=1;i<=size;i++){
        const id=bucket(i),native=i<=36;
        const content=i===size?targetText:i===size-1?deniedText:i===1?nativeText:semanticCheck&&i===size-2?story:
          ('A numbered card in gallery '+i+' describes the museum stone collection and its display case. ').repeat(3).trim();
        const title=i===size?'Lilac clocktower':i===size-1?'Restricted clocktower':i===1?'Terrarium':'Exhibit '+i;
        const meta={id,title,name:created+' '+title,type:'dynamic',domain:['event'],tags:['event','synthetic'],
          importance:6,created,last_active:created,valence:0.5,arousal:0.3,activation_count:0,imported:!native,
          source_tool:native?'hold':'import_memory',anchor:false,pinned:false,dont_surface:false,protected:false,
          digested:false,decay_rate:1,associations:[],context:'Synthetic exhibition record',version:1,connections:[],
          notes:[],source:'synthetic',catalog:['gallery','pebbles'],quotes:[],updated:created};
        const yaml=Object.entries(meta).map(([key,value])=>key+': '+JSON.stringify(value)).join('\n');
        const data='---\n'+yaml+'\n---\n'+content+'\n';
        writeFileSync(join(dir,id+'.md'),data,{flag:'wx'});
        bytes+=Buffer.byteLength(data);
        const row={...meta,content};
        creator.recordDecision(role,row,native?'native':'local');
        if(native){
          const message=randomUUID(),job=randomUUID(),time=now-10*86400000;
          db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,'user',?,?)")
            .run(message,role,i,message,JSON.stringify({text:content,createdAt:time}));
          db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,'manual','done',?)").run(role,job,time);
          db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,1)').run(role,job,message);
          db.prepare('INSERT INTO memory_write_records VALUES(?,?,?,?,?)').run(role,job,hash(content),id,JSON.stringify([message]));
        }else if(i!==size-1)records.push({id,digest:creator.digest(role,row)});
      }
    });
    mkdirSync(join(root,'approved-recall'),{mode:0o700});
    writeFileSync(grantFile,JSON.stringify({version:1,account,generation,space,role,records}),{mode:0o600,flag:'wx'});
  }finally{await creator.shutdown();creator.repo.close();}

  const writer=open(),encoder=semanticCheck?offlineEncoder():undefined,service=new MemoryService(writer,encoder);
  try{
    let ordinal=36,order=0;
    const start=performance.now();
    const bind=name=>service.bind('owner',channel,name,Date.now()+300000,++order);
    let ref=bind(role);
    const db=writer.db;
    async function recall(text,expected,name=role){
      const message=randomUUID(),attempt=randomUUID();
      db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,'user',?,?)")
        .run(message,name,++ordinal,message,JSON.stringify({text,createdAt:Date.now()}));
      const context={messages:[{role:'user',content:text}],tokens:{memory:0}};
      const begin=performance.now();
      const verify=await service.recall('owner',{...ref,message},message,attempt,text,context,
        AbortSignal.timeout(30000),undefined,{recent:[]});
      verify();
      const ms=performance.now()-begin;
      const items=JSON.parse(db.prepare('SELECT injected FROM memory_recall_logs WHERE attempt=?').get(attempt).injected);
      const sent=context.messages.slice(0,-1).map(m=>m.content).join('\n');
      assert.ok(!sent.includes(deniedText));
      for(const value of [targetText,documentText,nativeText,otherText,story]){
        assert.equal(sent.includes(value),expected.includes(value),
          JSON.stringify({size,text,ms,reason:context.selection.memory,expected:value,items:items.length}));
      }
      assert.equal(items.length,expected.length,'Unexpected or missing long-term item');
      return {ms,verify};
    }
    // Measure a true first query, before any view, preliminary search or sleep.
    let fullStarts=0;
    const health=OBAdapter.prototype.health;
    OBAdapter.prototype.health=async function(...args){fullStarts++;return health.apply(this,args)};
    const first=await recall('lilac',[targetText]).finally(()=>{OBAdapter.prototype.health=health});
    assert.equal(fullStarts,0,'Automatic account recall waited on the heavy runtime');
    log({size,bytes,coldMs:Math.round(first.ms),openToFirstMs:Math.round(performance.now()-start)});
    if(warmup)await wait(warmup);
    const timings=[];
    const cases=[['clocktower',[targetText,documentText]],['terrarium',[nativeText]],
      ['Please tell me about the clocktower again.',[targetText,documentText]],['xylophonic',[]]];
    for(let i=0;i<rounds;i++)timings.push((await recall(...cases[i%cases.length])).ms);
    timings.sort((a,b)=>a-b);
    log({size,rounds,warmup,correct:timings.length,p50Ms:percentile(timings,.5),p95Ms:percentile(timings,.95),
      maxMs:percentile(timings,1)});
    const concurrent=await Promise.all(cases.slice(0,2).map(input=>recall(...input)));
    if(semanticCheck){
      assert.ok(service.index.encoder,'This gate requires the isolated test encoder');
      const storyRows=await writer.manager.run(role,randomUUID(),async ob=>{
        const {index,rows}=await ob.indexed(()=>{});
        assert.deepEqual(index.search(paraphrase),[],'The paraphrase must have no literal matches');
        return rows.filter(row=>row.content===story);
      });
      assert.equal(storyRows.length,1);
      // Wait only in this test, without running a manual index operation.
      const deadline=Date.now()+60000;
      while(!service.index.status(role,storyRows).ready&&Date.now()<deadline)await wait(50);
      assert.equal(service.index.status(role,storyRows).ready,1,'The account did not warm its approved story');
      const hit=await recall(paraphrase,[story]);
      log({size,semanticOnlyHit:true,ms:Math.round(hit.ms)});
    }
    ref=bind(other);
    assert.throws(concurrent[0].verify,e=>e.code==='memory_forbidden');
    await recall('clocktower',[otherText],other);
    ref=bind(role);
    const before=await recall('clocktower',[targetText,documentText]);
    unlinkSync(grantFile);
    assert.throws(before.verify,e=>e.code==='memory_stale');
    if(semanticCheck)await recall(paraphrase,[]);
    await recall('clocktower',[documentText]);
    await recall('terrarium',[nativeText]);
    log({size,concurrentMs:concurrent.map(x=>Math.round(x.ms)),isolation:true,revocation:true});
  }finally{service.index.close();encoder?.close();await writer.shutdown();writer.repo.close();}
}

for(const size of sizes){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'recall-perf-')));
  try{await measure(size,root)}finally{rmSync(root,{recursive:true,force:true,maxRetries:4});}
}

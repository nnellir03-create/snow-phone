import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';

export function memoryFixture(t,{encoder,cloud,extractor={extract:assert.fail},real,account=false,legacyStore=false}={}){
  const repo=new ProfileRepository(':memory:');
  if(legacyStore)repo.enableMemory(false);
  const writer=new MemoryWriter(repo,real??{},extractor,undefined,account);
  t.after(async()=>{await writer.shutdown();repo.close()});
  const db=writer.db;
  db.exec(`INSERT INTO profiles VALUES('char','A',0,1,'{}'),('char','B',1,1,'{}');
    INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{"behavior0":true,"behavior1":true}','remaining-app')`);
  const records={A:[],B:[]};
  const api=role=>({
    health:async()=>{},list:async()=>records[role].map(r=>structuredClone(r)),
    get:async id=>structuredClone(records[role].find(r=>r.id===id)),
    search:async(query,mode,check,account,inspect)=>{
      check?.();
      const rows=await api(role).list();
      inspect?.(rows);
      return rows.filter(r=>r.content.includes(query)||r.pinned);
    },
    update:async(id,fields,check)=>{
      check?.();
      const row=records[role].find(r=>r.id===id);
      Object.assign(row,fields);
      if('domain' in fields)row.domain=[fields.domain];
      if('tags' in fields)row.tags=fields.tags.split(',').filter(Boolean);
      if('dont_surface' in fields)row.hidden=!!fields.dont_surface;
    },
    archive:async id=>{records[role].find(r=>r.id===id).archived=true},
    restore:async id=>{records[role].find(r=>r.id===id).archived=false},
    hold:async(content,title,domain,importance,tag,check)=>{
      check?.();
      const id=randomUUID();
      records[role].push({id,content,title,domain:[domain],importance,tags:[tag],created:new Date().toISOString()});
      return id;
    }
  });
  if(!real&&!account)writer.manager.run=async(role,_job,action)=>action(api(role));
  if(account)writer.initialize();
  const service=new MemoryService(writer,encoder,cloud);
  const ref=service.bind('owner',randomUUID(),'A',Date.now()+300000,1);
  const action=op=>service.handle('owner',ref,op);
  const configure=fields=>db.prepare("UPDATE memory_settings SET value=? WHERE role_id='A'").run(
    JSON.stringify({...writer.permissions('A').value,...fields}));
  let counter=0;
  function add(text,{role='A',id=randomUUID(),author='user',turn=id,hours=24,extra={}}={}){
    db.prepare('INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,?,?,1,?,?,?)')
      .run(id,role,++counter,author,turn,JSON.stringify({text,createdAt:Date.now()-hours*3600000,...extra}));
    return id;
  }
  function remember(content,{role='A',id=randomUUID(),tags=[],domain='event',sources=[],...other}={}){
    const row={id,title:'Example',content,domain:[domain],tags,importance:6,anchor:false,archived:false,hidden:false,
      pinned:false,created:'2026-01-01',...other};
    if(account){
      // Seed a frozen prior store directly. The account writer cannot issue old approvals.
      const digest=writer.digest(role,row);
      db.prepare("INSERT INTO memory_clearance VALUES(?,?,?,'native')").run(role,id,digest);
      if(!row.hidden&&!row.archived)db.prepare('INSERT INTO memory_visible_sources VALUES(?,?,?)').run(role,id,digest);
    }else writer.recordDecision(role,row,'native');
    db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,'auto','done',?)").run(role,id,Date.now());
    db.prepare("INSERT INTO memory_write_records VALUES(?,?,?,?,?)").run(role,id,id,id,JSON.stringify(sources));
    for(const msg of sources)db.prepare("INSERT INTO memory_source_map VALUES(?,?,?,1)").run(role,id,msg);
    records[role].push(row);
    return row;
  }
  async function recall(text,{recent=[],current,offset,tools=false,signal=AbortSignal.timeout(20000)}={}){
    const message=current??add(text,{hours:0}),attempt=randomUUID();
    const request={...ref,message};
    const context={messages:[...recent,text].map(content=>({role:'user',content})),tokens:{memory:0}};
    const tool=tools?service.openTools('owner',request,message,attempt):undefined;
    const verify=await service.recall('owner',request,message,attempt,text,context,signal,tool?.track,
      {recent,utcOffsetMinutes:offset});
    const injected=JSON.parse(db.prepare('SELECT injected FROM memory_recall_logs WHERE attempt=?').get(attempt).injected);
    return {verify:tool?.verify??verify,tool,injected,context,attempt,message,
      text:context.messages.slice(recent.length,-1).map(m=>m.content).join('\n')};
  }
  return {db,repo,ref,records,writer,service,add,remember,configure,action,recall};
}

// Graph unit tests exercise one already claimed synthetic batch. Queue eligibility
// and the five-message threshold are exercised via spaceCheck in memory-space-queue.
export async function extractClaim(f,role='A'){
  const read=role==='A'?f.action:f.b;
  const candidates=f.writer.candidatesFor(role).reverse().slice(0,20);
  if(candidates.length){
    const job=f.writer.repo.transaction(()=>f.writer.enqueue(role,undefined,undefined,{selected:false,rows:candidates}));
    if(job)await f.writer.execute(role,job,false,()=>{
      if(!f.writer.permissions(role).auto)throw Error('memory_write_disabled');
    });
  }
  return read({action:'view'});
}

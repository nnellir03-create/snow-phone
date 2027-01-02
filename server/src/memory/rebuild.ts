import {spaceId} from './spaces.ts';
import {materials,receiptScope,saveMaterial} from './materials.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {memoryPromptsV1} from '../prompts.ts';
import {extractionSize,inputLimit,type MemoryWriter} from './jobs.ts';
import {hash,type Bucket} from './ob.ts';
import {sourceWindow,type Original} from './source-window.ts';

const offset=z.int().min(-840).max(840);
const range=z.strictObject({from:z.iso.date(),through:z.iso.date(),startOffset:offset,endOffset:offset})
  .refine(r=>r.from<=r.through);
const roles=z.array(z.string().min(1).max(512)).min(1).max(64).optional();
export const groupActions=[
  z.strictObject({action:z.literal('historyProgress')}),
  z.strictObject({action:z.literal('continueHistory'),group:z.uuid(),step:z.uuid()}),
  z.strictObject({action:z.literal('cancelHistory'),group:z.uuid(),confirm:z.literal(true)})
] as const;
export const rebuildActions=[
  z.strictObject({action:z.literal('previewHistory'),range,roles}),
  z.strictObject({action:z.literal('startHistory'),range,roles,preview:z.string().length(64),confirm:z.literal(true)}),
  z.strictObject({action:z.literal('resumeHistory'),batch:z.uuid(),step:z.uuid()}),
  z.strictObject({action:z.literal('undoHistory'),batch:z.uuid(),confirm:z.literal(true)})
] as const;
type Range=z.infer<typeof range>;
type Plan={group?:string;initiator?:string;cancelled?:boolean;space?:string;range:Range;preferences:string;steps:{job:string;refs:{id:string;revision:number}[];outputs?:{id:string;sources:string[]}[]}[];undone?:boolean};
type Preview=z.infer<typeof rebuildActions[0]>;
type Start=z.infer<typeof rebuildActions[1]>;
type Resume=z.infer<typeof rebuildActions[2]>;
function allowed(w:MemoryWriter,role:string){
  const p=w.permissions(role);
  if(!p.read||!p.value.retrieve||!w.mayExtract(role))return fail(403,'memory_extraction_paused');
  return p.value.selectionPreferences??'';
}
function draft(w:MemoryWriter,role:string,range:Range){
  const preferences=allowed(w,role);
  // UTC start and exclusive midnight after the final local date. The offsets
  // may differ when the interval crosses a daylight-saving transition.
  const from=Date.parse(range.from)-range.startOffset*60000;
  const to=Date.parse(range.through)+86400000-range.endOffset*60000;
  if(!Number.isFinite(from+to)||to<=from)return fail(400,'memory_range');
  const rows=sourceWindow(w,role,{from,to});
  const used=w.db.prepare("SELECT 1 FROM memory_source_map s JOIN memory_jobs j ON j.role_id=s.role_id AND j.id=s.job "+
    "WHERE s.role_id=? AND s.message=? AND s.revision=? AND j.state!='cancelled' LIMIT 1");
  const excluded:Record<string,number>={};
  const messages:{id:string;revision:number;author:string;text:string}[][]=[];
  const grouped=new Map<string,Original[]>();
  for(const m of rows){
    const key=m.turn?'turn:'+m.turn:'msg:'+m.id;
    const group=grouped.get(key)??[];
    group.push(m);grouped.set(key,group);
  }
  const skip=(reason:string,n=1)=>{excluded[reason]=(excluded[reason]??0)+n};
  for(const group of grouped.values()){
    const sources=group.flatMap(m=>{
      const grant=w.account?(w.db.prepare('SELECT space FROM memory_space_sources WHERE role_id=? AND message=?').get(role,m.id)?.space??'private:'+role):undefined;
      const reason=m.reason??(w.account&&grant!==spaceId(w,role)?'space':null)??(used.get(role,m.id,m.revision)?'covered':null);
      if(reason){skip(reason);return []}
      return [{id:m.id,revision:m.revision,author:m.author,text:m.text}];
    });
    if(!sources.length)continue;
    if(sources.length>40||extractionSize(sources,preferences)>inputLimit){skip('oversize',sources.length);continue}
    const last=messages.at(-1);
    if(!last||sources.length+last.length>40||extractionSize([...last,...sources],preferences)>inputLimit)messages.push(sources);
    else last.push(...sources);
  }
  const calls=messages.length,eligible=messages.reduce((n,m)=>n+m.length,0);
  const instructions=memoryPromptsV1.extract+memoryPromptsV1.organize+(preferences?memoryPromptsV1.preferences:'');
  const estimatedInput=messages.reduce((n,m)=>n+extractionSize(m,preferences)+Buffer.byteLength(instructions)+24,0);
  const space=w.account?spaceId(w,role):w.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=?').get(role)?.space;
  const preview=hash(JSON.stringify([space,role,range,preferences,messages,excluded]));
  const plan:Plan={...w.account&&{space:String(space)},range,preferences:hash(preferences),steps:messages.map(batch=>({
    job:randomUUID(),refs:batch.map(({id,revision})=>({id,revision}))
  }))};
  return {plan,summary:{preview,range,total:rows.length,eligible,excluded,calls,estimatedInput,maxOutput:2000*calls}};
}
function plans(w:MemoryWriter,role:string){
  return w.db.prepare('SELECT * FROM memory_rebuilds WHERE role_id=? ORDER BY created DESC').all(role)
    .map(r=>({id:String(r.id),created:r.created,plan:JSON.parse(String(r.plan)) as Plan}))
    .filter(({plan})=>!w.account||plan.space&&plan.steps.length&&plan.steps.every(s=>
      w.db.prepare("SELECT 1 FROM memory_current_jobs WHERE role_id=? AND id=? AND destination=? AND mode='history'").get(role,s.job,plan.space!)));
}
export function rebuildView(w:MemoryWriter,role:string){
  const query=w.db.prepare("SELECT state FROM memory_jobs WHERE role_id=? AND id=? AND mode='history'");
  return plans(w,role).map(({id,created,plan})=>{
    const steps=plan.steps.map(({job})=>({job,state:String(query.get(role,job)?.state??'ready')}));
    const next=plan.cancelled||plan.undone||w.account&&plan.space!==spaceId(w,role)?undefined:steps.find(s=>['ready','failed','pending'].includes(s.state))?.job;
    return {id,created,range:plan.range,undone:!!plan.undone,next,steps,...plan.group&&{group:plan.group,cancelled:!!plan.cancelled}};
  });
}
export async function rebuild(w:MemoryWriter,role:string,op:Preview|Start|Resume,check:()=>void,signal?:AbortSignal){
  check();
  if(op.action==='previewHistory')return draft(w,role,op.range).summary;
  if(!w.modelReady('memory-organize'))return fail(403,'memory_extraction_paused');
  if(op.action==='startHistory'){
    const {plan,summary}=draft(w,role,op.range);
    if(!summary.eligible||op.preview!==summary.preview||op.confirm!==true)return fail(409,'memory_stale');
    const id=randomUUID();
    w.repo.transaction(()=>{
      // Reserve the confirmed revisions atomically. The automatic scheduler
      // cannot consume them while the user has paused between steps.
      w.db.prepare('INSERT INTO memory_rebuilds VALUES(?,?,?,?)').run(role,id,Date.now(),JSON.stringify(plan));
      for(const step of plan.steps){
        w.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,'history','ready',?)")
          .run(role,step.job,Date.now());
        for(const ref of step.refs)w.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(role,step.job,ref.id,ref.revision);
        w.bindJob(role,step.job);
      }
    });
    await w.execute(role,plan.steps[0].job,false,check,signal);
    return;
  }
  const plan=plans(w,role).find(b=>b.id===op.batch)?.plan;
  if(!plan||plan.group||plan.undone||plan.preferences!==hash(allowed(w,role))||
    rebuildView(w,role).find(b=>b.id===op.batch)?.next!==op.step)return fail(409,'memory_stale');
  await w.execute(role,op.step,false,check,signal);
}
export function undoRebuild(w:MemoryWriter,role:string,batch:string,rows:Bucket[]){
  const plan=plans(w,role).find(b=>b.id===batch)?.plan;
  if(!plan||plan.undone||w.account&&plan.space!==spaceId(w,role))return fail(409,'memory_job_state');
  const affected=new Set<string>();
  const scope=receiptScope(w,role);
  const receipts=w.db.prepare(`SELECT r.bucket FROM ${w.account?'memory_live_receipts':'memory_write_records'} r ${scope.join}
    WHERE r.role_id=? AND r.job=? ${w.account?"AND task.mode='history'":''}`);
  const kept=w.account?undefined:w.db.prepare("SELECT 1 FROM memory_versions WHERE role_id=? AND bucket=? "+
    "UNION ALL SELECT 1 FROM memory_write_records WHERE role_id=? AND bucket=? AND job<>? "+
    "UNION ALL SELECT 1 FROM memory_catalog WHERE role_id=? AND bucket=? AND locked=1 "+
    "UNION ALL SELECT 1 FROM memory_facts WHERE role_id=? AND bucket=? AND origin='user' "+
    "UNION ALL SELECT 1 FROM memory_edges WHERE role_id=? AND (source=? OR target=?) AND origin='user' LIMIT 1");
  w.repo.transaction(()=>{
    for(const {job} of plan.steps){
      for(const r of receipts.all(...scope.args,role,job)){
        if(w.account){
          const id=String(r.bucket),node=materials(w,role,[id])[0];
          if(node?.space===plan.space&&node?.history&&(!node.historyJob||node.historyJob===job)&&node.version===1&&!node.archived&&!node.locked&&
            !w.db.prepare('SELECT 1 FROM memory_relations WHERE source=? OR target=?').get(id,id)&&
            !w.db.prepare(`SELECT 1 FROM memory_live_receipts r ${scope.join} WHERE r.bucket=? AND (r.role_id<>? OR r.job<>?)`).get(...scope.args,id,role,job)){
            saveMaterial(w,role,{...node,archived:true,version:2,updated:Date.now()});
            affected.add(id);
          }
          continue;
        }
        const row=rows.find(b=>b.id===r.bucket);
        if(!row||w.clearance(role,row)!=='native')continue;
        const id=row.id;
        if(kept!.get(role,id,role,id,job,role,id,role,id,role,id,id))continue;
        w.recordDecision(role,row,'excluded');
        affected.add(id);
      }
      w.db.prepare("UPDATE memory_jobs SET state=CASE WHEN state='ready' THEN 'cancelled' ELSE 'undone' END,candidates=NULL "+
        "WHERE role_id=? AND id=? AND mode='history'").run(role,job);
    }
    w.db.prepare('UPDATE memory_rebuilds SET plan=? WHERE role_id=? AND id=?').run(JSON.stringify({...plan,undone:true}),role,batch);
  });
  for(const id of affected)w.stages.invalidateRecord(role,id);
}

const ongoing=new WeakMap<MemoryWriter,Map<string,AbortController>>();
export async function groupHistory(w:MemoryWriter,role:string,op:Preview|Start|z.infer<typeof groupActions[number]>,
  check:()=>void,allowedDevice:(id:string)=>boolean,signal?:AbortSignal){
  if(!w.account)return fail(403,'memory_forbidden');
  const space=spaceId(w,role);
  const authorize=(id:string)=>{
    check();
    if(!w.active(id)||spaceId(w,id)!==space||!allowedDevice(id)||!w.permissions(id).auto||!w.permissions(id).value.write)return fail(403,'memory_forbidden');
    return hash(allowed(w,id));
  };
  const progress=()=>{
    check();
    const groups=new Map<string,{id:string;range:Range;total:number;completed:number;review:number;cancelled:boolean;
      sessions:{role:string;batch:string;steps:{job:string;state:string}[];next?:string;undone:boolean}[]}>();
    const views=new Map<string,Map<string,ReturnType<typeof rebuildView>[number]>>();
    const rows=w.db.prepare(`SELECT role_id,id,plan FROM memory_rebuilds WHERE json_extract(plan,'$.initiator')=?
      AND json_extract(plan,'$.space')=? ORDER BY created DESC,rowid`).all(role,space);
    for(const row of rows){
      const plan=JSON.parse(String(row.plan)) as Plan,id=plan.group!,member=String(row.role_id);
      if(!id||!w.active(member)||spaceId(w,member)!==space)continue;
      if(!views.has(member))views.set(member,new Map(rebuildView(w,member).map(b=>[b.id,b])));
      const batch=String(row.id),view=views.get(member)!.get(batch);
      if(!view)continue;
      if(!groups.has(id))groups.set(id,{id,range:plan.range,total:0,completed:0,review:0,cancelled:false,sessions:[]});
      const g=groups.get(id)!;
      g.sessions.push({role:member,batch,steps:view.steps,next:view.next,undone:view.undone});
      g.total+=view.steps.length;
      g.completed+=view.steps.filter(s=>s.state==='done').length;
      g.review+=view.steps.filter(s=>s.state==='review').length;
      g.cancelled||=!!plan.cancelled;
    }
    return {groups:[...groups.values()],modelReady:w.modelReady('memory-organize',true)};
  };
  if(op.action==='historyProgress')return progress();
  const running=ongoing.get(w)??new Map<string,AbortController>();
  ongoing.set(w,running);
  let group:string,step:string;
  if(op.action==='previewHistory'||op.action==='startHistory'){
    const selected=op.roles??[];
    if(!selected.includes(role)||new Set(selected).size!==selected.length)return fail(400,'invalid_request');
    const drafts=selected.map(id=>{authorize(id);return {id,...draft(w,id,op.range)}});
    const preview=hash(JSON.stringify([role,space,drafts.map(d=>[d.id,d.summary.preview])]));
    const sum=(k:'eligible'|'calls'|'total'|'estimatedInput'|'maxOutput')=>drafts.reduce((n,d)=>n+d.summary[k],0);
    if(op.action==='previewHistory')return {preview,modelReady:w.modelReady('memory-organize',true),range:op.range,total:sum('total'),eligible:sum('eligible'),
      calls:sum('calls'),estimatedInput:sum('estimatedInput'),maxOutput:sum('maxOutput'),sessions:drafts.map(d=>({
        role:d.id,eligible:d.summary.eligible,steps:d.summary.calls,excluded:d.summary.excluded}))};
    if(!op.confirm||op.preview!==preview||!sum('eligible')||!w.modelReady('memory-organize',true))return fail(409,'memory_stale');
    group=randomUUID();
    const created=Date.now();
    step=drafts.flatMap(d=>d.plan.steps)[0].job;
    w.repo.transaction(()=>{
      for(const {id,plan} of drafts){
        w.db.prepare('INSERT INTO memory_rebuilds VALUES(?,?,?,?)').run(id,randomUUID(),created,JSON.stringify({...plan,group,initiator:role}));
        for(const s of plan.steps){
          w.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,'history','ready',?)").run(id,s.job,Date.now());
          for(const ref of s.refs)w.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(id,s.job,ref.id,ref.revision);
          w.bindJob(id,s.job);
        }
      }
    });
  }else{
    group=op.group;
    const g=progress().groups.find(x=>x.id===group);
    if(!g||g.cancelled)return fail(409,'memory_stale');
    if(op.action==='cancelHistory'){
      if(!op.confirm)return fail(400,'invalid_request');
      w.repo.transaction(()=>{
        // Resolve the entire original group, including members who switched
        // spaces. Never grant cancellation based on a shared group ID alone.
        const members=w.db.prepare(`SELECT DISTINCT role_id FROM memory_rebuilds
          WHERE json_extract(plan,'$.group')=? AND json_extract(plan,'$.initiator')=?
          AND json_extract(plan,'$.space')=?`).all(group,role,space);
        const cancelJob=w.db.prepare(`UPDATE memory_jobs SET state='cancelled',candidates=NULL
          WHERE role_id=? AND id=? AND mode='history' AND state IN ('ready','pending','failed','review')`);
        const cancelPlan=w.db.prepare("UPDATE memory_rebuilds SET plan=json_set(plan,'$.cancelled',json('true')) WHERE role_id=? AND id=?");
        for(const member of members){
          const id=String(member.role_id);
          for(const batch of plans(w,id)){
            const p=batch.plan;
            if(p.group!==group||p.initiator!==role||p.space!==space||p.cancelled||p.undone)continue;
            for(const step of p.steps)cancelJob.run(id,step.job);
            cancelPlan.run(id,batch.id);
          }
        }
      });
      running.get(group)?.abort();
      return progress();
    }
    step=op.step;
  }
  const session=progress().groups.find(g=>g.id===group&&!g.cancelled)?.sessions.find(s=>s.next===step);
  if(!session||running.has(group)||!w.modelReady('memory-organize',true))return fail(409,'memory_stale');
  const controller=new AbortController(),member=session.role;
  const guard=()=>{
    controller.signal.throwIfAborted();
    const pref=authorize(member);
    const plan=plans(w,member).find(b=>b.id===session.batch)?.plan;
    if(!plan||plan.undone||plan.cancelled||plan.preferences!==pref)return fail(409,'memory_stale');
  };
  guard();
  running.set(group,controller);
  try{
    await w.execute(member,step,false,guard,signal?AbortSignal.any([controller.signal,signal]):controller.signal);
    guard();
    return progress();
  }finally{running.delete(group)}
}

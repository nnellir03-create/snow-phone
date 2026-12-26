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
export const rebuildActions=[
  z.strictObject({action:z.literal('previewHistory'),range}),
  z.strictObject({action:z.literal('startHistory'),range,preview:z.string().length(64),confirm:z.literal(true)}),
  z.strictObject({action:z.literal('resumeHistory'),batch:z.uuid(),step:z.uuid()}),
  z.strictObject({action:z.literal('undoHistory'),batch:z.uuid(),confirm:z.literal(true)})
] as const;
type Range=z.infer<typeof range>;
type Plan={range:Range;preferences:string;steps:{job:string;refs:{id:string;revision:number}[]}[];undone?:boolean};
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
      const reason=m.reason??(used.get(role,m.id,m.revision)?'covered':null);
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
  const space=w.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=?').get(role)?.space;
  const preview=hash(JSON.stringify([space,role,range,preferences,messages,excluded]));
  const plan:Plan={range,preferences:hash(preferences),steps:messages.map(batch=>({
    job:randomUUID(),refs:batch.map(({id,revision})=>({id,revision}))
  }))};
  return {plan,summary:{preview,range,total:rows.length,eligible,excluded,calls,estimatedInput,maxOutput:2000*calls}};
}
function plans(w:MemoryWriter,role:string){
  return w.db.prepare('SELECT * FROM memory_rebuilds WHERE role_id=? ORDER BY created DESC').all(role)
    .map(r=>({id:String(r.id),created:r.created,plan:JSON.parse(String(r.plan)) as Plan}));
}
export function rebuildView(w:MemoryWriter,role:string){
  const query=w.db.prepare("SELECT state FROM memory_jobs WHERE role_id=? AND id=? AND mode='history'");
  return plans(w,role).map(({id,created,plan})=>{
    const steps=plan.steps.map(({job})=>({job,state:String(query.get(role,job)?.state??'ready')}));
    const next=plan.undone?undefined:steps.find(s=>['ready','failed','pending'].includes(s.state))?.job;
    return {id,created,range:plan.range,undone:!!plan.undone,next,steps};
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
      }
    });
    await w.execute(role,plan.steps[0].job,false,check,signal);
    return;
  }
  const plan=plans(w,role).find(b=>b.id===op.batch)?.plan;
  if(!plan||plan.undone||plan.preferences!==hash(allowed(w,role))||
    rebuildView(w,role).find(b=>b.id===op.batch)?.next!==op.step)return fail(409,'memory_stale');
  await w.execute(role,op.step,false,check,signal);
}
export function undoRebuild(w:MemoryWriter,role:string,batch:string,rows:Bucket[]){
  const plan=plans(w,role).find(b=>b.id===batch)?.plan;
  if(!plan||plan.undone)return fail(409,'memory_job_state');
  const affected=new Set<string>();
  const kept=w.db.prepare("SELECT 1 FROM memory_versions WHERE role_id=? AND bucket=? "+
    "UNION ALL SELECT 1 FROM memory_write_records WHERE role_id=? AND bucket=? AND job<>? "+
    "UNION ALL SELECT 1 FROM memory_catalog WHERE role_id=? AND bucket=? AND locked=1 "+
    "UNION ALL SELECT 1 FROM memory_facts WHERE role_id=? AND bucket=? AND origin='user' "+
    "UNION ALL SELECT 1 FROM memory_edges WHERE role_id=? AND (source=? OR target=?) AND origin='user' LIMIT 1");
  w.repo.transaction(()=>{
    for(const {job} of plan.steps){
      for(const r of w.db.prepare('SELECT bucket FROM memory_write_records WHERE role_id=? AND job=?').all(role,job)){
        const row=rows.find(b=>b.id===r.bucket);
        if(!row||w.clearance(role,row)!=='native')continue;
        const id=row.id;
        if(kept.get(role,id,role,id,job,role,id,role,id,role,id,id))continue;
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

import {randomUUID} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {fail,parse,type textInput} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {abortable} from '../upstream.ts';
import {ContextBuilder} from '../context.ts';
import {memoryPromptsV1} from '../prompts.ts';
import {MemoryWriter,MemoryScheduler,settings,domains} from './jobs.ts';
import type {Bucket} from './ob.ts';

const key=z.string().min(1).max(256);
const reference=z.strictObject({binding:z.uuid(),channel:z.uuid()});
export const memoryTurn=reference.extend({message:key});
const item=z.strictObject({id:key,title:z.string().trim().min(1).max(200),text:z.string().min(1).max(16000),
  date:z.string().regex(/^(?:\d{4}-\d\d-\d\d)?$/),category:z.int().min(1).max(8)});
const operation=z.discriminatedUnion('action',[
  z.strictObject({action:z.enum(['view','run','backup','archiveRole'])}),
  z.strictObject({action:z.enum(['approve','retry','reject']),job:z.uuid()}),
  z.strictObject({action:z.literal('settings'),value:settings}),
  z.strictObject({action:z.literal('turn'),message:key}),
  z.strictObject({action:z.literal('save'),message:key}),
  z.strictObject({action:z.literal('edit'),item}),
  z.strictObject({action:z.enum(['pin','anchor','archive']),id:key,value:z.boolean()}),
  z.strictObject({action:z.literal('search'),query:key}),
  z.strictObject({action:z.literal('letters'),query:z.string().max(256)}),
  z.strictObject({action:z.literal('letter'),title:key,text:z.string().min(1).max(10000)})
]);
const category=(domain:string)=>domain==='person'?4:domains.findIndex(d=>d===domain)+1;
const format=(row:Bucket)=>({id:row.id,title:row.title,text:row.content,category:category(row.domain[0]),
  date:row.tags.find(tag=>tag.startsWith('date:'))?.slice(5)??row.created.slice(0,10),
  anchor:row.anchor,pin:row.pinned,archived:row.archived});
type Ref=z.infer<typeof reference>;
type Session={role:string;binding:string;expires:number;order:number};

export class MemoryService{
  private sessions=new Map<string,Session>();
  constructor(readonly writer:MemoryWriter){}
  bind(owner:string,channel:string,role:string,expires:number,order:number){
    const w=this.writer;
    w.initialize();
    for(const [key,value] of this.sessions)if(value.expires<=Date.now())this.sessions.delete(key);
    const key=owner+':'+channel;
    const previous=this.sessions.get(key);
    if(!previous&&this.sessions.size>=2048)return fail(429,'memory_binding_limit');
    if(previous&&previous.order>=order)return fail(409,'memory_stale');
    this.sessions.delete(key);
    if(!w.active(role))return fail(403,'memory_forbidden');
    const binding=randomUUID();
    this.sessions.set(key,{role,binding,expires,order});
    return {binding,channel};
  }
  current(owner:string,ref:Ref){
    const session=this.sessions.get(owner+':'+ref.channel);
    if(!session||session.binding!==ref.binding||session.expires<=Date.now()||!this.writer.active(session.role))
      return fail(403,'memory_forbidden');
    return session.role;
  }
  prepare(owner:string,ref:z.infer<typeof memoryTurn>,turn:string,input:z.infer<typeof textInput>){
    const role=this.current(owner,ref);
    const db=this.writer.db;
    const source=db.prepare("SELECT ordinal FROM messages WHERE role_id=? AND id=? AND turn_id=? AND source_ordinal IS NULL AND deleted=0 AND author='user' AND json_extract(payload,'$.text')=?")
      .get(role,ref.message,turn,input.current.text);
    if(!source||!this.writer.source(role,ref.message)||input.current.id!==turn)return fail(403,'memory_source_invalid');
    const row=db.prepare("SELECT payload FROM profiles WHERE kind='char' AND id=?").get(role);
    const profile=JSON.parse(String(row?.payload));
    const projection={name:profile.name||profile.remark||profile.nickname||'Char',nickname:profile.nickname,gender:profile.gender,
      personality:profile.personality,background:profile.bs,relation:profile.relation,prompt:profile.prompt,
      foodLikes:profile.foodLikes,foodDislikes:profile.foodDislikes,foodReview:profile.foodReview};
    for(const [field,value] of Object.entries(projection)){
      if(input.persona?.[field]!==undefined&&input.persona[field]!==value)return fail(403,'memory_profile_mismatch');
    }
    const history=db.prepare(`SELECT author,json_extract(payload,'$.text') text,json_extract(payload,'$.remembered') remembered,created_at,${this.writer.eventSourceSql()} AS event_source FROM messages
      WHERE role_id=? AND source_ordinal IS NULL AND author IN ('user','assistant','char') AND ordinal<? AND deleted=0 AND replaced_by_attempt IS NULL
      AND NOT COALESCE(json_extract(payload,'$.revoked'),0)
      UNION ALL SELECT t.author,json_extract(t.payload,'$.text'),json_extract(t.payload,'$.remembered'),t.created_at,0
      FROM call_turns t JOIN call_sessions c ON c.id=t.call_id WHERE c.role_id=? AND c.source_ordinal IS NULL AND t.author IN ('user','assistant','char')
      AND NOT COALESCE(json_extract(t.payload,'$.revoked'),0) ORDER BY created_at DESC`).all(role,source.ordinal,role);
    // Browser history ids are positional. Authorize by persisted source first;
    // an event cannot supply a history slot, even if the client repeats it.
    const allowed=new Map<string,number>(),events=new Set<string>(),saved=new Set<unknown>();
    for(const row of history){
      const key=JSON.stringify([row.author==='user'?'user':'assistant',row.text]);
      if(row.event_source){events.add(key);continue}
      allowed.set(key,(allowed.get(key)??0)+1);
      if(row.remembered)saved.add(row.text);
    }
    input.history=input.history.filter(item=>{
      const key=JSON.stringify([item.role,item.text]);
      if(!allowed.has(key)&&!events.has(key))return fail(403,'memory_history_mismatch');
      if(!events.has(key))return true;
      const remaining=allowed.get(key)??0;
      if(!remaining)return false;
      allowed.set(key,remaining-1);
      return true;
    });
    input.memories=this.writer.permissions(role).read?input.memories?.filter(text=>saved.has(text)):[];
    return role;
  }
  private async lookup(role:string,attempt:string,text:string,signal:AbortSignal,allowed?:()=>boolean){
    const w=this.writer;
    const permission=w.permissions(role);
    let rows:Bucket[]=[],originals:Bucket[]=[];
    if(permission.read){
      let timer:NodeJS.Timeout|undefined,expired=false;
      try{
        rows=await Promise.race([w.manager.run(role,attempt,async ob=>{
          const check=()=>{
            if(allowed&&(expired||signal.aborted||!allowed()))throw Error('Inactive wake');
          };
          check();
          const results=await ob.search(text.slice(0,2000),'automatic',allowed?check:undefined);
          check();
          originals=results;
          return this.confirmed(role,results,true).filter(row=>!row.domain.some(d=>d==='fiction'||d==='inference'));
        }),new Promise<Bucket[]>(resolve=>{timer=setTimeout(()=>{expired=true;resolve([]);},1800)})]);
      }catch{rows=[]}finally{clearTimeout(timer)}
    }
    signal.throwIfAborted();
    return {rows,originals};
  }
  // Server-only. The scheduler binds the trigger, never a model-selected role or query.
  async wakeRecall(role:string,id:string,context:string,signal:AbortSignal,active:()=>boolean){
    const w=this.writer,source=w.source(role,id);
    if(!source||source.author!=='user'||!w.permissions(role).read)return;
    const permitted=()=>active()&&w.permissions(role).read&&w.source(role,id)?.revision===source.revision;
    // Bound cold runtime startup separately from F1's 1.8 second search window.
    const ready=AbortSignal.any([signal,AbortSignal.timeout(5000)]);
    try{
      await abortable(w.manager.run(role,randomUUID(),async ob=>{
        ready.throwIfAborted();
        if(!permitted())throw Error('Inactive wake');
        await ob.health();
      }),ready);
    }catch{
      signal.throwIfAborted();
      if(!permitted())return fail(409,'memory_stale');
      return;
    }
    const {rows,originals}=await this.lookup(role,randomUUID(),source.text,signal,permitted);
    if(!permitted())return fail(409,'memory_stale');
    const {value}=w.permissions(role);
    const built={messages:[{role:'user' as const,content:context}],
      tokens:{system:0,persona:0,history:0,worldbook:0,memory:0,app:0,current:Buffer.byteLength(context)}};
    const {selected}=new ContextBuilder().addCharacterMemories(built,rows,Math.min(512,value.budget),Math.min(2,value.count),memoryPromptsV1.recall);
    const evidence=originals.filter(row=>selected.some(item=>item.id===row.id));
    const valid=()=>w.permissions(role).read&&w.source(role,id)?.revision===source.revision&&
      this.confirmed(role,evidence,true).length===selected.length;
    if(!valid())return fail(409,'memory_stale');
    return {valid,value:built.messages.slice(0,-1).map(m=>m.content)};
  }
  async recall(owner:string,ref:z.infer<typeof memoryTurn>,turn:string,attempt:string,text:string,
    context:Parameters<ContextBuilder['addCharacterMemories']>[0],signal:AbortSignal){
    const w=this.writer;
    const role=this.current(owner,ref);
    const source=w.source(role,ref.message);
    const valid=()=>this.current(owner,ref)===role&&source?.author==='user'&&source.text===text&&
      w.db.prepare(`SELECT 1 FROM messages WHERE role_id=? AND id=? AND turn_id=? AND deleted=0 AND revision=?
        AND NOT COALESCE(json_extract(payload,'$.revoked'),0)`).get(role,ref.message,turn,source.revision);
    if(!valid())return fail(403,'memory_source_invalid');
    const {rows,originals}=await this.lookup(role,attempt,text,signal);
    if(!valid())return fail(409,'memory_stale');
    const {read,value}=w.permissions(role);
    const {selected,tokens}=new ContextBuilder().addCharacterMemories(context,read?rows:[],value.budget,value.count,memoryPromptsV1.recall);
    w.repo.transaction(()=>w.db.prepare('INSERT INTO memory_recall_logs VALUES(?,?,?,?,?,?,?)')
      .run(role,attempt,turn,ref.message,Date.now(),JSON.stringify(selected.map(row=>format(rows.find(r=>r.id===row.id)!))),tokens));
    const evidence=originals.filter(row=>selected.some(item=>item.id===row.id));
    return ()=>{
      if(!valid()||!w.permissions(role).read||this.confirmed(role,evidence,true).length!==selected.length)
        return fail(403,'memory_stale');
    };
  }
  private confirmed(role:string,rows:Bucket[],forModel=false){
    // A crash after hold can leave an OB bucket without its SQLite receipt.
    const receipt=this.writer.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND bucket=?');
    return rows.filter(row=>{
      const decision=this.writer.clearance(role,row);
      if(decision==='local')return (!forModel||this.writer.reviewed(role,row.id))&&row.domain.length===1&&category(this.writer.domainAlias(row.domain[0]))>0;
      return decision==='native'&&!!receipt.get(role,row.id);
    }).map(row=>({...row,domain:row.domain.map(d=>this.writer.domainAlias(d))}));
  }
  private snapshot(role:string,rows:Bucket[]){
    const w=this.writer;
    const sources=w.db.prepare(`SELECT DISTINCT r.bucket,m.id FROM memory_write_records r JOIN memory_source_map s ON s.role_id=r.role_id AND s.job=r.job
      JOIN messages m ON m.id=s.message AND m.role_id=s.role_id AND m.revision=s.revision WHERE r.role_id=? AND m.deleted=0 AND s.message IN (SELECT value FROM json_each(r.sources))`).all(role);
    const items=rows.map(row=>{
      const ids=sources.filter(s=>s.bucket===row.id).map(s=>s.id);
      return {...format(row),localOnly:!w.reviewed(role,row.id)&&w.db.prepare('SELECT decision FROM memory_clearance WHERE role_id=? AND bucket=?').get(role,row.id)?.decision==='local',sourceId:ids.length===1?ids[0]:undefined,sourceIds:ids};
    });
    const recalls=w.db.prepare('SELECT * FROM memory_recall_logs WHERE role_id=? ORDER BY created DESC LIMIT 100').all(role);
    const jobs=w.db.prepare(`SELECT j.*, (SELECT count(*) FROM memory_source_map s WHERE s.role_id=j.role_id AND s.job=j.id) n
      FROM memory_jobs j WHERE role_id=? ORDER BY created DESC LIMIT 100`).all(role);
    const logs=[...jobs.map(j=>({job:j.id,time:Number(j.created),count:j.n,type:j.mode==='manual'&&j.state==='done'?'saved':j.state,
      review:j.state==='review'?JSON.parse(String(j.candidates)):undefined})),
      ...recalls.map(r=>({time:Number(r.created),type:'recall',tokens:r.tokens,injected:JSON.parse(String(r.injected))}))].sort((a,b)=>b.time-a.time);
    const {read,auto,value}=w.permissions(role);
    return {items,logs,settings:value,effective:{read,auto},pending:Number(w.pending(role,true)[0]?.total),online:true};
  }
  private async savedResult(role:string,job:string,check:()=>string){
    const w=this.writer;
    const receipt=w.db.prepare("SELECT 1 FROM memory_jobs WHERE role_id=? AND id=? AND state='done'").get(role,job);
    if(!receipt)return fail(409,'memory_change_unconfirmed');
    // The write committed. Never send a role snapshot to a stale page.
    try{
      check();
      const view=await w.manager.run(role,job,async ob=>{
        check();
        return this.snapshot(role,this.confirmed(role,await ob.list()));
      });
      check();
      return view;
    }catch{return {job,state:'done'}}
  }
  async handle(owner:string,ref:Ref,op:z.infer<typeof operation>){
    const role=this.current(owner,ref);
    const w=this.writer;
    const check=()=>this.current(owner,ref);
    if(op.action==='turn'){
      const log=w.db.prepare(`SELECT l.injected FROM messages m JOIN memory_recall_logs l
        ON l.role_id=m.role_id AND l.attempt=m.attempt_id AND l.turn=m.turn_id
        WHERE m.role_id=? AND m.id=? AND m.author='char' AND m.source_ordinal IS NULL
        AND m.deleted=0 AND m.replaced_by_attempt IS NULL`).get(role,op.message);
      return {recorded:!!log,items:log?JSON.parse(String(log.injected)).slice(0,3):[]};
    }
    if(op.action==='settings')w.repo.transaction(()=>w.db.prepare('UPDATE memory_settings SET value=? WHERE role_id=?').run(JSON.stringify(op.value),role));
    if(op.action==='run'||op.action==='save'){
      if(op.action==='save'&&!w.source(role,op.message))return fail(403,'memory_source_invalid');
      if(op.action==='run'&&!w.permissions(role).auto)return fail(403,'memory_write_disabled');
      const job=w.enqueue(role,op.action==='save'?op.message:undefined);
      if(job)await w.execute(role,job,false,check);
      if(job&&op.action==='save')return this.savedResult(role,job,check);
    }
    if(op.action==='approve'||op.action==='retry'){
      const status=w.db.prepare('SELECT state FROM memory_jobs WHERE role_id=? AND id=?').get(role,op.job)?.state;
      if(status!==(op.action==='approve'?'review':'failed'))return fail(409,'memory_job_state');
      await w.execute(role,op.job,op.action==='approve',check);
      if(op.action==='retry'&&w.db.prepare("SELECT 1 FROM memory_jobs WHERE role_id=? AND id=? AND mode='manual'").get(role,op.job))
        return this.savedResult(role,op.job,check);
    }
    if(op.action==='reject')await w.manager.run(role,op.job,async()=>{
      check();
      w.repo.transaction(()=>w.db.prepare("UPDATE memory_jobs SET state='rejected' WHERE role_id=? AND id=? AND state='review'").run(role,op.job));
    });
    check();
    const response=await w.manager.run(role,randomUUID(),async ob=>{
      check();
      if(op.action==='backup'||op.action==='archiveRole')await ob.backup();
      if(op.action==='search'&&!w.permissions(role).value.retrieve)return fail(403,'memory_search_disabled');
      if(op.action==='search')return {items:this.confirmed(role,await ob.search(op.query)).map(format)};
      if(op.action==='letters')return {letters:await ob.letterRead(op.query)};
      if(op.action==='letter')await ob.letterWrite(op.text,op.title);
      let edited:Bucket|undefined;
      if('id' in op||op.action==='edit'){
        const id=op.action==='edit'?op.item.id:op.id;
        const bucket=await ob.get(id);
        if(!bucket||!this.confirmed(role,[bucket]).length)return fail(404,'memory_missing');
        if(w.clearance(role,bucket)==='local'&&!w.reviewed(role,id))return fail(403,'memory_local_only');
        check();
        if(op.action==='archive'&&bucket.archived!==op.value){
          if(op.value)await ob.archive(id);else await ob.restore(id);
        }
        if(op.action==='anchor'&&bucket.pinned&&op.value||op.action==='pin'&&bucket.anchor&&op.value)return fail(409,'memory_flag_conflict');
        if(op.action==='anchor')await ob.anchor(id,op.value);
        if(op.action==='pin')await ob.update(id,{pinned:+op.value,importance:op.value?10:6});
        if(op.action==='edit'){
          edited=bucket;
          const tags=bucket.tags.filter(tag=>!tag.startsWith('date:'));
          if(op.item.date)tags.push('date:'+op.item.date);
          await ob.update(id,{title:op.item.title,content:op.item.text,domain:domains[op.item.category-1],tags:tags.join(',')});
        }
      }
      if(op.action==='archiveRole'){
        check();
        w.repo.transaction(()=>w.db.prepare('UPDATE memory_runtime_registry SET archived=1 WHERE role_id=?').run(role));
        for(const [key,s] of this.sessions)if(s.role===role)this.sessions.delete(key);
        return {};
      }
      const rows=await ob.list();
      if(op.action==='edit'&&edited){
        const original=edited;
        const updated=rows.find(row=>row.id===original.id);
        const decision=w.clearance(role,original);
        if(!updated||updated.content!==op.item.text.trim()||updated.title!==op.item.title||category(updated.domain[0])!==op.item.category||
           (decision!=='native'&&decision!=='local'))return fail(409,'memory_change_unconfirmed');
        w.repo.transaction(()=>w.recordDecision(role,updated,decision));
      }
      if('id' in op){
        const row=rows.find(r=>r.id===op.id);
        if(!row||(op.action==='archive'?row.archived:op.action==='pin'?row.pinned:row.anchor)!==op.value)
          return fail(409,'memory_change_unconfirmed');
      }
      return this.snapshot(role,this.confirmed(role,rows));
    });
    if(op.action!=='archiveRole')check();
    return response;
  }
  register(app:FastifyInstance,access:LocalAccess){
    const scheduler=new MemoryScheduler(this.writer);
    app.addHook('onResponse',async(req,reply)=>{
      if(reply.statusCode<300&&req.method==='PUT'&&['/api/v1/business/page','/api/v1/business/roles'].includes(req.routeOptions.url??'')){
        try{this.writer.initialize()}catch{app.log.warn('Memory initialization deferred')}
      }
    });
    const tick=()=>{try{scheduler.tick()}catch{app.log.warn('Memory scheduler unavailable')}};
    tick();
    const timer=setInterval(tick,15000).unref();
    app.addHook('onClose',async()=>{clearInterval(timer);await this.writer.shutdown()});
    app.post('/api/v1/business/memory/bind',req=>{
      const session=access.authorizedSession(req);
      const input=parse(z.strictObject({role:key,channel:z.uuid(),order:z.int().positive()}),req.body);
      return this.bind(session.id,input.channel,input.role,session.expiresAt,input.order);
    });
    app.post('/api/v1/business/memory/action',{bodyLimit:128*1024},async req=>{
      const owner=access.authorize(req);
      const input=parse(z.strictObject({ref:reference,operation}),req.body);
      return this.handle(owner,input.ref,input.operation);
    });
  }
}

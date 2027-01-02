import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import type {MemoryService} from './service.ts';
import {openMemoryTools} from './role-tools.ts';
import {sourceAllowed,currentLookup} from './lookup-policy.ts';

export const panelActions=[
  z.strictObject({action:z.literal('toolPanel'),message:z.string().min(1).max(512).optional()}),
  z.strictObject({action:z.literal('toolRun'),session:z.uuid(),name:z.string().min(1).max(64),
    args:z.record(z.string(),z.unknown()),confirm:z.literal(true).optional()})
] as const;
type Session={owner:string;role:string;binding:string;channel:string;message:string;expires:number;busy:boolean;
  tools:NonNullable<ReturnType<typeof openMemoryTools>>};
export class ToolPanel{
  private sessions=new Map<string,Session>();
  async handle(service:MemoryService,owner:string,ref:{binding:string;channel:string},role:string,
    op:z.infer<typeof panelActions[number]>,check:()=>void,signal?:AbortSignal){
    const w=service.writer;
    check();
    if(!w.account||!w.active(role)||!w.permissions(role).read||!w.permissions(role).value.retrieve)return fail(403,'memory_forbidden');
    for(const [id,s] of this.sessions)if(s.expires<=Date.now())this.sessions.delete(id);
    if(op.action==='toolPanel'){
      const permitted=currentLookup(w,role);
      const messages=w.db.prepare(`SELECT id,turn_id FROM messages WHERE role_id=? AND author='user'
        AND deleted=0 AND source_ordinal IS NULL AND turn_id IS NOT NULL ORDER BY ordinal DESC LIMIT 30`).all(role)
        .filter(r=>sourceAllowed(w,role,String(r.id),permitted)).map(r=>({id:String(r.id),turn:String(r.turn_id),text:w.source(role,String(r.id))!.text.slice(0,200)}));
      const list=messages.map(({id,text})=>({id,text}));
      if(!op.message)return {messages:list,tools:[]};
      const row=messages.find(m=>m.id===op.message);
      if(!row)return fail(403,'memory_source_invalid');
      const tools=openMemoryTools(service,owner,{...ref,message:row.id},row.turn,randomUUID(),true,true);
      if(!tools)return fail(403,'memory_forbidden');
      tools.verify();
      const session=randomUUID();
      if(this.sessions.size>=32)this.sessions.delete(this.sessions.keys().next().value!);
      this.sessions.set(session,{owner,role,...ref,message:row.id,tools,expires:Date.now()+300000,busy:false});
      return {messages:list,session,usage:tools.usage(),tools:tools.definitions.map(({name,description,inputSchema})=>({
        name,description,parameters:inputSchema,write:tools.isWrite(name)}))};
    }
    const s=this.sessions.get(op.session);
    if(!s||s.owner!==owner||s.role!==role||s.channel!==ref.channel||s.binding!==ref.binding||
      !s.tools.has(op.name)||s.tools.isWrite(op.name)&&!op.confirm)return fail(403,'memory_forbidden');
    if(s.busy)return fail(409,'memory_stale');
    const guard=()=>{
      check();
      if(s.expires<=Date.now()||!sourceAllowed(w,role,s.message)||this.sessions.get(op.session)!==s)return fail(403,'memory_forbidden');
    };
    s.busy=true;
    try{
      const result=await s.tools.use({callId:randomUUID(),name:op.name,arguments:op.args},signal??AbortSignal.timeout(30000),guard);
      guard();
      return {result,usage:s.tools.usage()};
    }finally{s.busy=false}
  }
}

import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import type {LocalWrite} from './local-write.ts';

const role=z.literal('synthetic-f3-write');
const key=z.string().min(1).max(128).refine(id=>!!id.trim()&&id!=='legacy-note');
const offset=z.int().min(-720).max(840);
export const archiveTargets=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('calendar'),role,utcOffsetMinutes:offset}),
  z.strictObject({kind:z.literal('append'),role,id:key,updatedAt:z.int().positive(),digest:z.string().regex(/^[a-f0-9]{64}$/)})
]);
export type ArchiveTarget=z.infer<typeof archiveTargets>;
const common={role,operations:z.array(z.uuid()).max(256)};
const calendar=z.strictObject({...common,utcOffsetMinutes:offset,count:z.int().nonnegative(),event:z.strictObject({
  id:z.uuid(),role,title:z.string(),date:z.iso.date(),time:z.string(),note:z.literal(''),repeat:z.literal('never')
}).nullable()});
const note=z.strictObject({...common,id:key,updatedAt:z.int().positive(),title:z.string().max(120),body:z.string().min(1).max(20000)});
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function archiveAction(action?:string){return action==='calendar'||action==='append';}

export async function prepareArchive(pilot:LocalWrite,binding:string,turn:string,args:Record<string,unknown>,signal:AbortSignal){
  const deny=()=>fail(403,'app_tool_permission_denied');
  const target=archiveTargets.parse(pilot.target);
  if(target.kind!==pilot.action)return deny();
  const read=async()=>{
    signal.throwIfAborted();
    const raw=await pilot.read(target.role,binding,signal,turn);
    signal.throwIfAborted();
    const row=(target.kind==='calendar'?calendar:note).safeParse(raw);
    if(!row.success)return deny();
    return row.data;
  };
  const before=await read();
  if(before.operations.length>=256||before.operations.includes(turn))return deny();
  const after=structuredClone(before);
  after.operations.push(turn);
  let receipt,confirmation;
  if(target.kind==='calendar'&&'event' in after){
    if(pilot.requireEmpty&&after.count!==0)return deny();
    if(after.event||after.utcOffsetMinutes!==target.utcOffsetMinutes||args.utcOffsetMinutes!==target.utcOffsetMinutes)return deny();
    after.event={id:turn,role:target.role,title:String(args.title),date:String(args.date),time:String(args.time),note:'',repeat:'never'};
    after.count++;
    receipt={status:'ok',eventId:turn};
    confirmation={eventId:turn,utcOffsetMinutes:target.utcOffsetMinutes};
  }else if(target.kind==='append'&&'body' in after){
    if(after.id!==target.id||after.updatedAt!==target.updatedAt||
      hash([after.id,after.updatedAt,after.title,after.body])!==target.digest)return deny();
    after.body+='\n'+String(args.text);
    if(after.body.length>20000||after.updatedAt>=Number.MAX_SAFE_INTEGER)return deny();
    after.updatedAt=Math.max(Date.now(),after.updatedAt+1);
    receipt={status:'ok',noteId:after.id,updatedAt:after.updatedAt};
    confirmation={noteId:target.id,updatedAt:target.updatedAt,next:after.updatedAt};
  }else return deny();
  return {digest:hash(before),confirmation,
    async verify(){if(!isDeepStrictEqual(before,await read()))return deny();},
    async verifyEffect(value:unknown){
      if(!isDeepStrictEqual(receipt,value)||!isDeepStrictEqual(after,await read()))return fail(409,'tool_result_invalid');
    }
  };
}

// Only the bound host can request a status check. A missing record is never permission to resend.
export async function checkCalendarCommit(pilot:LocalWrite,turn:string,binding:string,
  event:Extract<import('./agent-task.ts').TaskPilot,{kind:'calendar'}>['event'],signal:AbortSignal){
  const target=archiveTargets.parse(pilot.target);
  if(target.kind!=='calendar'||target.utcOffsetMinutes!==event.utcOffsetMinutes)return false;
  let evidence:unknown;
  try{evidence=await pilot.read(target.role,binding,signal,turn);}
  catch{signal.throwIfAborted();return false;}
  const snapshot=calendar.safeParse(evidence);
  signal.throwIfAborted();
  if(!snapshot.success)return false;
  const row=snapshot.data;
  return row.count>0&&row.role===target.role&&row.operations.filter(key=>key===turn).length===1&&
    isDeepStrictEqual(row.event,{id:turn,role:target.role,title:event.title,date:event.date,time:event.time,note:'',repeat:'never'});
}

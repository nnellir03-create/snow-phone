import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';

export const writeRole='synthetic-f3-write';
export const localActions=['bubble','create','add','replace'] as const;
export type LocalAction=typeof localActions[number];
export type LocalWrite={action:LocalAction;read:(role:string,bindingId:string,signal:AbortSignal)=>Promise<unknown>};
export const writeTool=(action:LocalAction)=>action==='bubble'?'leave_reading_bubble':'manage_shared_music';
const id=z.string().min(1).max(128).refine(s=>!!s.trim());
const title=z.string().min(1).max(60);
const track=z.strictObject({id,title,artist:z.string().max(60)});
const tracks=(max:number)=>z.array(track).max(max).refine(items=>new Set(items.map(t=>t.id)).size===items.length);
const position=z.int().nonnegative();
const book=z.strictObject({role:z.literal(writeRole),bookId:id,title,anchor:position,
  discussion:z.array(z.strictObject({operation:id,anchor:position,answer:z.string().min(1).max(160)})).max(64)});
const music=z.strictObject({role:z.literal(writeRole),index:position,queue:tracks(50),
  playlist:z.strictObject({title,tracks:tracks(50)}).nullable()});
const denied=()=>fail(409,'tool_confirmation_stale');

export async function prepareWrite(pilot:LocalWrite,role:string,bindingId:string,turnId:string,
  args:Record<string,unknown>,signal:AbortSignal){
  if(role!==writeRole)return denied();
  const read=async()=>{
    signal.throwIfAborted();
    const value=await pilot.read(role,bindingId,signal);
    signal.throwIfAborted();
    const checked=(pilot.action==='bubble'?book:music).safeParse(value);
    if(!checked.success)return denied();
    return checked.data;
  };
  const before=await read();
  const digest=createHash('sha256').update(JSON.stringify(before)).digest('hex');
  const after=structuredClone(before);
  let receipt:Record<string,unknown>;
  if('bookId' in after){
    const operation='char-bubble:'+turnId;
    if(after.discussion.length>=64||after.discussion.some(row=>row.operation===operation))return denied();
    after.discussion.push({operation,anchor:after.anchor,answer:String(args.text).trim()});
    receipt={status:'ok',title:after.title};
  }else{
    if(args.action!==pilot.action)return denied();
    if(args.action==='create'){
      if(after.playlist)return denied();
      after.playlist={title:String(args.title).trim(),tracks:[]};
    }else{
      const selected=after.queue[Number(args.queueIndex??after.index)];
      if(!after.playlist||!selected)return denied();
      const list=after.playlist.tracks;
      if(list.some(t=>t.id===selected.id||(t.title===selected.title&&t.artist===selected.artist)))return denied();
      if(args.action==='add'){
        if(list.length>=50)return denied();
        list.push(selected);
      }else{
        const index=Number(args.playlistIndex);
        if(!list[index])return denied();
        list[index]=selected;
      }
    }
    receipt={status:'ok',title:after.playlist.title,count:after.playlist.tracks.length};
  }
  return {digest,
    async verify(){if(!isDeepStrictEqual(before,await read()))return denied();},
    async verifyEffect(value:unknown){
      if(!isDeepStrictEqual(receipt,value)||!isDeepStrictEqual(after,await read()))return fail(409,'tool_result_invalid');
    }
  };
}

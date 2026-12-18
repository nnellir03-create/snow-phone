import {prepareGarden,type GardenTarget} from './garden-write.ts';
import {archiveAction,prepareArchive,type ArchiveTarget} from './archive-write.ts';
import {prepareSensitive,sensitive,sensitiveActions} from './sensitive-write.ts';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';

export const writeRole='synthetic-f3-write';
export const localActions=['care','calendar','append','bubble','create','add','replace','like','follow','configure_feed','next','previous',...sensitiveActions] as const;
export type LocalAction=typeof localActions[number];
export type LocalWrite={requireEmpty?:boolean;garden?:GardenTarget;target?:ArchiveTarget;action:LocalAction;generation?:import('./app-tool-usage.ts').Generation;player?:TrialPlayer;read:(role:string,bindingId:string,signal:AbortSignal,turn?:string)=>Promise<unknown>};
export const writeTool=(action:LocalAction)=>action==='care'?'tend_shared_plant':action==='calendar'?'create_calendar_event':action==='append'?'append_shared_note':action==='bubble'?'leave_reading_bubble':
  action==='gift'?'give_user_simulated_money':sensitive(action)||['like','follow','configure_feed'].includes(action)?'use_x_forum':'manage_shared_music';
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

const forum=z.strictObject({role:z.literal(writeRole),
  posts:z.array(z.strictObject({id,author:id.refine(s=>!s.startsWith('char:')),text:z.string().max(500)}))
    .max(32).refine(rows=>new Set(rows.map(row=>row.id)).size===rows.length),
  preferences:z.strictObject({posts:position,comments:position,countries:z.array(id).max(8)}).nullable(),
  likes:z.array(id).max(64),following:z.array(id).max(64),operations:z.array(z.string().max(512)).max(128)});

export const playback=(action?:LocalAction)=>action==='next'||action==='previous';

// An isolated, finite simulation. No device, audio source or transport is reachable.
export class TrialPlayer{
  #titles=['First','Second','Third'];
  #turns=new Set<string>();
  #index=0;
  constructor(private readonly playing:boolean){}
  snapshot(){return {role:writeRole,index:this.#index,playing:this.playing,revision:this.#turns.size,title:this.#titles[this.#index]!};}
  prepare(action:LocalAction,turn:string,signal:AbortSignal){
    const before=this.snapshot();
    const index=(before.index+(action==='next'?1:2))%3;
    const expected={...before,index,revision:before.revision+1,title:this.#titles[index]!};
    const check=()=>{
      signal.throwIfAborted();
      if(!playback(action)||this.#turns.has(turn)||this.#turns.size>=128||!isDeepStrictEqual(before,this.snapshot()))return denied();
    };
    check();
    return {digest:createHash('sha256').update(JSON.stringify(before)).digest('hex'),
      async verify(){check();},
      async verifyEffect(_value:unknown){return denied();},
      move:()=>{
        check();
        this.#turns.add(turn);
        this.#index=index;
        if(!isDeepStrictEqual(this.snapshot(),expected))return fail(409,'tool_result_invalid');
        return {status:'ok',title:expected.title,playing:expected.playing};
      }};
  }
}

export async function prepareWrite(pilot:LocalWrite,role:string,bindingId:string,turnId:string,
  args:Record<string,unknown>,signal:AbortSignal){
  if(role!==writeRole)return denied();
  if(pilot.action==='care')return prepareGarden(pilot,bindingId,turnId,args,signal);
  if(archiveAction(pilot.action))return prepareArchive(pilot,bindingId,turnId,args,signal);
  if(sensitive(pilot.action))return prepareSensitive(pilot,role,bindingId,turnId,args,signal);
  if(playback(pilot.action)){
    if(!pilot.player||args.action!==pilot.action)return denied();
    return pilot.player.prepare(pilot.action,turnId,signal);
  }
  const read=async()=>{
    signal.throwIfAborted();
    const value=await pilot.read(role,bindingId,signal);
    signal.throwIfAborted();
    const checked=(pilot.action==='bubble'?book:writeTool(pilot.action)==='use_x_forum'?forum:music).safeParse(value);
    if(!checked.success)return denied();
    return checked.data;
  };
  const before=await read();
  const digest=createHash('sha256').update(JSON.stringify(before)).digest('hex');
  const after=structuredClone(before);
  let receipt:Record<string,unknown>;
  if('operations' in after){
    const op=turnId+'|'+JSON.stringify(Object.fromEntries(Object.entries(args).sort(([a],[b])=>a.localeCompare(b))));
    if(args.action!==pilot.action||after.operations.length>=128||after.operations.some(key=>key.startsWith(turnId+'|')))return denied();
    if(args.action==='configure_feed'){
      const countries=[...new Set(args.countries as string[])];
      if(countries.some(code=>!'CN KR JP GB US BR FR NG IN MX DE AU TH AR TR ID KE ES VN CA ZA IT SG PL AE NZ'.split(' ').includes(code)))return denied();
      after.preferences={posts:Number(args.posts),comments:Number(args.comments),countries};
    }else{
      const like=args.action==='like',key=String(like?args.postId:args.authorId);
      const list=like?after.likes:after.following;
      if(!/^[a-zA-Z0-9_-]{1,96}$/.test(key)||Object.hasOwn(Object.prototype,key)||
        !after.posts.some(p=>(like?p.id:p.author)===key)||list.includes(key)===args.enabled)return denied();
      if(args.enabled){
        if(list.length>=64)return denied();
        list.push(key);
        list.sort();
      }else list.splice(list.indexOf(key),1);
    }
    after.operations.push(op);
    receipt={status:'ok'};
  }else if('bookId' in after){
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

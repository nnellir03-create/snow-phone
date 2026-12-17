import type {Generated} from './app-tool-usage.ts';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as same} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import type {LocalWrite} from './local-write.ts';

export const sensitiveActions=['gift','refresh','publish','reply','share','repost','vote','profile','delete_own'] as const;
export const sensitive=(action?:string)=>sensitiveActions.some(item=>item===action);
const key=z.string().regex(/^[A-Za-z0-9_-]{1,96}$/).refine(k=>!Object.hasOwn(Object.prototype,k));
const role=z.literal('synthetic-f3-write');
const actor='char:synthetic-f3-write';
const stamp=z.int().positive();
const amount=z.int().min(1).max(100000);
const wallet=z.strictObject({role,recipient:z.literal('user'),month:z.int(),
  ledger:z.array(z.strictObject({id:z.string().max(160),cents:z.int(),at:stamp})).max(128),
  transfers:z.array(z.strictObject({id:z.string().max(150),cents:amount,note:z.string().max(48),at:stamp})).max(128)});
const forum=z.strictObject({role,
  generation:z.strictObject({images:z.boolean(),countries:z.array(z.string().regex(/^[A-Z]{2}$/)).max(8),
    language:z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/).optional()}).optional(),
  posts:z.array(z.strictObject({id:key,author:z.string().min(1).max(96).refine(a=>!a.startsWith('char:')||a===actor),
    text:z.string().max(500),parent:key.nullable(),options:z.array(z.string().min(1).max(50)).max(4),userVoted:z.boolean().optional(),
    image:z.string().max(3100).optional(),person:z.strictObject({name:z.string().max(32),handle:key,
      bio:z.string().max(160),translation:z.string().max(500)}).optional()})).max(32),
  protectedIds:z.array(key).max(32),reposts:z.array(key).max(64),votes:z.array(z.tuple([key,z.int().min(0).max(3)])).max(64),
  profile:z.strictObject({name:z.string().max(30),bio:z.string().max(80),handle:z.string().max(24)}),
  shares:z.array(z.strictObject({id:z.uuid(),post:key,text:z.string().max(55)})).max(64),
  operations:z.array(z.tuple([z.string().max(2048),z.string().max(96)])).max(128)});
const reject=():never=>fail(409,'tool_confirmation_stale');
const invalid=():never=>fail(409,'tool_result_invalid');
const unique=(ids:string[])=>new Set(ids).size===ids.length;
const ok={status:'ok'};

export async function prepareSensitive(pilot:LocalWrite,roleId:string,binding:string,turn:string,
  args:Record<string,unknown>,signal:AbortSignal){
  const action=pilot.action;
  const read=async()=>{
    signal.throwIfAborted();
    const raw=await pilot.read(roleId,binding,signal);
    signal.throwIfAborted();
    const parsed=(action==='gift'?wallet:forum).safeParse(raw);
    if(!parsed.success)return reject();
    return parsed.data;
  };
  const before=await read();
  const expected=structuredClone(before);
  let child:Generated|undefined;
  const requiresChild=action==='refresh'||args.imageDescription!==undefined;
  const settings='posts' in before?before.generation:undefined;
  if(requiresChild&&(!pilot.generation||!settings||action!=='refresh'&&!settings.images))return reject();
  let check:(value:unknown,current:typeof before)=>void;
  if('ledger' in expected){
    const id='char-gift:'+roleId+':'+turn;
    const entry='transfer:'+id;
    if(expected.ledger.length>=128||expected.transfers.length>=128||
      expected.ledger.some(e=>e.id===entry)||expected.transfers.some(m=>m.id===id))return reject();
    const cents=Number(args.cents),note=String(args.note??'').trim();
    check=(value,current)=>{
      if(!('ledger' in current)||!same(value,{...ok,cents}))return invalid();
      const at=current.ledger.at(-1)?.at;
      if(!at||!same(current,{...expected,ledger:[...expected.ledger,{id:entry,cents,at}],
        transfers:[...expected.transfers,{id,cents,note,at}]}))return invalid();
    };
  }else{
    const data=expected;
    const op=turn+'|'+JSON.stringify(Object.fromEntries(Object.entries(args).sort(([a],[b])=>a.localeCompare(b))));
    if(action!==args.action||data.operations.length>=128||data.operations.some(([k])=>k.startsWith(turn+'|'))||
      !unique(data.posts.map(p=>p.id)))return reject();
    const post=data.posts.find(p=>p.id===args.postId);
    if(args.postId!==undefined&&!post)return reject();
    const text=String(args.text??'').trim();
    switch(action){
      case 'refresh':
        if(data.posts.length>=32)return reject();
        break;
      case 'publish':case 'reply':
        if(post?.parent||!text||data.posts.length>=32||Object.keys(args).some(k=>!['action','text','postId','imageDescription'].includes(k)))return reject();
        break;
      case 'profile':{
        const handle=String(args.handle??data.profile.handle).toLowerCase();
        data.profile={name:String(args.name).trim(),bio:String(args.bio).trim(),handle};
        break;
      }
      case 'repost':
        if(!post||data.reposts.includes(post.id)===args.enabled)return reject();
        if(args.enabled){if(data.reposts.length>=64)return reject();data.reposts.push(post.id);data.reposts.sort();}
        else data.reposts.splice(data.reposts.indexOf(post.id),1);
        break;
      case 'vote':
        if(!post||!post.options[Number(args.option)]||data.votes.length>=64||data.votes.some(([id])=>id===post.id))return reject();
        data.votes.push([post.id,Number(args.option)]);
        data.votes.sort(([a],[b])=>a.localeCompare(b));
        break;
      case 'delete_own':
        if(!post||post.author!==actor||post.userVoted!==false||data.protectedIds.includes(post.id)||data.posts.some(p=>p.parent===post.id))return reject();
        data.posts.splice(data.posts.indexOf(post),1);
        break;
      case 'share':
        if(!post||data.shares.length>=64)return reject();
        break;
      default:return reject();
    }
    const creates=['publish','reply','share'].includes(action);
    check=(value,current)=>{
      if(requiresChild&&!child)return invalid();
      if(action==='refresh'){
        if(!child||!('post' in child)||!('posts' in current))return invalid();
        const first=current.posts[0],row=child.post;
        if(!first||!z.uuid().safeParse(first.id).success||!z.uuid().safeParse(first.author).success||
          data.posts.some(p=>p.id===first.id||p.author===first.author))return invalid();
        const {id,author}=first;
        const prefix=row.handle.toLowerCase(),handle=first.person?.handle;
        if(!handle||!(handle===prefix||handle.startsWith(prefix+'_')&&/^\d+$/.test(handle.slice(prefix.length+1))))return invalid();
        const next=structuredClone(data);
        next.posts.unshift({id,author,text:row.text,parent:null,options:[],person:{name:row.name,handle,
          bio:row.bio,translation:row.translation?.trim()??''}});
        next.operations.push([op,'']);
        const summary={id,authorId:author,text:row.text.slice(0,55).replace(/[\uD800-\uDBFF]$/u,'')};
        if(!same(current,next)||!same(value,{status:'ok',posts:[summary]}))return invalid();
        return;
      }
      const id=creates?z.uuid().safeParse((value as {id?:unknown})?.id).data:'';
      if(id===undefined||!same(value,id?{...ok,id}:ok)||data.posts.some(p=>p.id===id)||data.shares.some(s=>s.id===id))return invalid();
      const next=structuredClone(data);
      next.operations.push([op,id]);
      if(action==='publish'||action==='reply')next.posts.unshift({id,author:actor,text,parent:post?.id??null,options:[],
        ...(child&&'image' in child&&child.image?{image:child.image}:{})});
      if(action==='share'&&post)next.shares.push({id,post:post.id,text:post.text.trim().slice(0,55).replace(/[\uD800-\uDBFF]$/u,'')});
      if(!same(current,next))return invalid();
    };
  }
  return {settings,attach(value:Generated){if(child||!requiresChild)return reject();child=value;},
    digest:createHash('sha256').update(JSON.stringify(before)).digest('hex'),
    async verify(){if(!same(before,await read()))return reject();},
    async verifyEffect(value:unknown){check(value,await read());}};
}

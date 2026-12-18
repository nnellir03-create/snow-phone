import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';

export const noteRole='synthetic-f3-notes';
export type NotePilot={engine:'legacy'|'sdk';scope:(role:string,bindingId:string)=>unknown};
const share=z.strictObject({
  role:z.literal(noteRole),revision:z.int().positive(),
  notes:z.array(z.strictObject({
    id:z.string().min(1).max(128).refine(id=>!!id.trim()&&id!=='legacy-note'),
    updatedAt:z.int().positive(),title:z.string().max(120),body:z.string().min(1).max(20000)
  })).min(1).max(32)
});
const clip=(text:string,n:number)=>text.trim().slice(0,n).replace(/[\uD800-\uDBFF]$/u,'');

// The isolated host supplies only explicitly selected synthetic versions, in display order.
export function noteScope(pilot:NotePilot,role:string,bindingId:string){
  const denied=()=>fail(403,'app_tool_permission_denied');
  if(role!==noteRole)return denied();
  const read=()=>{
    try{return pilot.scope(role,bindingId);}catch{return denied();}
  };
  const parsed=share.safeParse(read());
  if(!parsed.success)return denied();
  const snapshot=parsed.data;
  const {notes}=snapshot;
  if(new Set(notes.map(n=>n.id)).size!==notes.length)return denied();
  const versions=notes.map(({id,updatedAt,title,body})=>({id,updatedAt,
    digest:createHash('sha256').update(JSON.stringify([id,updatedAt,title,body])).digest('hex')}));
  function verify(){
    if(!isDeepStrictEqual(snapshot,read()))return denied();
  }
  function matches(args:Record<string,unknown>,value:unknown){
    const query=String(args.query??'').trim().toLowerCase();
    const filtered=notes.filter(n=>n.title.toLowerCase().includes(query)||n.body.toLowerCase().includes(query));
    if(args.index===undefined)return isDeepStrictEqual(value,{notes:filtered.slice(0,2).map(n=>({
      title:clip(n.title,36),excerpt:clip(n.body,60)
    }))});
    const selected=filtered[Number(args.index)];
    if(!selected)return isDeepStrictEqual(value,{notes:[]});
    const start=Number(args.offset??0),end=start+80,body=Array.from(selected.body);
    return isDeepStrictEqual(value,{notes:[{title:clip(selected.title,36),excerpt:body.slice(start,end).join(''),
      ...(end<body.length?{nextOffset:end}:{})}]});
  }
  return {versions,verify,matches};
}

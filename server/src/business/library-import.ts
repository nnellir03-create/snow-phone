import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {MediaFiles,bookMime,maxMediaBytes,mediaMime,type MediaObject} from './media-files.ts';
import {record,validId} from './conversation-import.ts';
import type {Profile,ImportRow} from './profile-repository.ts';

const require=createRequire(import.meta.url);
const codec=require('../../../storage/snapshot.js') as {encode(value:unknown):unknown;decode(value:unknown):unknown};
export const encodeRecord=(value:unknown)=>JSON.stringify(codec.encode(value));
export const decodeRecord=(value:string)=>codec.decode(JSON.parse(value)) as Profile;
export const fingerprint=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export type Slot={path:string[];value:unknown};
export type MediaCandidate={file:MediaObject|null;reason?:string};
export type BookPlan={id:string;payload:Profile;body:MediaObject;length:number;progress:Profile;role:string|null;discussion:unknown[]};
export type LibraryImport={books:BookPlan[];archives:Profile[];annotations:{key:string;role:string;notes:unknown[]}[];media:Map<string,MediaCandidate>;
  issues:{path:string;code:string;value:unknown}[];summary:object};

const fields=new Set(['avatar','references','photo','image','cover','recording','generatedVoice','base64','imageData','picture','audio','photos','images']);
export function mediaSlots(value:unknown):Slot[]{
  const slots:Slot[]=[];
  const walk=(node:unknown,path:string[],eligible:boolean)=>{
    if(typeof node==='string'&&eligible&&/^(data:|blob:|https?:)/i.test(node)&&!Array.isArray(node)){
      slots.push({path,value:node});return;
    }
    if(record(node)&&eligible&&typeof node.mime==='string'&&typeof node.base64==='string'){
      slots.push({path,value:node});return;
    }
    if(Array.isArray(node)){
      node.forEach((item,index)=>walk(item,[...path,String(index)],eligible));
    }else if(record(node)){
      for(const [key,item] of Object.entries(node)){
        if(key==='text'||key==='raw'||key==='body')continue;
        walk(item,[...path,key],fields.has(key)||key==='output');
      }
    }
  };
  walk(value,[],false);
  return slots;
}

function inline(value:unknown){
  if(record(value)&&typeof value.mime==='string'&&typeof value.base64==='string')
    return {mime:mediaMime(value.mime),base64:value.base64};
  if(typeof value==='string'){
    const match=/^data:([^,]+);base64,([\s\S]*)$/i.exec(value);
    if(match)return {mime:mediaMime(match[1]),base64:match[2]};
  }
}
export async function prepareCandidate(files:MediaFiles,value:unknown):Promise<MediaCandidate>{
  const input=inline(value);
  if(!input)return {file:null,reason:typeof value==='string'&&value.startsWith('blob:')?'temporary_reference':'external_or_unsupported_reference'};
  try{
    if(input.base64.length>Math.ceil(maxMediaBytes/3)*4)return {file:null,reason:'size_invalid'};
    if(input.base64.length%4===1||!/^[A-Za-z0-9+/]+={0,2}$/.test(input.base64))
      return {file:null,reason:'encoding_invalid'};
    const bytes=Buffer.from(input.base64,'base64');
    if(bytes.toString('base64').replace(/=+$/,'')!==input.base64.replace(/=+$/,''))return {file:null,reason:'encoding_invalid'};
    return {file:await files.publishBytes(bytes,input.mime)};
  }catch(error){
    if((error as {status?:number}).status===400||(error as {status?:number}).status===413)
      return {file:null,reason:'type_or_size_invalid'};
    throw error;
  }
}
export function validAnchor(anchor:unknown,length:number){
  return anchor===undefined||(Number.isSafeInteger(anchor)&&Number(anchor)>=0&&Number(anchor)<=length);
}

export async function prepareLibrary(files:MediaFiles,data:Profile,records:unknown[],profiles:ImportRow[]):Promise<LibraryImport>{
  const issues:LibraryImport['issues']=[];
  const books:BookPlan[]=[];
  const archives:Profile[]=[];
  const progress=new Map<string,Profile>();
  const base:Profile[]=[];
  const roleIds=new Set(profiles.filter(row=>row.row.kind==='char').map(row=>row.row.id));
  for(const item of records){
    if(!record(item)||!validId(item.id)){issues.push({path:'idb',code:'invalid_idb_record',value:item});continue;}
    if(item.recordType==='model-output')archives.push(item);
    else if(item.id.startsWith('progress:')&&record(item.readingState))progress.set(item.id.slice(9),item);
    else base.push(item);
  }
  for(const item of base){
    const id=String(item.id);
    if(typeof item.text!=='string'||!item.text.length||item.text.length*2>maxMediaBytes){
      issues.push({path:'idb.'+id,code:'invalid_book_body',value:item});continue;
    }
    const {text,...payload}=item;
    const position=progress.get(id);
    progress.delete(id);
    const effective={...Object.fromEntries(['openedAt','anchor','progress','finished','charId','discussion']
      .filter(key=>Object.hasOwn(item,key)).map(key=>[key,item[key]])),...position?.readingState as Profile|undefined};
    const {discussion,...fields}=effective;
    let role:string|null=null;
    if(validId(fields.charId)&&roleIds.has(fields.charId))role=fields.charId;
    else if(fields.charId)issues.push({path:'idb.'+id+'.charId',code:'unresolved_reading_role',value:fields.charId});
    if(!validAnchor(fields.anchor,text.length)){
      issues.push({path:'idb.'+id+'.anchor',code:'invalid_reading_anchor',value:fields.anchor});
      delete fields.anchor;
    }
    if(Array.isArray(payload.chapters))payload.chapters=payload.chapters.filter((chapter,index)=>{
      if(record(chapter)&&chapter.offset!==undefined&&validAnchor(chapter.offset,text.length))return true;
      issues.push({path:'idb.'+id+'.chapters.'+index,code:'invalid_chapter_anchor',value:chapter});
      return false;
    });
    for(const key of ['openedAt','anchor','progress','finished','charId','discussion'])delete payload[key];
    const items=Array.isArray(discussion)?discussion.filter((item,index)=>{
      if(record(item)&&validAnchor(item.anchor,text.length))return true;
      issues.push({path:'idb.'+id+'.discussion.'+index,code:'invalid_discussion_anchor',value:item});
      return false;
    }):[];
    if(discussion!==undefined&&!Array.isArray(discussion))issues.push({path:'idb.'+id+'.discussion',code:'invalid_reading_discussion',value:discussion});
    const body=await files.publishBytes(Buffer.from(text,'utf16le'),bookMime);
    const extras=position?Object.fromEntries(Object.entries(position).filter(([key])=>key!=='id'&&key!=='readingState')):undefined;
    books.push({id,payload:{...payload,...(extras&&Object.keys(extras).length&&{backupProgressFields:extras})},body,length:text.length,
      progress:fields,role,discussion:items});
  }
  for(const item of progress.values())issues.push({path:'idb.'+item.id,code:'orphan_reading_state',value:item});
  const annotations:LibraryImport['annotations']=[];
  if(record(data.bookNotes))for(const [key,notes] of Object.entries(data.bookNotes)){
    let identity:unknown;
    try{identity=JSON.parse(key);}catch{}
    const role=Array.isArray(identity)?identity[0]:undefined;
    if(validId(role)&&roleIds.has(role)&&Array.isArray(notes))annotations.push({key,role,notes});
    else issues.push({path:'bookNotes',code:'unresolved_reading_annotation',value:{key,notes}});
  }
  const media=new Map<string,MediaCandidate>();
  for(const root of [data.user,data.roles,data.messages,data.callHistory,data.posts,data.forum,data.couples,
    data.shopping,data.deliveryOrders,data.inspectedPhones,data.inspectCards,data.generatedDeliveryShops,(record(data.settings)?{stickers:data.settings.stickers,momentsCover:data.settings.momentsCover}:undefined),
    ...books.map(book=>book.payload),...archives]){
    for(const slot of mediaSlots(root)){
      const key=fingerprint(slot.value);
      if(!media.has(key))media.set(key,await prepareCandidate(files,slot.value));
    }
  }
  return {books,archives,annotations,media,issues,summary:{books:books.length,progress:books.length,
    discussions:books.reduce((n,item)=>n+item.discussion.length,0),archives:archives.length,annotations:annotations.length,issues:issues.length}};
}

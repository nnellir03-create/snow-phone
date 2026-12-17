import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';

export const roleReads=['read_relationship_date','read_shared_reading_position','read_character_diary','read_visible_moments'] as const;
export type RoleRead={name:typeof roleReads[number];role:string;scope:(role:string,binding:string)=>unknown};
export const trialRole=(role:string)=>/^synthetic-f3-reader-[ab]$/.test(role);
const base={role:z.string(),revision:z.int().positive()};
const diary=z.strictObject({...base,day:z.iso.date(),text:z.string().max(20000).nullable()});

const position=z.strictObject({...base,bookId:z.string().min(1).max(128),openedAt:z.int().positive(),
  anchor:z.int().nonnegative(),chapter:z.string().max(2000).nullable()});
const moments=z.strictObject({...base,texts:z.array(z.string().max(20000).refine(text=>!!text.trim())).max(3)});

// The host pins a single approved date. A missing entry must never start generation.
export function roleScope(host:RoleRead,role:string,binding:string){
  const deny=()=>fail(403,'app_tool_permission_denied');
  if(!trialRole(role)||host.role!==role)return deny();
  const read=()=>{
    try{return host.scope(role,binding);}catch{return deny();}
  };
  if(host.name==='read_relationship_date'){
    const result=z.strictObject({...base,acceptedAt:z.int().positive(),date:z.iso.date().nullable()}).safeParse(read());
    if(!result.success||result.data.role!==role)return deny();
    const snapshot=result.data;
    return {
      verify(){if(!isDeepStrictEqual(snapshot,read()))deny();},
      allows:(args:Record<string,unknown>)=>Object.keys(args).length===0,
      matches:(_args:Record<string,unknown>,value:unknown)=>isDeepStrictEqual(value,{date:snapshot.date})
    };
  }
  if(host.name==='read_shared_reading_position'){
    const result=position.safeParse(read());
    if(!result.success||result.data.role!==role)return deny();
    const snapshot=result.data;
    const {bookId,openedAt,anchor,chapter}=snapshot;
    const expected={anchor,chapter:chapter===null?null:Array.from(chapter).slice(0,64).join('')};
    return {
      pin:{bookId,openedAt,anchor},
      verify(){if(!isDeepStrictEqual(snapshot,read()))deny();},
      allows:(args:Record<string,unknown>)=>Object.keys(args).length===0,
      matches:(_args:Record<string,unknown>,value:unknown)=>isDeepStrictEqual(value,expected)
    };
  }
  if(host.name==='read_visible_moments'){
    // Only already authorized texts in archive order cross the host boundary.
    const result=moments.safeParse(read());
    if(!result.success||result.data.role!==role)return deny();
    const snapshot=result.data;
    const excerpts=snapshot.texts.map(text=>Array.from(text).slice(0,80).join(''));
    return {
      verify(){if(!isDeepStrictEqual(snapshot,read()))deny();},
      allows:(args:Record<string,unknown>)=>Object.keys(args).length===0,
      matches:(_args:Record<string,unknown>,value:unknown)=>isDeepStrictEqual(value,{excerpts})
    };
  }
  const parsed=diary.safeParse(read());
  if(!parsed.success||parsed.data.role!==role)return deny();
  const snapshot=parsed.data;
  const verify=()=>{if(!isDeepStrictEqual(snapshot,read()))deny();};
  const allows=(args:Record<string,unknown>)=>args.day===snapshot.day;
  const matches=(args:Record<string,unknown>,value:unknown)=>allows(args)&&isDeepStrictEqual(value,{
    day:snapshot.day,excerpt:snapshot.text===null?null:Array.from(snapshot.text).slice(0,160).join('')
  });
  return {verify,matches,allows};
}

import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';

export const roleReads=['read_character_diary'] as const;
export type RoleRead={name:typeof roleReads[number];role:string;scope:(role:string,binding:string)=>unknown};
export const trialRole=(role:string)=>/^synthetic-f3-reader-[ab]$/.test(role);
const base={role:z.string(),revision:z.int().positive()};
const diary=z.strictObject({...base,day:z.iso.date(),text:z.string().max(20000).nullable()});

// The host pins a single approved date. A missing entry must never start generation.
export function roleScope(host:RoleRead,role:string,binding:string){
  const deny=()=>fail(403,'app_tool_permission_denied');
  if(!trialRole(role)||host.role!==role)return deny();
  const read=()=>{
    try{return host.scope(role,binding);}catch{return deny();}
  };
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

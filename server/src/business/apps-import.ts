import {record,sequence,validId} from './conversation-import.ts';
import type {ImportRow,Profile} from './profile-repository.ts';

export const appFields=['shopping','generatedDeliveryShops','deliveryNames','inspectedPhones','inspectLikes',
  'inspectCards','inspectSent','note','settings'] as const;
const durableSettings=/^(behavior\d+|toggle\d+|replies\d+|charAuto(Voice|Image)|interval|history|maxReplies|callHistory|stickers|voiceCall|language|reactions|momentsImages|momentsCover|reversePeek)$/;
export type AppPlan={data:Profile;roles:Map<string,string|null>;digest:string};
export function planApps(data:Profile,digest:string,rows:ImportRow[]):AppPlan{
  const roles=new Map<string,string|null>();
  for(const {row,legacyId} of rows){
    if(row.kind!=='char'||legacyId===null)continue;
    const key:unknown=JSON.parse(legacyId);
    if(validId(key))roles.set(key,roles.has(key)?null:row.id);
  }
  return {data,roles,digest};
}
const transientTrack=new Set(['streamUrl','hotComments','cookie','token','authorization','audio']);
const sensitiveTrackParams=/token|signature|secret|key|auth|cookie|session|expire|credential/i;
function durableSource(source:unknown){
  if(typeof source!=='string')return false;
  if(source==='')return true;
  try{
    const url=new URL(source);
    return url.protocol==='https:'&&!url.username&&!url.password&&!url.hash&&
      ![...url.searchParams.keys()].some(key=>sensitiveTrackParams.test(key));
  }catch{return false;}
}
export const trackSnapshot=(profile:Profile,imported=false)=>Object.fromEntries(Object.entries(profile)
  .filter(([key,value])=>!transientTrack.has(key)&&
    (key==='url'?imported&&durableSource(value):imported||!['lyrics','comments'].includes(key))));
export const roleValue=(roles:AppPlan['roles'],id:unknown)=>validId(id)?roles.get(id)??null:null;
export function appSnapshot(key:string,value:unknown){
  if(key==='settings'&&record(value))return Object.fromEntries(Object.entries(value).filter(([key])=>durableSettings.test(key)));
  if(key==='shopping'&&record(value)){const result={...value};delete result.orders;return result;}
  return value;
}
export function ordered(items:unknown[],digest:string,scope:string){
  const id=sequence(items,digest,scope);
  return items.flatMap((item,ordinal)=>record(item)?[id(item,ordinal)]:[]);
}

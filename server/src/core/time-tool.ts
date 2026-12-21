import {z} from 'zod';
import {fail} from '../contracts.ts';

const empty=z.strictObject({});
export const localTimeToolV1={
  name:'get_local_time',
  description:'Read the user’s local date, weekday, time and UTC offset at the start of this turn. Use the result only when relevant. It does not establish the user’s location.',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  validateArguments:(value:unknown)=>empty.safeParse(value).success
};

type Sample={localDate:string;localTime:string;weekday:string;utcOffsetMinutes:number;timeZone?:string;capturedAt:string};
export function timeReader(sample:Sample,allowed:()=>boolean){
  const verify=()=>{if(!allowed())return fail(403,'time_access_revoked')};
  return {verify,read(){verify();return sample}};
}

// Proactive turns have a browser zone but no message-time sample. Use a single
// instant for every field, including across midnight and daylight-saving changes.
export function outreachTime(at:number,timeZone:string,allowed:()=>boolean){
  const fmt=new Intl.DateTimeFormat('en-GB',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',
    weekday:'long',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const fields=Object.fromEntries(fmt.formatToParts(at).map(p=>[p.type,p.value]));
  const localDate=[fields.year,fields.month,fields.day].join('-'),localTime=fields.hour+':'+fields.minute;
  const utcOffsetMinutes=Date.parse(localDate+'T'+localTime+'Z')/60000-Math.floor(at/60000);
  return timeReader({timeZone,localDate,localTime,weekday:fields.weekday,utcOffsetMinutes,capturedAt:new Date(at).toISOString()},allowed);
}

import {z} from 'zod';
import {dailyToolPromptsV1 as prompt} from '../prompts.ts';
import type {DailyKind} from './daily-input.ts';

const input=z.strictObject({day:z.iso.date().describe(prompt.day)});
const output=z.strictObject({status:z.enum(['saved','unavailable']),day:z.iso.date()});
export const dailyTools=[
  {name:'generate_character_schedule',kind:'schedule',pack:'activity',permission:'character.schedule.read',
    risk:3,description:prompt.schedule,input,output},
  {name:'generate_character_diary',kind:'diary',pack:'diary',permission:'character.schedule.read',
    risk:3,description:prompt.diary,input,output}
] as const;
export const dailyKind=(name:string)=>dailyTools.find(tool=>tool.name===name)?.kind;
export function dailyDefinitions(targets:Record<DailyKind,string[]>,staged=false){
  return dailyTools.flatMap(({name,kind,description})=>{
    const dates=targets[kind];
    if(!dates.length)return [];
    const schema=z.strictObject({day:z.enum(dates).describe(prompt.day)});
    const {$schema,...inputSchema}=z.toJSONSchema(schema,{io:'input'});
    return [{name,description:description+(staged?prompt.staged:''),inputSchema,
      validateArguments:(args:unknown)=>schema.safeParse(args).success}];
  });
}

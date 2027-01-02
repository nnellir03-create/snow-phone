import {z} from 'zod';
import {dailyToolPromptsV1 as prompt,singleDailyV1} from '../prompts.ts';
import {validSchedule,type DailyKind} from '../app-schemas.ts';

const input=z.strictObject({day:z.iso.date().describe(prompt.day)});
const output=z.strictObject({status:z.enum(['saved','unavailable']),day:z.iso.date()});
export const dailyTools=[
  {name:'generate_character_schedule',kind:'schedule',pack:'activity',permission:'character.schedule.read',
    risk:3,description:prompt.schedule,input,output},
  {name:'generate_character_diary',kind:'diary',pack:'diary',permission:'character.schedule.read',
    risk:3,description:prompt.diary,input,output}
] as const;
export const dailyKind=(name:string)=>dailyTools.find(tool=>tool.name===name)?.kind;

const content=(max:number)=>z.string().min(1).max(max).refine(text=>!!text.trim());
const dailyText=content(1800);
const refresh=z.strictObject({action:z.literal('refresh'),post:z.strictObject({
  name:content(32),handle:z.string().regex(/^[A-Za-z0-9_]{1,15}$/),text:content(1000)
})});
// The original date, action and grant checks still apply to every inline write.
// Reject unknown fields instead of projecting them away along with the content.
export function inlineBaseArguments(name:string,args:Record<string,unknown>){
  const kind=dailyKind(name);
  if(kind){
    const {text,...base}=args;
    if(!dailyText.safeParse(text).success||kind==='schedule'&&!validSchedule(String(text)))return;
    return base;
  }
  if(name==='use_x_forum'&&args.action==='refresh'){
    if(!refresh.safeParse(args).success)return;
    return {action:'refresh'};
  }
  return args;
}

type Definition={name:string;description:string;inputSchema:object;validateArguments:(value:unknown)=>boolean};
type Schema={properties?:{action?:{const?:string;enum?:string[]};text?:object};required?:string[];anyOf?:Schema[];oneOf?:Schema[]};
export function singleDailyTool<T extends Definition>(tool:T,enabled:boolean):T|undefined{
  const kind=dailyKind(tool.name);
  if(!kind&&tool.name!=='use_x_forum')return tool;
  let description=tool.description;
  const inputSchema=structuredClone(tool.inputSchema) as Schema;
  if(kind){
    if(!enabled||!inputSchema.properties)return;
    const {$schema,...text}=z.toJSONSchema(dailyText,{io:'input'});
    inputSchema.properties.text=text;
    (inputSchema.required??=[]).push('text');
    description=singleDailyV1[kind];
  }else{
    const branches=inputSchema.anyOf??inputSchema.oneOf??[inputSchema];
    const index=branches.findIndex(({properties})=>properties?.action?.const==='refresh'||properties?.action?.enum?.includes('refresh'));
    if(index<0)return tool;
    const field=branches[index]!.properties!.action!;
    const rest=field.enum?.filter(action=>action!=='refresh');
    if(rest?.length)field.enum=rest;
    else branches.splice(index,1);
    if(enabled){
      const {$schema,...post}=z.toJSONSchema(refresh,{io:'input'});
      if(!branches.length)Object.assign(inputSchema,post);
      else branches.push(post as Schema);
    }else if(!branches.length)return;
    description='Use only the offered actions and visible identifiers on the local fictional forum. Never disclose private details.'+
      (enabled?' '+singleDailyV1.refresh:'');
  }
  return {...tool,inputSchema,description,validateArguments(value:unknown){
    if(!value||typeof value!=='object'||Array.isArray(value))return false;
    const args=value as Record<string,unknown>;
    if(!enabled&&args.action==='refresh')return false;
    const base=inlineBaseArguments(tool.name,args);
    return !!base&&tool.validateArguments(base);
  }};
}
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

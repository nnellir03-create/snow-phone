import {z} from 'zod';
import type {DailyKind} from './daily-input.ts';

export const dailyTask=z.strictObject({
  role:z.string().min(1).max(128),kind:z.enum(['diary','schedule']),time:z.int(),
  day:z.iso.date().optional(),zone:z.string().min(1).max(80).optional(),
  manual:z.boolean().optional(),mcp:z.boolean().optional(),confirmUnknown:z.boolean().optional(),
  token:z.uuid().optional(),result:z.enum(['saved','failed','unknown','check']).optional()
});
export type Task=z.infer<typeof dailyTask>&{day:string};
export const dailyProof=dailyTask.omit({result:true,confirmUnknown:true}).required({day:true,token:true,zone:true});
export type DailyProof=z.infer<typeof dailyProof>;
export type DailyScope={now:number;zone?:string;mcp:boolean};
export type DailyState='saved'|'disabled'|'no_history'|'missing';
export type DailyAvailability=(role:string,kind:DailyKind,day:string,today:string,regular:string)=>boolean;

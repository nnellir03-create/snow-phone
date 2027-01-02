import {z} from 'zod';
import type {SearchTrace} from './automatic.ts';
import type {Bucket} from './ob.ts';

// Only bounded numbers and closed enums may cross the receipt boundary.
// Positions refer to the original injected array, never to rejected candidates.
const count=z.int().nonnegative();
const channels=z.object({lexical:count,tags:count,semantic:count,links:count});
const part=z.number().nonnegative().optional();
const contribution=z.object({lexical:part,tags:part,semantic:part,links:part,tool:z.literal(true).optional()});
export const turnTrace=z.object({
  reason:z.enum(['included','no_match','timeout','unavailable','privacy','disabled','skipped','count','budget','duplicate','present']),
  diagnostics:z.object({
    policy:z.enum(['off','smart','always']),
    lookup:z.enum(['ok','timeout','unavailable','privacy','disabled','skipped']),
    semantic:z.enum(['ready','partial','timeout','unavailable','disabled','skipped']),
    vectorReason:z.enum(['local_only','budget','count','off','disabled','skipped','privacy','no_topic','empty','strong','unconfigured','unindexed','timeout','failed','always','weak','ambiguous','unresolved','no_match']),
    elapsedMs:count,raw:count,eligible:count,vectorReady:count,hits:channels,adopted:channels,
    filtered:count.default(0),duplicate:count,present:count,budget:count,count,tools:count,regular:count,materials:count,
    toolCalls:count.default(0),toolElapsedMs:count.default(0),toolLimited:count.default(0)
  }),
  contributions:z.array(contribution).max(10)
});
export type TurnTrace=z.infer<typeof turnTrace>;
export type ToolTrace=Pick<TurnTrace['diagnostics'],'toolCalls'|'toolElapsedMs'|'toolLimited'>;
export function traceTurn(policy:SearchTrace['policy'],reason:string,elapsed=0,trace?:SearchTrace,
    used:Bucket[]=[],omitted:string[]=[]):TurnTrace{
  const lookup=reason==='skipped'||reason==='privacy'||reason==='timeout'||reason==='unavailable'||reason==='disabled'?reason:'ok';
  const contributions=used.map(row=>trace?.contributions.get(row.id)??{});
  const adopted={lexical:0,tags:0,semantic:0,links:0};
  for(const item of contributions)for(const key of Object.keys(adopted) as (keyof typeof adopted)[])
    if(item[key])adopted[key]++;
  const skipped=(key:string)=>omitted.filter(reason=>reason===key).length;
  return turnTrace.parse({reason,contributions,diagnostics:{
    policy:trace?.policy??policy,lookup,semantic:trace?.semantic??(lookup==='timeout'?'timeout':'skipped'),
    vectorReason:trace?.reason??(reason==='budget'||reason==='count'?reason:lookup==='unavailable'?'failed':lookup==='ok'?'no_match':lookup),
    elapsedMs:Math.round(elapsed),raw:used.length+omitted.length,eligible:trace?.eligible??0,vectorReady:trace?.vectorReady??0,
    hits:trace?.hits??{...adopted},adopted,filtered:trace?.filtered??0,duplicate:skipped('duplicate'),present:skipped('present'),
    budget:skipped('budget'),count:skipped('count'),tools:0,regular:used.length,materials:0
  }});
}

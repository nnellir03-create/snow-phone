import {contactFields} from './contact-format.ts';
import {z} from 'zod';
import {privateDecision} from '../b1/private-decision.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import {fail} from '../contracts.ts';
import {outreachPromptsV2} from '../prompts.ts';
import {sendContact} from './agent-runtime.ts';
import {AgentBudget} from './agent-resources.ts';
import {amberInvitation,voiceInvitation} from './app-mcp.ts';
import {appReads} from './app-snapshot.ts';
import {dailyKind} from './daily-tools.ts';
import {outreachWorkflowV1 as prompt} from './outreach-workflow-prompts.ts';
import {pluginCatalog} from './plugin-agent.ts';
import {executeWorkflow,matches,workflowCondition} from './private-workflow.ts';
import type {Outreach,SenseReader} from './sense-tool.ts';
import type {timeReader} from './time-tool.ts';
import {canReadAppSnapshot,directAppPackages} from './tool-selection.ts';
import {AgentTurn} from './agent-turn.ts';

export type OutreachHistory=readonly {author:string;text:string}[];
const operation=z.strictObject({name:z.string(),arguments:z.record(z.string(),z.unknown())});
const send=sendContact.extend({...contactFields,heart:z.unknown().optional(),
  invitation:z.enum(['start_voice_call','invite_amber']).optional()
});
// The shared executor validates the condition grammar, references, argument schemas and budget.
// Proactive turns may test only non-content fields. No binding can copy a private record into a write.
const step=operation.extend({id:z.string(),when:z.array(z.looseObject({from:z.string(),path:z.string()})).optional()});
const actionDecision=z.union([send.extend({action:operation}),
  send.extend({workflow:z.strictObject({steps:z.array(step).min(1).max(6)}),onlyIf:workflowCondition.optional()})]);
const fields=new Map<string,string[]>([
  ['get_character_schedule',['status']],
  ['get_calendar_events',['status','truncated']],
  ['get_upcoming_events',['status','truncated']],
  ['get_garden_status',['status','data.care','data.careGoal','data.health']],
  ['get_garden_tasks',['status']]
]);
const save=(name:string)=>name==='create_signed_note'||name==='tend_shared_plant'||!!dailyKind(name);
const invitationTool=(name:string)=>name===voiceInvitation.name||name===amberInvitation.name;
const skip=JSON.stringify({decision:'skip'});

// An idle tick never polls a plugin or requests a live sensor reading. Only the
// last user message can trigger an automatic lookup. A refusal still blocks it.
function context(history:OutreachHistory){
  const last=history.at(-1);
  const input={current:{text:last?.text??''},history:history.slice(0,-1).map(({author,text})=>({role:author,text}))};
  const routes=last?.author==='user'?directAppPackages(input):[];
  const allowed=canReadAppSnapshot(input,['calendar','activity','garden',...routes]);
  return {input,routes,allowed};
}

export async function singleOutreach(request:Parameters<typeof privateDecision>[0],reader:SenseReader|undefined,
  clock:ReturnType<typeof timeReader>|undefined,outreach:Outreach|undefined,history:OutreachHistory){
  const controller=new AbortController();
  const budget=AgentBudget.forOutreach(controller,true);
  const signal=AbortSignal.any([controller.signal,request.signal]);
  const {apps,plugins,voice,bar}=outreach??{};
  const verify=()=>{
    signal.throwIfAborted();
    reader?.verify();clock?.verify();apps?.verify(Date.now());plugins?.verify();
  };

  try{
    verify();
    const time=clock?.read();
    const {input,routes,allowed}=context(history);
    const turn=new AgentTurn(signal,budget,true,undefined,plugins);
    const reads=turn.cache;
    const lookups=allowed&&history.at(-1)?.author==='user'?appReads({input,routes,date:time?.localDate}):[];
    for(const lookup of lookups){
      const call:ToolCall={...lookup,callId:'context:'+reads.size};
      const sensor=reader&&call.name==='get_user_status'&&call.arguments.mode==='latest';
      const app=apps&&fields.has(call.name)&&apps.definitions.find(d=>d.name===call.name&&d.validateArguments(call.arguments));
      if(!sensor&&!app)continue;
      if(!budget.canReadAhead())break;
      verify();
      budget.batch([call]);
      const value=sensor?await reader.read(call.arguments,signal):apps!.read(call);
      budget.result(value);
      reads.remember(call,value);
    }
    const offered=[...(apps?.definitions??[]).filter(t=>save(t.name)||allowed&&fields.has(t.name)),
      ...plugins?.definitions??[],...(voice?[voiceInvitation]:[]),...(bar?[amberInvitation]:[])];
    const actions=offered.map(({name,description,inputSchema})=>({name,description,inputSchema,conditionFields:fields.get(name)}));
    const untrustedPluginData=plugins&&pluginCatalog([{package:'plugins',tools:plugins.definitions.map(t=>t.name)}],plugins.definitions);
    const records=reads.rows();
    const guidance=(records.length||actions.length||untrustedPluginData?outreachPromptsV2.data:'')+(actions.length?prompt.action:'')+
      (actions.some(t=>fields.has(t.name))?prompt.steps+prompt.observe:'')+
      (actions.some(t=>save(t.name))&&actions.some(t=>invitationTool(t.name))?prompt.invitation:'');
    const messages=request.messages?.map(m=>m.role==='system'?{...m,content:m.content+guidance}:m);
    if(time||records.length||actions.length)messages?.push({role:'user',
      content:JSON.stringify({time,records,actions,remainingSteps:budget.remainingTools(),untrustedPluginData})});
    verify();
    const output=await privateDecision({...request,messages,signal,noTools:true,agentBudget:budget});
    verify();
    let parsed:unknown;
    try{parsed=JSON.parse(output)}catch{return fail(502,'invalid_upstream_reply')}
    // Pure skip, text and memory proposals still use their scene's strict parser.
    if(!parsed||typeof parsed!=='object'||!Object.hasOwn(parsed,'action')&&!Object.hasOwn(parsed,'workflow'))return output;
    const result=actionDecision.safeParse(parsed);
    if(!result.success)return fail(502,'invalid_upstream_reply');
    if(outreach?.validateFormat&&!outreach.validateFormat(result.data))return fail(502,'invalid_upstream_reply');
    const {invitation,text}=result.data;
    const plan='action' in result.data?{steps:[{id:'act',...result.data.action}]}:result.data.workflow;
    const gate='onlyIf' in result.data?result.data.onlyIf:undefined;
    if(gate){
      const source=plan.steps.find(s=>s.id===gate.from);
      if(!source||invitation||plan.steps.some(s=>!fields.has(s.name))||
        !fields.get(source.name)?.includes(gate.path)||(gate.op==='exists')!==(gate.value===undefined))
        return fail(400,'invalid_tool_arguments');
    }
    const invite=invitation==='start_voice_call'?voice:invitation==='invite_amber'?bar:undefined;
    const last=plan.steps.at(-1)!;
    if(invitation&&(!save(last.name)||!invite||!offered.some(t=>t.name===invitation&&t.validateArguments({}))))
      return fail(400,'invalid_tool_arguments');
    for(const item of plan.steps){
      if(!offered.some(t=>t.name===item.name&&t.validateArguments(item.arguments)))return fail(400,'invalid_tool_arguments');
      if('when' in item)for(const test of item.when??[]){
        const source=plan.steps.find(s=>s.id===test.from);
        if(!source||!fields.get(source.name)?.includes(test.path))return fail(400,'invalid_tool_arguments');
      }
    }
    const outcome=await executeWorkflow(plan,{
      signal,tools:offered,isRead:name=>fields.has(name),
      planned:call=>turn.request(call),
      remaining:()=>budget.remainingTools()-(invitation?1:0),
      cached:call=>{
        const cached=reads.get(call)?.value;
        if(cached)turn.receipt(call,cached,true);
        return cached;
      },
      available:()=>{
        verify();
        return offered.filter(t=>apps?.available?.(t.name)!==false).map(t=>t.name);
      },
      async run(call){
        verify();
        budget.batch([call]);
        turn.dispatch(call.callId);
        if(plugins?.has(call.name)){
          const [receipt]=await plugins.run([call],signal,budget);
          verify();
          return receipt.value;
        }
        // The invitation is delivered only after all receipts have passed.
        const value=invitationTool(call.name)?{status:'pending_delivery'}:apps!.read(call);
        verify();
        budget.result(value);
        return value;
      },
      verified(call,value){
        turn.receipt(call,value);
        const {name}=call;
        if(fields.has(name))return value.status==='ok'||value.status==='empty';
        if(plugins?.has(name))return value.status==='ok';
        return value.status==='pending_delivery';
      }
    });
    verify();
    // The executor accepts results in plan order and stops at the first unverified step.
    const calls=[...outcome.calls],receipts=[...outcome.results.values()];
    if(outcome.outcome==='success'&&invitation){
      const extra={name:invitation,arguments:{},callId:'invitation'};
      budget.batch([extra]);
      calls.push(extra);
      receipts.push({status:'pending_delivery'});
    }
    request.trace?.select(calls)?.(receipts);
    if(outcome.outcome!=='success'||gate&&!matches(gate,outcome.results))return skip;
    if(last.name===voiceInvitation.name)voice?.();
    else if(last.name===amberInvitation.name)bar?.();
    else invite?.();
    return JSON.stringify({decision:'send',text,heart:result.data.heart,media:result.data.media,stickerIndex:result.data.stickerIndex});
  }finally{budget.close()}
}

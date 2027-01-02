import {diagnosticTool} from '../b1/round-trace.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import {canPrepare,TurnReads} from './workflow-reads.ts';
import {verifiedReply} from './app-replies.ts';
import {isForumRead} from './app-tool-policy.ts';
import type {AgentBudget} from './agent-resources.ts';

type Reason='declined'|'execution_failed'|'permission_revoked'|'state_changed'|'argument_conflict'|'receipt_missing'|'budget_exhausted'|'no_match'|'already_provided'|'page_end'|'cancelled';
type Limit='memory_count'|'memory_budget'|'receipt'|'tool'|'model'|'token';
type Detail={reason?:Reason;limit?:Limit};
type Step=Detail&{tool:string;write:boolean;state:'not_sent'|'unknown'|'completed'|'pending'|'denied'|'failed'};
type Event={step:number;phase:'requested'|'dispatched'|'verified'|'rejected'|'unconfirmed'|'pending'|'stopped'|'cached';elapsedMs:number};
type Call=Pick<ToolCall,'name'|'callId'|'arguments'>;
const limits=new Map<string,Limit>([
  ['memory_count_limit','memory_count'],['memory_budget_limit','memory_budget'],['receipt_limit','receipt'],
  ['agent_tool_limit','tool'],['agent_step_limit','tool'],['agent_model_limit','model'],['tool_round_limit','model'],
  ['agent_token_limit','token'],['agent_summary_budget','token'],['agent_result_limit','receipt'],
  ['tool_result_too_large','receipt'],['tool_results_too_large','receipt']
]);
function detail(code?:string):Detail{
  if(!code)return {};
  const limit=limits.get(code);
  if(limit)return {reason:'budget_exhausted',limit};
  if(code==='page_end')return {reason:'page_end'};
  if(code==='no_results')return {reason:'no_match'};
  if(code==='already_provided')return {reason:'already_provided'};
  if(!code.startsWith('upstream_')&&/permission|forbidden|denied|rejected|access_revoked/.test(code))return {reason:'permission_revoked'};
  if(/stale|state_conflict|source_invalid|reference_invalid|configuration_changed/.test(code))return {reason:'state_changed'};
  if(/invalid_tool_arguments|tool_write_limit|duplicate|tool_not_registered/.test(code))return {reason:'argument_conflict'};
  if(/cancelled|aborted/.test(code))return {reason:'cancelled'};
  if(code==='tool_failed')return {reason:'execution_failed'};
  if(code==='tool_declined')return {reason:'declined'};
  if(/tool_result|tool_timed_out/.test(code))return {reason:'receipt_missing'};
  return {};
}

// A turn owns its grants, cache and operation slots. Persisted operation IDs
// remain in the existing bridge and ledger. Only safe labels leave this object.
export class AgentTurn{
  readonly cache:TurnReads;
  private readonly started=performance.now();
  private readonly slots=new Map<string,number>();
  private readonly steps:Step[]=[];
  private readonly events:Event[]=[];
  constructor(readonly signal:AbortSignal,readonly budget:AgentBudget|undefined,account:boolean,
    private readonly listener?:(event:Readonly<Event>)=>void|Promise<void>,
    private readonly plugins?:{readOnly?:(name:string)=>boolean|undefined}){
    this.cache=new TurnReads(account);
  }
  private emit(index:number,phase:Event['phase']){
    const event={step:index+1,phase,elapsedMs:Math.round(performance.now()-this.started)};
    this.events.push(event);
    try{void Promise.resolve(this.listener?.({...event})).catch(()=>{});}catch{/* No listener can replay a call. */}
  }
  request(call:Call){
    const prior=this.slots.get(call.callId);
    if(prior!==undefined)return prior;
    const i=this.steps.length;
    this.slots.set(call.callId,i);
    this.steps.push({tool:diagnosticTool(call.name),state:'not_sent',
      write:this.plugins?.readOnly?.(call.name)!==true&&!canPrepare(call)&&
        !(call.name==='use_x_forum'&&isForumRead(call.arguments.action))&&
        !['search_shared_music','search_chat_history','finish_private_reply'].includes(call.name)});
    this.emit(i,'requested');
    return i;
  }
  dispatch(id:string){
    const i=this.slots.get(id);
    if(i===undefined||this.steps[i].state!=='not_sent')return;
    this.steps[i].state='unknown';
    this.emit(i,'dispatched');
  }
  denied(id:string){
    const i=this.slots.get(id);
    if(i===undefined||this.steps[i].state!=='not_sent')return;
    Object.assign(this.steps[i],{state:'denied',reason:'permission_revoked'});
    this.emit(i,'rejected');
  }
  failure(id:string,code:string){
    const i=this.slots.get(id);
    if(i===undefined)return;
    const step=this.steps[i];
    if(step.state!=='unknown')return;
    step.reason=detail(code).reason;
    if(code==='tool_declined')step.state='denied';
    else if(code==='tool_state_conflict'||!step.write)step.state='failed';
    this.emit(i,step.state==='unknown'?'unconfirmed':'rejected');
  }
  receipt(call:Call,value:Record<string,unknown>,cached=false){
    const i=this.request(call),step=this.steps[i];
    if(step.state!=='unknown'&&step.state!=='not_sent')return;
    const status=String(value.status);
    const info=detail(String(value.reason??value.status));
    if(['denied','declined','rejected'].includes(status))step.state='denied';
    else if(['failed','error'].includes(status)||info.limit)step.state='failed';
    else if(['pending_delivery','pending_generation','pending_review','ready','pending'].includes(status))step.state='pending';
    else if(step.tool==='plugin'){
      // The local plugin envelope proves only the read. No third-party
      // response can substitute for a durable external write receipt.
      step.state=step.write?'unknown':status==='ok'&&value.untrustedData!==undefined?'completed':'failed';
      if(step.state==='failed')info.reason='execution_failed';
    }else if(step.write?verifiedReply(call.name,call.arguments,value):
      !['unavailable','invalid'].includes(status)||!!info.reason)step.state='completed';
    else step.state='unknown';
    if(step.state==='unknown'&&!info.reason)info.reason='receipt_missing';
    Object.assign(step,info);
    this.emit(i,cached?'cached':step.state==='completed'?'verified':step.state==='pending'?'pending':
      step.state==='unknown'?'unconfirmed':'rejected');
  }
  snapshot(model:'not_sent'|'unknown'|'completed',code?:string){
    const reported=this.steps.find(step=>step.reason&&['declined','state_changed','execution_failed'].includes(step.reason));
    const info=detail(code==='tool_failed'&&reported?undefined:code);
    if(code==='tool_failed'&&reported)info.reason=reported.reason;
    const steps=this.steps.map(step=>({...step}));
    const first=!reported&&steps.length===1&&steps.find(s=>s.state==='not_sent');
    if(first&&info.reason){
      Object.assign(first,info);
      if(info.reason==='permission_revoked')first.state='denied';
    }
    for(const step of steps)if(step.state==='unknown')step.reason??='receipt_missing';
    const partial=steps.some(s=>s.write&&s.state==='completed')&&steps.some(s=>s.write&&s.state!=='completed'&&s.state!=='pending');
    for(const [i,step] of steps.entries()){
      if(this.steps[i].state!=='unknown'&&this.steps[i].state!=='not_sent')continue;
      if(this.events.some(e=>e.step===i+1&&['unconfirmed','rejected','stopped'].includes(e.phase)))continue;
      this.emit(i,step.state==='unknown'?'unconfirmed':step.state==='denied'?'rejected':'stopped');
    }
    return {model,steps,partial,...info,events:this.events.slice()};
  }
}

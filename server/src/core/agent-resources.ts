import {DirectFailure} from '../b1/client.ts';
import {fail,type Usage} from '../contracts.ts';
import type {ToolCall} from '../b1/tool-turns.ts';

export type AgentLimits={
  concurrency?:number; queue?:number; waitMs?:number; stepMs?:number;
  tokens?:number; resultBytes?:number; totalBytes?:number; modelCalls?:number; toolCalls?:number;
};
export const receiptLimits={resultBytes:3584,totalBytes:8192};
const estimate=(bytes:number)=>Math.ceil(bytes/3);
const defaults={concurrency:1,queue:4,waitMs:5000,stepMs:20000,tokens:196608,
  ...receiptLimits,modelCalls:3,toolCalls:6};
type ContactKind='exclusive'|'sense'|'idle'|'garden'|'desktop';
type Pending={role:string;foreground:boolean;start:()=>void;cancel:(error:unknown)=>void};
const limit=(code:string)=>new DirectFailure(code,429);

// One instance per Fastify host. No pages or model arguments can change these limits.
export class AgentGate {
  private readonly roles=new Set<string>();
  private readonly contacts=new Map<string,Map<ContactKind,AbortController>>();
  private readonly waiting:Pending[]=[];
  readonly limits:Readonly<Required<AgentLimits>>;
  constructor(config:AgentLimits={}){
    const limits={...defaults,...config};
    for(const [key,value] of Object.entries(limits)){
      const max=key==='concurrency'?3:key==='queue'?32:defaults[key as keyof AgentLimits];
      if(max===undefined||!Number.isSafeInteger(value)||value<(key==='queue'?0:1)||value>max)
        throw Error('Invalid agent limit');
    }
    this.limits=Object.freeze(limits);
  }
  get counts(){return {active:this.roles.size,queued:this.waiting.length};}
  private busy(role:string){return this.roles.has(role)||this.contacts.has(role);}
  mustWait(role:string){return this.busy(role)||this.roles.size>=this.limits.concurrency;}
  // Idle and sense checks skip busy roles before taking a claim. They already
  // hold a gateway slot and must not block a different role's chat tools.
  async duringContact<T>(role:string,run:(signal:AbortSignal)=>Promise<T>,kind:ContactKind='exclusive'):Promise<T|undefined>{
    const active=this.contacts.get(role)??new Map<ContactKind,AbortController>();
    if(this.roles.has(role)||this.waiting.some(item=>item.role===role)||active.has('exclusive')||
       active.has(kind)||kind==='exclusive'&&active.size)return;
    const contact=new AbortController();
    active.set(kind,contact);
    this.contacts.set(role,active);
    try{return await run(contact.signal);}
    catch(error){
      if(contact.signal.aborted&&error===contact.signal.reason)return;
      throw error;
    }finally{
      active.delete(kind);
      if(!active.size)this.contacts.delete(role);
      this.drain();
    }
  }
  private drain(){
    while(this.roles.size<this.limits.concurrency){
      const ready=this.waiting.find(item=>!this.busy(item.role));
      if(!ready)return;
      ready.start();
    }
  }
  async acquire(role:string,signal:AbortSignal,foreground=true):Promise<()=>void>{
    signal.throwIfAborted();
    if(this.mustWait(role)&&this.waiting.length>=this.limits.queue)
      throw limit('agent_queue_full');
    return new Promise((resolve,reject)=>{
      const expires=performance.now()+this.limits.waitMs;
      const abort=()=>entry.cancel(signal.reason);
      const remove=()=>{
        clearTimeout(timer);
        signal.removeEventListener('abort',abort);
        this.waiting.splice(this.waiting.indexOf(entry),1);
      };
      const entry:Pending={role,foreground,cancel:error=>{remove();reject(error);},start:()=>{
        if(performance.now()>=expires)return entry.cancel(limit('agent_queue_expired'));
        remove();
        this.roles.add(role);
        let released=false;
        resolve(()=>{
          if(released)return;
          released=true;
          this.roles.delete(role);
          this.drain();
        });
      }};
      const timer=setTimeout(()=>entry.cancel(limit('agent_queue_expired')),this.limits.waitMs);
      signal.addEventListener('abort',abort,{once:true});
      const index=foreground?this.waiting.findIndex(item=>!item.foreground):-1;
      this.waiting.splice(index<0?this.waiting.length:index,0,entry);
      // An accepted chat supersedes idle work. Cleanup still owns the role until it finishes.
      if(foreground)for(const contact of this.contacts.get(role)?.values()??[])contact.abort();
      this.drain();
    });
  }
}

// One step includes a model round and its tool batch. Existing engines impose tighter ceilings.
export class AgentBudget {
  static forChat(base:AgentGate['limits'],controller:AbortController,options:{
    mcp:boolean;explicitModelLimit:boolean;task:boolean;generation?:{nestedCalls?:0|1};
    singleAction:boolean;allowNested:boolean;waitForReply:boolean;singlePass?:boolean;memoryDialogue?:boolean;adaptive?:boolean;historySearch?:boolean;
  }){
    const {mcp,explicitModelLimit,task,generation,singleAction,allowNested,waitForReply,singlePass=false}=options;
    const limits={...base};
    if(mcp&&!generation&&!explicitModelLimit){
      limits.modelCalls=5;
    }else if(task){
      limits.toolCalls=Math.min(2,base.toolCalls);
    }else if(generation){
      limits.toolCalls=1;
    }else if(singleAction){
      limits.modelCalls=Math.min(2,base.modelCalls);
      limits.toolCalls=1;
    }
    if(singlePass)limits.modelCalls=options.adaptive?Math.min(2,base.modelCalls):options.memoryDialogue?Math.min(3,limits.modelCalls):1;
    const nested=allowNested?1:0;
    const budget=new AgentBudget(limits,controller,mcp,generation?generation.nestedCalls:nested,waitForReply,singlePass);
    budget.historyContinuation=!!(singlePass&&options.historySearch&&base.modelCalls>=2&&limits.modelCalls===1);
    return budget;
  }
  static forWake(base:AgentGate['limits'],controller:AbortController){
    return new AgentBudget({...base,modelCalls:1,toolCalls:Math.min(base.toolCalls,2)},controller);
  }
  static forOutreach(controller:AbortController,singlePass=false){
    return new AgentBudget({...defaults,modelCalls:singlePass?1:5},controller,true,0,false,singlePass);
  }
  private timer?:ReturnType<typeof setTimeout>;
  private steps=0;
  private models=0;
  private tools=0;
  private nested=0;
  private bytes=0;
  private tokens=0;
  private historyContinuation=false;
  private reserved=0;
  private usage:Usage={};
  constructor(private limits:AgentGate['limits'],private readonly controller:AbortController,
    private readonly complex=false,private readonly nestedLimit:0|1=0,private readonly waitForReply=false,private readonly singlePass=false){}
  step(){
    this.controller.signal.throwIfAborted();
    if(++this.steps>(this.complex?5:3))throw limit('agent_step_limit');
    clearTimeout(this.timer);
    if(!this.waitForReply)this.armTimer();
  }
  private armTimer(){
    this.timer=setTimeout(()=>this.controller.abort(new DirectFailure('agent_step_timeout',504)),this.limits.stepMs);
  }
  private charge=0;
  private measured=0;
  private reported=0;
  private blockedBy?:string;
  private finalReason?:string;
  private reject(code:string):never{
    this.blockedBy=code;
    throw limit(code);
  }
  diagnostics(code?:string){
    const blockedBy=code&&/^(agent_((model|tool|token|nested|step|result)_limit|step_timeout|summary_budget|queue_(full|expired))|tool_results?_too_large|tool_round_limit)$/.test(code)?code:this.blockedBy;
    return {limitTokens:this.limits.tokens,usedTokens:this.tokens,reportedTokens:this.reported,
      estimatedTokens:this.tokens-this.reported,remainingTokens:Math.max(0,this.limits.tokens-this.tokens),
      modelCalls:this.models,modelLimit:this.limits.modelCalls,toolCalls:this.tools,toolLimit:this.limits.toolCalls,
      resultBytes:this.bytes,resultLimitBytes:this.limits.totalBytes,finalReason:this.finalReason,blockedBy};
  }
  // Plan before dispatch. Leave space for one text reply with receipts, without billing it now.
  finishOnly(bytes:number,output:number){
    const reserve=estimate(bytes)+output;
    if(this.models+1>=this.limits.modelCalls)this.finalReason='agent_model_limit';
    else if(this.steps+1>=(this.complex?5:3))this.finalReason='agent_step_limit';
    else if(this.tools>=this.limits.toolCalls)this.finalReason='agent_tool_limit';
    else if(this.bytes>=this.limits.totalBytes)this.finalReason='agent_result_limit';
    else if(this.tokens+2*reserve+estimate(this.limits.totalBytes-this.bytes)>this.limits.tokens)
      this.finalReason='agent_token_limit';
    return !!this.finalReason;
  }
  closeToolRounds(){
    this.finalReason='tool_round_limit';
  }
  canCorrectClosingReply(){
    return this.models<this.limits.modelCalls&&this.steps<(this.complex?5:3)&&this.tokens+this.reserved<this.limits.tokens;
  }
  remainingTools(){return Math.max(0,this.limits.toolCalls-this.tools);}
  canReadAhead(){
    return this.tools+1<this.limits.toolCalls&&this.bytes+this.limits.resultBytes+512<=this.limits.totalBytes;
  }
  fitsBatch(count:number){
    if(this.tools+count<=this.limits.toolCalls)return true;
    this.finalReason='agent_tool_limit';
    return false;
  }
  model(bytes:number,output:number){
    this.step();
    if(this.models>=this.limits.modelCalls)this.reject('agent_model_limit');
    if(!Number.isSafeInteger(bytes)||bytes<0||!Number.isSafeInteger(output)||output<0)this.reject('agent_token_limit');
    this.reserved=estimate(bytes)+output;
    this.usage={};
    if(!Number.isSafeInteger(this.tokens+this.reserved)||this.reserved<0||this.tokens+this.reserved>this.limits.tokens)
      this.reject('agent_token_limit');
    this.models++;
    this.measured=0;
    this.charge=this.reserved;
    this.tokens+=this.charge;
  }
  observe(value:Usage){
    for(const field of ['total','input','output'] as const){
      const n=value[field];
      if(n!==undefined&&Number.isSafeInteger(n)&&n>=0)this.usage[field]=Math.max(this.usage[field]??0,n);
    }
    const {input,output,total}=this.usage;
    const actual=Math.max(total??0,(input??0)+(output??0));
    // Partial stream counters may increase the reservation but cannot release it.
    const complete=actual>0&&(!!total&&total>=actual||input!==undefined&&output!==undefined);
    const charge=complete?actual:Math.max(actual,this.reserved);
    this.tokens+=charge-this.charge;
    this.charge=charge;
    this.reported-=this.measured;
    this.measured=complete?actual:0;
    this.reported+=this.measured;
    if(this.tokens>this.limits.tokens)this.reject('agent_token_limit');
  }
  requireSummary(receipt:unknown){
    const size=Buffer.byteLength(JSON.stringify(receipt));
    if(size>this.limits.resultBytes||size+this.bytes>this.limits.totalBytes)this.reject('agent_result_limit');
    this.controller.signal.throwIfAborted();
    if(this.singlePass)return; // The verified receipt is consumed locally, without a summary request.
    if(this.models>=this.limits.modelCalls||this.tokens+this.reserved+estimate(this.limits.totalBytes-this.bytes)>this.limits.tokens)
      this.reject('agent_summary_budget');
  }
  batch(calls:readonly ToolCall[],generating=false){
    // Only a selected history lookup needs a second language request.
    if(this.historyContinuation&&calls.length===1&&calls[0].name==='search_chat_history'){
      this.limits={...this.limits,modelCalls:2};
      this.historyContinuation=false;
    }
    if(generating&&this.limits.modelCalls<3&&calls.some(c=>
      (c.name==='tend_shared_plant'&&c.arguments.generateNote===true&&!c.arguments.message)||
      c.arguments.action==='refresh'&&!c.arguments.post||c.arguments.imageDescription!==undefined))
      return fail(429,'agent_model_limit');
    // A slow provider must not spend the time allowed for a local action.
    if(this.waitForReply){clearTimeout(this.timer);this.armTimer();}
    this.tools+=calls.length;
    if(this.tools>this.limits.toolCalls)throw limit('agent_tool_limit');
    for(const call of calls){
      if((call.name==='tend_shared_plant'&&call.arguments.generateNote===true&&!call.arguments.message)||call.name==='use_x_forum'&&(call.arguments.action==='refresh'&&!call.arguments.post||call.arguments.imageDescription!==undefined)){
        if(++this.nested>this.nestedLimit)throw limit('agent_nested_limit');
      }
    }
  }
  result(value:unknown){
    const size=Buffer.byteLength(JSON.stringify(value));
    if(size>this.limits.resultBytes||this.bytes+size>this.limits.totalBytes)return fail(429,'agent_result_limit');
    this.bytes+=size;
  }
  close(){clearTimeout(this.timer);}
}

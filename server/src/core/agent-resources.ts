import {DirectFailure} from '../b1/client.ts';
import {fail,type Usage} from '../contracts.ts';
import type {ToolCall} from '../b1/tool-turns.ts';

export type AgentLimits={
  concurrency?:number; queue?:number; waitMs?:number; stepMs?:number;
  tokens?:number; resultBytes?:number; totalBytes?:number; modelCalls?:number; toolCalls?:number;
};
const defaults={concurrency:1,queue:4,waitMs:5000,stepMs:20000,tokens:196608,
  resultBytes:3584,totalBytes:8192,modelCalls:3,toolCalls:6};
type Pending={role:string;foreground:boolean;start:()=>void;cancel:(error:unknown)=>void};
const limit=(code:string)=>new DirectFailure(code,429);

// One instance per Fastify host. No pages or model arguments can change these limits.
export class AgentGate {
  private readonly roles=new Set<string>();
  private readonly contacts=new Map<string,AbortController>();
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
  async duringContact<T>(role:string,run:(signal:AbortSignal)=>Promise<T>):Promise<T|undefined>{
    if(this.busy(role)||this.waiting.some(item=>item.role===role))return;
    const contact=new AbortController();
    this.contacts.set(role,contact);
    try{return await run(contact.signal);}
    catch(error){
      if(contact.signal.aborted&&error===contact.signal.reason)return;
      throw error;
    }finally{
      this.contacts.delete(role);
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
      if(foreground)this.contacts.get(role)?.abort();
      this.drain();
    });
  }
}

// One step includes a model round and its tool batch. Existing engines impose tighter ceilings.
export class AgentBudget {
  static forChat(base:AgentGate['limits'],controller:AbortController,options:{
    mcp:boolean;explicitModelLimit:boolean;task:boolean;generation?:{nestedCalls?:0|1};
    singleAction:boolean;allowNested:boolean;waitForReply:boolean;
  }){
    const {mcp,explicitModelLimit,task,generation,singleAction,allowNested,waitForReply}=options;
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
    const nested=allowNested?1:0;
    return new AgentBudget(limits,controller,mcp,generation?generation.nestedCalls:nested,waitForReply);
  }
  static forWake(base:AgentGate['limits'],controller:AbortController){
    return new AgentBudget({...base,modelCalls:1,toolCalls:Math.min(base.toolCalls,2)},controller);
  }
  static forOutreach(controller:AbortController){
    return new AgentBudget({...defaults,modelCalls:5},controller,true);
  }
  private timer?:ReturnType<typeof setTimeout>;
  private steps=0;
  private models=0;
  private tools=0;
  private nested=0;
  private bytes=0;
  private tokens=0;
  private reserved=0;
  private usage:Usage={};
  constructor(private readonly limits:AgentGate['limits'],private readonly controller:AbortController,
    private readonly complex=false,private readonly nestedLimit:0|1=0,private readonly waitForReply=false){}
  step(){
    this.controller.signal.throwIfAborted();
    if(++this.steps>(this.complex?5:3))throw limit('agent_step_limit');
    clearTimeout(this.timer);
    if(!this.waitForReply)this.armTimer();
  }
  private armTimer(){
    this.timer=setTimeout(()=>this.controller.abort(new DirectFailure('agent_step_timeout',504)),this.limits.stepMs);
  }
  model(bytes:number,output:number){
    this.step();
    if(++this.models>this.limits.modelCalls)throw limit('agent_model_limit');
    // Reserve conservatively from the serialized native request, including history and tools.
    this.reserved=bytes+output;
    this.usage={};
    this.tokens+=this.reserved;
    if(!Number.isSafeInteger(this.tokens)||this.tokens>this.limits.tokens)throw limit('agent_token_limit');
  }
  observe(value:Usage){
    this.usage={...this.usage,...value};
    const actual=Math.max(this.usage.total??0,(this.usage.input??0)+(this.usage.output??0));
    if(actual>this.reserved){
      this.tokens+=actual-this.reserved;
      this.reserved=actual;
      if(this.tokens>this.limits.tokens)throw limit('agent_token_limit');
    }
  }
  requireSummary(receipt:unknown){
    const size=Buffer.byteLength(JSON.stringify(receipt));
    if(size>this.limits.resultBytes||size+this.bytes>this.limits.totalBytes)throw limit('agent_result_limit');
    this.controller.signal.throwIfAborted();
    // Check headroom without charging the next round twice.
    if(this.models>=this.limits.modelCalls||this.tokens+this.reserved+8192>this.limits.tokens)
      throw limit('agent_summary_budget');
  }
  batch(calls:readonly ToolCall[],generating=false){
    if(generating&&this.limits.modelCalls<3&&calls.some(c=>
      (c.name==='tend_shared_plant'&&c.arguments.generateNote===true&&!c.arguments.message)||
      c.arguments.action==='refresh'||c.arguments.imageDescription!==undefined))
      return fail(429,'agent_model_limit');
    // A slow provider must not spend the time allowed for a local action.
    if(this.waitForReply){clearTimeout(this.timer);this.armTimer();}
    this.tools+=calls.length;
    if(this.tools>this.limits.toolCalls)throw limit('agent_tool_limit');
    for(const call of calls){
      if((call.name==='tend_shared_plant'&&call.arguments.generateNote===true&&!call.arguments.message)||call.name==='use_x_forum'&&(call.arguments.action==='refresh'||call.arguments.imageDescription!==undefined)){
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

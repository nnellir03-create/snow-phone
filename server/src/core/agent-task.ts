import {randomUUID} from 'node:crypto';
import {DirectFailure} from '../b1/client.ts';
import type {ToolCall} from '../b1/tool-turns.ts';
import type {Usage} from '../contracts.ts';

type Phase='queued'|'running'|'confirming'|'waiting';
type End='success'|'clarify'|'cancelled'|'failed'|'partial'|'unknown';
type Identity={owner:string;binding:string;role:string;revision:number;turn:string;attempt:string};
type Charge={step:number;reserved:number;sent:boolean;received:boolean;usage?:Usage};
const deny=(code:string):never=>{throw new DirectFailure(code,429);};

// One isolated request owns this state. Trusted host values never come from tool arguments.
export class AgentTask{
  readonly id=randomUUID();
  readonly identity:Readonly<Identity>;
  readonly charges:Charge[]=[];
  private next?:string;
  select(names:string[]){
    if(this.workflow==='memory')return this.decisions.size===0?names:this.next?names.filter(name=>name!==recallName):[];
    return this.workflow?(this.next?names.filter(name=>name===this.next):[]):names;
  }
  advance(value:Record<string,unknown>,tool?:string){
    if(this.workflow==='memory'){this.next=tool===recallName?'read':undefined;return;}
    if(this.workflow==='calendar'){
      this.next=this.next===calendarTask[0]&&value.status==='empty'&&value.truncated===false?calendarTask[1]:undefined;
    }else if(this.workflow)this.next=this.next===gardenReads[0]&&value.status==='ok'?gardenReads[1]:undefined;
  }
  private state:Phase|End='queued';
  private ended=false;
  private effect:'none'|'permitted'|'committed'='none';
  private readonly deadline:number;
  private until=Infinity;
  private readonly decisions=new Set<string>();
  private readonly unit:number;
  private readonly cap:number;
  private readonly start:number;
  constructor(identity:Identity,readonly signal:AbortSignal,price:{unit:number;cap:number},totalMs=45000,private readonly now=()=>performance.now(),entered=now(),readonly workflow?:TaskPilot['kind']){
    if(workflow&&workflow!=='memory')this.next=workflow==='calendar'?calendarTask[0]:gardenReads[0];
    this.start=entered;
    this.identity=Object.freeze({...identity});
    this.unit=price.unit;
    this.cap=price.cap;
    if(![this.unit,this.cap,totalMs].every(v=>Number.isSafeInteger(v)&&v>0))deny('agent_price_unknown');
    this.deadline=this.start+Math.min(totalMs,45000);
  }
  get phase(){return this.state;}
  get summary(){
    const sent=this.charges.filter(row=>row.sent);
    return {id:this.id,state:this.state,effect:this.effect,steps:this.charges.length,dispatches:sent.length,
      responses:sent.filter(row=>row.received).length,tools:this.decisions.size,nested:0,
      reserved:sent.length*this.unit,billed:sent.every(row=>row.received&&row.usage?.input!==undefined&&row.usage.output!==undefined)?sent.length*this.unit:null,
      usage:sent.map(row=>row.usage??null),durationMs:this.now()-this.start};
  }
  check(){
    this.signal.throwIfAborted();
    if(this.ended)deny('agent_task_closed');
    const now=this.now();
    if(now>=this.deadline)deny('agent_total_timeout');
    if(this.state==='queued'&&now>=this.start+5000)deny('agent_queue_expired');
    if(now>=this.until)deny('agent_step_timeout');
  }
  startRun(){
    this.check();
    if(this.state!=='queued')deny('agent_task_closed');
    this.state='running';
  }
  reserve(){
    this.check();
    if(this.state!=='running'||this.charges.length>=3)deny('agent_step_limit');
    const step=this.charges.length+1;
    if(step>Math.floor(this.cap/this.unit))deny('agent_cost_limit');
    this.until=this.now()+20000;
    const row:Charge={step,reserved:this.unit,sent:false,received:false};
    this.charges.push(row);
    return row;
  }
  observe(row:Charge,usage:Usage){
    if(!row.sent||!this.charges.includes(row))deny('invalid_agent_charge');
    row.usage={...row.usage,...usage};
  }
  dispatch(row:Charge){
    this.check();
    if(row!==this.charges.at(-1)||row.sent)deny('agent_duplicate_dispatch');
    row.sent=true;
  }
  action(call:ToolCall){
    this.check();
    if(this.state!=='running'||this.decisions.size>=2||this.charges.length>=3)deny('agent_tool_limit');
    if(this.charges.length>=Math.floor(this.cap/this.unit))deny('agent_cost_limit');
    const key=JSON.stringify([call.name,Object.entries(call.arguments).sort(([a],[b])=>a.localeCompare(b))]);
    if(this.decisions.has(key))deny('agent_repeated_action');
    this.decisions.add(key);
    this.state='waiting';
  }
  canCommit(){
    this.check();
    if(Math.min(this.until,this.deadline)-this.now()<1000)deny('agent_write_timeout');
  }
  confirming(){
    this.check();
    if(this.state!=='waiting'||this.effect!=='none')deny('tool_write_conflict');
    this.state='confirming';
  }
  permit(){
    this.check();
    if(this.state!=='confirming'||this.effect!=='none')deny('tool_write_conflict');
    this.state='waiting';
    this.effect='permitted';
  }
  receipt(write=false){
    this.check();
    if(this.state!=='waiting'||write!==(this.effect==='permitted'))deny('invalid_tool_results');
    if(write)this.effect='committed';
    this.state='running';
  }
  reconcile(verified:boolean){
    this.check();
    if(this.state!=='queued'||this.workflow!=='calendar'||this.charges.length)deny('agent_task_closed');
    this.effect=verified?'committed':'permitted';
    return this.finish(verified?'success':'unknown');
  }
  finish(reason:End){
    if(!this.ended){
      this.ended=true;
      this.state=this.effect==='permitted'?'unknown':this.effect==='committed'&&reason!=='success'?'partial':reason;
    }
    return this.state;
  }
}

export type TaskPilot={
  stream:boolean;unit:number;cap:number;
  accept:(text:string)=>boolean;
  report:(summary:AgentTask['summary'])=>void;
} & ({kind:'memory';service:import('../memory/service.ts').MemoryService;app:'music'|'calendar';allows:(args:Record<string,unknown>)=>boolean}|{kind:'garden'}|{kind:'calendar';recoverTurn?:string;event:{title:string;date:string;time:string;utcOffsetMinutes:number};
  version:()=>string;messages:{saved:string;notSaved:string;unknown:string}});
export const recallName='recall_character_memory';
export const calendarTask=['get_calendar_events','create_calendar_event'] as const;
export const gardenReads=['get_garden_status','get_garden_tasks'] as const;

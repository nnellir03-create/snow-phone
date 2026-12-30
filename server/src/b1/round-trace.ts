import type {ToolCall} from './tool-turns.ts';

export const diagnosticTool=(name:string)=>name.startsWith('sp_ext_')?'plugin':name;
export type Rejection={tool?:string;reason:'json'|'shape'|'schema'|'mixed_final'|'package_batch'|'unavailable_action'|'duplicate'};
// Per-round slots are local to diagnostics. They are never business references.
type ResultState='received'|'pending'|'declined'|'failed'|'unavailable'|'unconfirmed';
type ToolEvent={kind:'tool_call';slot:number;tool:string}|{kind:'tool_result';slot:number;state:ResultState};
function resultState(value:Record<string,unknown>|undefined):ResultState{
  if(!value)return 'unconfirmed';
  switch(value.status){
    case 'pending_delivery':case 'pending_generation':case 'pending':case 'ready':return 'pending';
    case 'denied':case 'declined':case 'rejected':return 'declined';
    case 'error':case 'failed':return 'failed';
    case 'unavailable':return 'unavailable';
    // A matched response alone cannot certify a business commit.
    default:return 'received';
  }
}
export type ModelRound={
  events?:ToolEvent[];
  rejection?:Rejection;
  replyIssue?:string;
  trigger:'correction'|'initial'|'discovery'|'tools';offered:number;selected:string[];packages:number;receipts:number;
  connectedMs?:number;sentMs?:number;headersMs?:number;status?:number;modelMs?:number;toolMs?:number;
};

// Cumulative elapsed milliseconds from dispatch. Missing milestones stay absent.
// Only normalized, registered tool identifiers may enter the ephemeral response.
export class ModelTrace{
  readonly modelRounds:('not_sent'|'unknown'|'completed')[]=[];
  get modelState(){return this.modelRounds.at(-1)??'not_sent';}
  blocked(){
    if(this.modelState==='unknown'&&this.rounds.at(-1)?.sentMs===undefined)
      this.modelRounds[this.modelRounds.length-1]='not_sent';
  }
  readonly rounds:ModelRound[]=[];
  firstDispatchAt?:number;
  private toolStart?:number;
  constructor(private now=()=>performance.now()){}
  prepare(offered:number){
    let start=0,closed=false;
    const previous=this.rounds.at(-1);
    const row:ModelRound={offered,selected:[],packages:0,receipts:0,
      trigger:!previous?'initial':previous.rejection?'correction':previous.packages?'discovery':'tools'};
    const elapsed=()=>Math.max(0,Math.round(this.now()-start));
    return {
      dispatch:()=>{this.modelRounds.push('unknown');start=this.now();this.toolStart=undefined;this.firstDispatchAt??=start;this.rounds.push(row);},
      completed:()=>{this.modelRounds[this.modelRounds.length-1]='completed';},
      onConnected:()=>{if(!closed)row.connectedMs=elapsed();},
      onSent:()=>{if(!closed)row.sentMs=elapsed();},
      headers:(status:number)=>{row.headersMs=elapsed();row.status=status;},
      finish:()=>{closed=true;row.modelMs=elapsed();}
    };
  }
  select(calls:readonly ToolCall[]){
    const row=this.rounds.at(-1);
    if(!row||!calls.length)return;
    const start=this.toolStart??=this.now();
    const events=row.events??=[];
    const first=row.selected.length+1;
    for(const call of calls){
      const tool=diagnosticTool(call.name);
      row.selected.push(tool);
      events.push({kind:'tool_call',slot:row.selected.length,tool});
      if(tool==='use_package'&&Array.isArray(call.arguments.packages))
        row.packages+=call.arguments.packages.length;
    }
    const count=calls.length;
    return (values?:readonly Record<string,unknown>[])=>{
      for(let i=0;i<count;i++)
        events.push({kind:'tool_result',slot:first+i,state:resultState(values?.[i])});
      row.receipts+=values?.length??0;
      row.toolMs=Math.max(0,Math.round(this.now()-start));
    };
  }
}

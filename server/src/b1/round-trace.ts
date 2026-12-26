import type {ToolCall} from './tool-turns.ts';

export const diagnosticTool=(name:string)=>name.startsWith('sp_ext_')?'plugin':name;
export type Rejection={tool?:string;reason:'json'|'shape'|'schema'|'mixed_final'|'package_batch'|'unavailable_action'|'duplicate'};
export type ModelRound={
  rejection?:Rejection;
  trigger:'correction'|'initial'|'discovery'|'tools';offered:number;selected:string[];packages:number;receipts:number;
  connectedMs?:number;sentMs?:number;headersMs?:number;status?:number;modelMs?:number;toolMs?:number;
};

// Cumulative elapsed milliseconds from dispatch. Missing milestones stay absent.
// Only normalized, registered tool identifiers may enter the ephemeral response.
export class ModelTrace{
  readonly rounds:ModelRound[]=[];
  firstDispatchAt?:number;
  constructor(private now=()=>performance.now()){}
  prepare(offered:number){
    let start=0,closed=false;
    const previous=this.rounds.at(-1);
    const row:ModelRound={offered,selected:[],packages:0,receipts:0,
      trigger:!previous?'initial':previous.rejection?'correction':previous.packages?'discovery':'tools'};
    const elapsed=()=>Math.max(0,Math.round(this.now()-start));
    return {
      dispatch:()=>{start=this.now();this.firstDispatchAt??=start;this.rounds.push(row);},
      onConnected:()=>{if(!closed)row.connectedMs=elapsed();},
      onSent:()=>{if(!closed)row.sentMs=elapsed();},
      headers:(status:number)=>{row.headersMs=elapsed();row.status=status;},
      finish:()=>{closed=true;row.modelMs=elapsed();}
    };
  }
  select(calls:readonly ToolCall[]){
    const row=this.rounds.at(-1);
    if(!row)return;
    const start=this.now();
    row.selected=calls.map(call=>diagnosticTool(call.name));
    for(const call of calls)if(call.name==='use_package'&&Array.isArray(call.arguments.packages))
      row.packages+=call.arguments.packages.length;
    return (receipts:number)=>{
      row.receipts=receipts;
      row.toolMs=Math.max(0,Math.round(this.now()-start));
    };
  }
}

import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {aggregate} from '../b1/tool-turns.ts';
import {callModel,target} from '../b1/client.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {ContextBuilder,LanguageScenes} from '../context.ts';
import {fail,ServiceError,type Usage} from '../contracts.ts';
import type {Transport} from '../upstream.ts';
import type {AgentBudget} from './agent-resources.ts';
import {forumImage} from './image.ts';

// The trusted mock transport may associate a provider receipt with the exact response.
// Do not infer a monetary price from token counts or accept model/browser prices.
const charge=z.strictObject({currency:z.string().regex(/^[A-Z]{3}$/),micros:z.int().nonnegative()});
type Row={id:string;kind:'primary'|'forum'|'image'|'garden';revision:number;usage?:Usage;completed:boolean;
  start:number;durationMs?:number;bill?:z.infer<typeof charge>};
export type Generation={report:(entry:unknown)=>void;receipts?:WeakMap<Response,unknown>;nestedCalls?:0|1};
export function generationConfig(config:Generation,action:string){
  if(!config||typeof config.report!=='function'||!['care','publish','reply','refresh'].includes(action)||
    (config.receipts!==undefined&&!(config.receipts instanceof WeakMap))||
    (config.nestedCalls!==undefined&&config.nestedCalls!==0&&config.nestedCalls!==1))
    throw Error('Invalid isolated generation');
  return Object.freeze({report:config.report,receipts:config.receipts,nestedCalls:config.nestedCalls??1});
}

const record=z.strictObject({name:z.string().trim().min(1).max(32),handle:z.string().regex(/^[A-Za-z0-9_]{1,15}$/),
  bio:z.string().trim().max(160),text:z.string().trim().min(1).max(500),translation:z.string().max(500).optional(),
  comments:z.array(z.string()).max(0)});
export type Generated={note:string}|{post:z.infer<typeof record>}|{image:string|null};
const scenes=new LanguageScenes(),builder=new ContextBuilder();

export class GenerationRun{
  readonly trace=randomUUID();
  private readonly primary:Row[]=[];
  private child?:Row;
  private tool:'none'|'unknown'|'verified'|'text_only'='none';
  private readonly image;
  private ended=false;
  constructor(private readonly config:Generation,private readonly action:string,
    private readonly snapshot:ReturnType<ConfigRepository['snapshot']>,repository:ConfigRepository,
    private readonly transport:Transport,private readonly budget:AgentBudget){
    if(action!=='care'&&action!=='refresh'&&repository.image.read().activeId)this.image=repository.image.snapshot();
  }
  private async sendRow(row:Row,url:URL,req:Parameters<Transport>[1]){
    const response=await this.transport(url,req);
    const receipts=this.config.receipts;
    if(receipts?.has(response)){
      const raw=receipts.get(response);
      receipts.delete(response);
      row.bill=charge.safeParse(raw).data;
    }
    return response;
  }
  readonly send:Transport=(url,req)=>{
    if(this.ended||this.primary.length>=2)return fail(409,'tool_round_limit');
    const row:Row={kind:'primary',revision:this.snapshot.revision,id:randomUUID(),completed:false,start:performance.now()};
    this.primary.push(row);
    return this.sendRow(row,url,req);
  };
  rounds(rounds:readonly {usage?:Usage;durationMs:number;completed?:boolean}[]){
    rounds.forEach((round,i)=>{
      const row=this.primary[i];
      if(row){row.usage=round.usage;row.durationMs=round.durationMs;row.completed=round.completed===true;}
    });
  }
  private permissionRevision?:number;
  private toolStart?:number;
  private toolDurationMs?:number;
  dispatched(revision:number){
    this.permissionRevision=revision;
    if(this.tool!=='none'||this.ended)return fail(409,'tool_duplicate_write');
    this.toolStart=performance.now();
    this.tool='unknown';
  }
  verified(generated?:Generated){
    this.toolDurationMs=Math.round(performance.now()-this.toolStart!);
    this.tool=generated&&'image' in generated&&!generated.image?'text_only':'verified';
  }
  async generate(...args:Parameters<GenerationRun['execute']>){
    try{return await this.execute(...args);}
    finally{if(this.child)this.child.durationMs=Math.round(performance.now()-this.child.start);}
  }
  private async execute(args:Record<string,unknown>,signal:AbortSignal,countries:string[],language?:string,garden?:{persona:{name:string;personality?:string};record:object}):Promise<Generated>{
    if(this.child||this.ended||this.tool!=='unknown')return fail(409,'tool_duplicate_write');
    signal.throwIfAborted();
    const forum=this.action==='refresh',care=this.action==='care',snapshot=this.snapshot;
    const row:Row={id:randomUUID(),kind:care?'garden':forum?'forum':'image',revision:forum||care?snapshot.revision:this.image?.revision??0,completed:false,start:performance.now()};
    const send:Transport=(url,request)=>{
      signal.throwIfAborted();
      if(this.child||this.ended)return fail(409,'tool_duplicate_write');
      this.child=row;
      return this.sendRow(row,url,request);
    };
    const observe=(value:Usage)=>{row.usage={...row.usage,...value};};
    let result:Generated;
    if(forum||care){
      if(care&&(!garden||args.generateNote!==true||args.message))return fail(403,'tool_confirmation_required');
      const app:Record<string,string>=care?{gardenRecord:JSON.stringify(garden!.record),responseLanguage:language!}:
        {postCount:'1',replyCount:'0',countries:JSON.stringify(countries),variation:randomUUID(),...(language&&{responseLanguage:language})};
      const name=care?'garden-note':'forum-generate';
      const scene=scenes.get(name,'text');
      const {messages}=builder.build(name,scene,
        {current:{text:care?'Write a note about the supplied garden record.':'Generate the requested fictional forum posts.'},
          ...(care&&{persona:garden!.persona}),history:[],app},{input:24000,settings:{}});
      const {temperature,topP,frequency,presence,tokens,topK,stop}=snapshot.parameters;
      const output=await callModel({url:target(snapshot.base,snapshot.protocol,snapshot.model,false),
        model:snapshot.model,protocol:snapshot.protocol,key:snapshot.key,stream:false,strictSingle:true,signal,
        nativeParameters:{top_k:topK,stop},parameters:{temperature,top_p:topP,frequency_penalty:frequency,
          presence_penalty:presence,max_tokens:tokens??scene.defaultOutput??4096},messages,agentBudget:this.budget,
        transport:send,onHeaders(){},onProgress(){},onUsage:observe});
      if(output.includes(snapshot.key))return fail(502,'invalid_structured_output');
      if(care){
        if(!output.trim()||output.length>400)return fail(502,'invalid_structured_output');
        result={note:output};
      }else{
        const normalized=scenes.validateOutput(scene,output,app);
        const parsed=record.safeParse(JSON.parse(normalized!)[0]);
        if(!parsed.success)return fail(502,'invalid_structured_output');
        result={post:parsed.data};
      }
    }else{
      if(!this.image||typeof args.imageDescription!=='string')return fail(422,'image_not_configured');
      try{
        const image=await forumImage(this.image,args.imageDescription,send,signal,this.budget,observe);
        result={image};
      }catch(error){
        signal.throwIfAborted();
        // Only a provider or payload error permits the explicitly confirmed text-only effect.
        if(!this.child||!(error instanceof ServiceError)||error.status!==502)throw error;
        this.budget.result({image:null});
        return {image:null};
      }
    }
    this.budget.result(result);
    row.completed=true;
    return result;
  }
  finish(success:boolean){
    if(this.ended)return;
    this.ended=true;
    const summarize=({start,durationMs,bill,usage,...row}:Row)=>({
      ...row,attempts:1,durationMs:durationMs??Math.round(performance.now()-start),
      usage:usage??null,usageKnown:usage?.input!==undefined&&usage.output!==undefined,
      bill:bill??null,billing:bill?'reported':'unknown'
    });
    const primary=this.primary.map(summarize),nested=this.child?[summarize(this.child)]:[];
    const rows=[...primary,...nested];
    const currency=rows[0]?.bill?.currency;
    const sum=rows.reduce((s,r)=>s+(r.bill?.micros??0),0);
    const total=currency&&rows.every(r=>r.bill?.currency===currency)&&Number.isSafeInteger(sum)?{currency,micros:sum}:null;
    const languageRows=[...this.primary,...(this.child?.kind==='forum'||this.child?.kind==='garden'?[this.child]:[])];
    const languageUsage=aggregate(languageRows.map(r=>({usage:r.usage,durationMs:r.durationMs??0})))??null;
    const toolDurationMs=this.toolStart===undefined?undefined:this.toolDurationMs??Math.round(performance.now()-this.toolStart);
    try{this.config.report(structuredClone({trace:this.trace,action:this.action,permissionRevision:this.permissionRevision,
      primary,nested,languageUsage,imageRequests:Number(this.child?.kind==='image'),toolDurationMs,toolCalls:this.tool==='none'?0:1,effect:this.tool,success,total}));}catch{/* Never replay for diagnostics. */}
  }
}

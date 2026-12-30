import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail,parse,type Message,type TokenSections} from '../contracts.ts';
import {estimateText} from '../context.ts';
import type {LocalAccess} from '../security.ts';
import type {Transport} from '../upstream.ts';
import type {ModelRound} from '../b1/round-trace.ts';

// This database belongs to one account. Keep only scalar metadata and counters.
// A late response can update a surviving row, never insert a replacement.
type Status='running'|'ok'|'unknown'|'failed';
type Outcome='saved'|'save_failed'|'skipped'|'invalid'|'discarded'|'pending';
type Source='chat'|'manual'|'automatic'|'mcp'|'idle'|'sense'|'memory'|'test'|'app';
// Only these application-defined identifiers can make it from a media request
// into a receipt. Free-form metadata (including prompts) is never copied.
const mediaPurposes={
  'image-generate':['image-preview','private-chat-image','private-chat-auto-image','character-avatar','moments-image',
    'garden-image','peek-video-cover','peek-photo','shopping-image','forum-image'],
  'voice-tts':['voice-preview','private-chat-tts','private-chat-auto-voice','voice-call-tts'],
  'voice-stt':['dictation','stt-preview','voice-call-stt']
} as const;
type Purpose=typeof mediaPurposes[keyof typeof mediaPurposes][number];
type Config={model:string;label?:string;protocol?:string;key?:string};
type SpeechTags={scope:string;voice:string;settings:string};
type Options={id?:string;role?:string;source?:Source;purpose?:Purpose;sections?:TokenSections;speech?:SpeechTags};
type Counts=Partial<Record<'input'|'output'|'total'|'cacheRead'|'cacheWrite',number>>;
type Parts=Partial<TokenSections>&{tools?:number};
type Summary={scene:string;source:Source;purpose?:Purpose;model:string;alias?:string;protocol?:string;role?:string};
const uuid=z.uuid();
const failure=z.enum(['conflict','permission','timeout','invalid_data','storage','cancelled','unconfirmed','unknown']);
const report=z.strictObject({task:uuid,outcome:z.enum(['saved','save_failed','discarded','invalid']),reason:failure.optional()})
  .refine(r=>r.reason===undefined||r.outcome==='save_failed');
const count=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:undefined;
const object=(v:unknown):Record<string,unknown>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const estimate=(bytes:number)=>Math.ceil(bytes/3);

export function mediaBill(req:FastifyRequest,scene:keyof typeof mediaPurposes):Options{
  const purpose=mediaPurposes[scene].find(name=>name===req.headers['x-sp-bill-purpose']);
  const source=req.routeOptions.url?.endsWith('/test')?'test':billSource(req,scene);
  return {id:req.id,role:billRole(req),source,purpose};
}
export function billRole(req:FastifyRequest){
  const role=req.headers['x-sp-bill-role'];
  if(typeof role==='string'&&role.length<1536)try{return decodeURIComponent(role);}catch{/* Drop invalid metadata. */}
}
export function billSource(req:FastifyRequest,scene:string):Source{
  const source=req.headers['x-sp-bill-source'];
  if(scene==='character-schedule'||scene==='character-diary'){
    return source==='manual'||source==='mcp'?source:'automatic';
  }
  if(source==='test'||source==='chat'||source==='mcp')return source;
  return scene==='private-chat'?'chat':'app';
}

// Preserve partial usage frames without interpreting missing fields as zero.
// Cache figures are breakdowns and never added to the provider's total.
export function readCounters(target:Counts,raw:unknown,protocol?:string){
  const u=object(raw),gemini=protocol==='gemini-native';
  const details=object(u.prompt_tokens_details??u.input_tokens_details);
  const values={
    input:gemini?u.promptTokenCount:u.prompt_tokens??u.input_tokens,
    output:gemini?u.candidatesTokenCount:u.completion_tokens??u.output_tokens,
    total:gemini?u.totalTokenCount:u.total_tokens,
    cacheRead:gemini?u.cachedContentTokenCount:u.cache_read_input_tokens??details.cached_tokens??u.prompt_cache_hit_tokens,
    cacheWrite:u.cache_creation_input_tokens??details.cache_write_tokens
  };
  for(const key of Object.keys(values) as (keyof Counts)[]){
    const n=count(values[key]);
    if(n!==undefined)target[key]=n;
  }
}

export class TokenBill{
  constructor(private db:DatabaseSync,private roleName:(id:string)=>string|undefined){
    db.exec(`CREATE TABLE IF NOT EXISTS model_requests(
      ordinal INTEGER PRIMARY KEY,id TEXT NOT NULL UNIQUE,task TEXT NOT NULL,round INTEGER NOT NULL,
      at INTEGER NOT NULL,bytes INTEGER NOT NULL,summary TEXT NOT NULL,parts TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'running',duration INTEGER,http INTEGER,usage TEXT NOT NULL DEFAULT '{}',
      tool INTEGER NOT NULL DEFAULT 0,outcome TEXT
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS trim_model_requests AFTER INSERT ON model_requests BEGIN
      DELETE FROM model_requests WHERE ordinal IN
        (SELECT ordinal FROM model_requests ORDER BY ordinal DESC LIMIT -1 OFFSET 30);
    END;
    UPDATE model_requests SET status='unknown' WHERE status='running';`);
  }
  task(scene:string,config:Config,options:Options={}){
    // Never retain the configuration object: it includes the current device credential.
    const display=(text?:string)=>text&&!(config.key&&text.includes(config.key))?text.slice(0,250):undefined;
    const role=options.role&&options.role.length<=128&&this.roleName(options.role)?options.role:undefined;
    const summary:Summary={scene,source:options.source??'app',purpose:options.purpose,model:display(config.model)??'',
      alias:display(config.label),role,protocol:display(config.protocol),
      // Unbound requests may report a rejection, but must never compare as one speaker.
      ...(scene==='voice-tts'&&options.speech&&{speech:role?options.speech:{}})};
    return new BillTask(this,uuid.safeParse(options.id).success?options.id!:randomUUID(),summary,options.sections);
  }
  start(id:string,task:string,round:number,bytes:number,summary:Summary,parts:Parts,tool:boolean){
    this.db.prepare(`INSERT INTO model_requests(id,task,round,at,bytes,summary,parts,tool)
      VALUES(?,?,?,?,?,?,?,?)`).run(id,task,round,Date.now(),bytes,JSON.stringify(summary),JSON.stringify(parts),Number(tool));
  }
  finish(id:string,status:Status,duration:number,http:number|undefined,usage:Counts,tool:boolean){
    this.db.prepare(`UPDATE model_requests SET status=?,duration=?,http=?,usage=?,tool=? WHERE id=? AND status='running'`)
      .run(status,duration,http??null,JSON.stringify(usage),Number(tool),id);
  }
  speechRejection(id:string,code:string,field?:string){
    this.db.prepare(`UPDATE model_requests SET summary=json_set(summary,'$.speech.code',?,'$.speech.field',?)
      WHERE id=? AND json_extract(summary,'$.scene')='voice-tts' AND json_type(summary,'$.speech')='object'`)
      .run(code,field??null,id);
  }
  trace(task:string,rounds:readonly ModelRound[]){
    const write=this.db.prepare("UPDATE model_requests SET summary=json_set(summary,'$.trace',json(?)) WHERE task=? AND round=?");
    // Store scalar measurements only, never tool names, arguments or responses.
    rounds.forEach(({trigger,offered,selected,packages,receipts,connectedMs,sentMs,headersMs,modelMs,toolMs},index)=>{
      write.run(JSON.stringify({trigger,offered,selected:selected.length,packages,receipts,connectedMs,sentMs,headersMs,modelMs,toolMs}),task,index+1);
    });
  }
  result(task:string,outcome:Outcome,fromPage=false,reason?:z.infer<typeof failure>,scene?:'garden-visit'){
    // Browser acknowledgements affect only the persistence state of the final answer.
    // An absent receipt conveys no verdict. Keep it eligible for later confirmation.
    const status=reason==='unconfirmed'?'pending':outcome;
    return this.db.prepare(`UPDATE model_requests SET outcome=?,
        summary=CASE WHEN ? IS NULL THEN json_remove(summary,'$.saveReason') ELSE json_set(summary,'$.saveReason',?) END
      WHERE ordinal=(
        SELECT max(ordinal) FROM model_requests WHERE task=? AND (? IS NULL OR json_extract(summary,'$.scene')=?)
      ) AND status='ok' AND (outcome IS NULL OR outcome IN ('pending','save_failed'))
        AND (?=0 OR outcome IN ('pending','save_failed'))`)
      .run(status,reason??null,reason??null,task,scene??null,scene??null,Number(fromPage)).changes===1;
  }
  list(){
    return this.db.prepare(`SELECT id,task,round,at,bytes,summary,parts,status,duration,http,usage,tool,outcome
      FROM model_requests ORDER BY ordinal DESC LIMIT 30`).all().map(row=>{
      const {summary,parts,usage,tool,...fields}=row;
      const data=JSON.parse(String(summary)) as Summary;
      return {...fields,...data,role:data.role?this.roleName(data.role):undefined,tool:!!tool,
        parts:JSON.parse(String(parts)),usage:JSON.parse(String(usage))};
    });
  }
  register(app:FastifyInstance,access:LocalAccess,active:(req:FastifyRequest)=>boolean){
    const authorize=(req:FastifyRequest)=>{
      access.authorize(req);
      if(!active(req))return fail(401,'session_required');
    };
    app.get('/api/v1/b2/token-bill',async req=>{
      authorize(req);
      return {rows:this.list()};
    });
    app.post('/api/v1/b2/token-bill/result',async req=>{
      authorize(req);
      const body=parse(report,req.body);
      return {updated:this.result(body.task,body.outcome,true,body.reason)};
    });
  }
}

export class BillTask{
  private sent=0;
  systemBytes?:number;
  // The largest provider-reported prompt is the high-water mark of this turn.
  // Neither an output cap nor an estimate of UTF-8 bytes is a context window.
  peakInput?:number;
  constructor(private bill:TokenBill,readonly id:string,private summary:Summary,private sections?:TokenSections){}
  trace(rounds:readonly ModelRound[]){
    if(!rounds.length||!this.sent)return;
    try{this.bill.trace(this.id,rounds);}
    catch{/* A late diagnostic cannot affect the answer or trigger a new send. */}
  }
  result(outcome:Outcome){
    try{return this.bill.result(this.id,outcome);}
    catch{return false;} // An acknowledgement failure must never replay the upstream call.
  }
  round(messages:Message[]=[],features?:{tools?:unknown;history?:unknown[];continuation?:unknown}){
    const parts:Parts={};
    // The final instruction can contain account grants and catalog rules added
    // after context selection. Count each actual system message once.
    const system=messages.reduce((n,m)=>m.role==='system'?n+estimateText(m.content):n,0);
    if(this.sections){
      for(const name of ['system','persona','history','worldbook','memory','app','current'] as const){
        const size=name==='system'?system:count(this.sections[name]);
        if(size)parts[name]=estimate(size);
      }
    }else messages.forEach(({role,content},i)=>{
      const key=role==='system'?'system':i===messages.length-1?'current':'history';
      parts[key]=(parts[key]??0)+estimate(Buffer.byteLength(content));
    });
    const continuation=features?.history?.length?features.history:features?.continuation;
    const bytes=(value:unknown)=>value?Buffer.byteLength(JSON.stringify(value)):0;
    const tools=estimate(bytes(continuation)+bytes(features?.tools));
    if(tools)parts.tools=tools;
    return new BillRound(this.bill,this.summary.protocol,Boolean(continuation),(id,bytes,tool)=>{
      this.bill.start(id,this.id,++this.sent,bytes,this.summary,parts,tool);
      if(this.sections)this.systemBytes=system;
    },input=>{this.peakInput=Math.max(this.peakInput??0,input)});
  }
}

export class BillRound{
  private id=randomUUID();
  private usage:Counts={};
  private started?:number;
  private http?:number;
  private done=false;
  private signal?:AbortSignal;
  private abort=()=>this.finish(false,true);
  constructor(private bill:TokenBill,private protocol:string|undefined,public tool:boolean,
    private record:(id:string,bytes:number,tool:boolean)=>void,private reportInput?:(n:number)=>void){}
  observe(raw:unknown){readCounters(this.usage,raw,this.protocol);}
  speechRejection(code:string,field?:string){
    try{this.bill.speechRejection(this.id,code,field);}
    catch{/* Diagnostics must not mask the original provider response. */}
  }
  wrap(send:Transport):Transport{
    return async(url,input)=>{
      const dispatch=()=>{
        if(this.started!==undefined)return true;
        if(this.done||input.signal.aborted||input.beforeSend&&!input.beforeSend())return false;
        // Invoked by the transport's secureConnect callback. Refuse an unrecorded
        // dispatch without letting a SQLite exception escape the socket event.
        try{this.record(this.id,input.body?.byteLength??0,this.tool);}
        catch{this.done=true;return false;}
        this.started=performance.now();
        this.signal=input.signal;
        input.signal.addEventListener('abort',this.abort,{once:true});
        return true;
      };
      const response=await send(url,{...input,beforeSend:dispatch});
      // In-process test transports may return a response without the TLS hook.
      if(this.started===undefined&&!this.done&&!input.signal.aborted)dispatch();
      this.http=response.status;
      return response;
    };
  }
  finish(success:boolean,uncertain=false){
    if(this.done||this.started===undefined)return;
    this.done=true;
    this.signal?.removeEventListener('abort',this.abort);
    const status=success?'ok':uncertain||!this.http||[408,504,524].includes(this.http)?'unknown':'failed';
    if(success&&this.usage.input!==undefined)this.reportInput?.(this.usage.input);
    try{
      this.bill.finish(this.id,status,Math.max(0,Math.round(performance.now()-this.started)),this.http,this.usage,this.tool);
    }catch{/* The request has left the device. Recovery marks unfinished records unknown. */}
  }
}

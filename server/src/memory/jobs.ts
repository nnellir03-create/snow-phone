import {maintainNotes,needsMaintenance,type ExistingNote} from './maintenance.ts';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {ManagedBudget} from '../business/managed-budget.ts';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {callModel,target} from '../b1/client.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import {EndpointPolicy,httpsTransport,type Transport} from '../upstream.ts';
import {memoryPromptsV1} from '../prompts.ts';
import {automaticMemoryBoundary,notePrivacyBoundary,memoryPrivacyBoundary,scopedObject} from '../policy/privacy.ts';
import {safeSenseText} from '../policy/sense-text.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {CharacterMemoryManager,contentFingerprint as fingerprintOf,hash,type RuntimeConfig,type AccountReview,type Bucket,type OBAdapter} from './ob.ts';
import {appendProfile,applySpace,members,sharedSpace,spaceClock,spaceId,spaceProfile,spacePolicy} from './spaces.ts';
import {ownerDigest} from './account-recall.ts';
import {analysis,decision,domains,unpack,type Extras,type Batch} from './analysis.ts';
import {spaceWeightsSchema,weightsSchema} from './hybrid.ts';
import {evidenceSchema} from './schema.ts';
import {locked,materials,materialRows,receiptScope,saveMaterial,storeSharedExtraction} from './materials.ts';
import {folderPath} from './folder-path.ts';
import {bindEdges,bindGraph,categoryBatch,categoryResult,checkAliases,graphContext,writeGraph,type CategoryInput,type GraphItem} from './space-graph.ts';
import {detachedReply,protectedAutomaticSource,sourceWindow} from './source-window.ts';
import {bindProposal,detailsSchema,evidenceGuard,factRows,knownFacts,persistProposal,proposedLink,retired,reviewCorrections,saveVersion,staleReceipts,type Prior,type Proposed} from './facts.ts';
import {currentLookup} from './lookup-policy.ts';
import {Stages,stageOptions,stageOutput,type StageInput,type StageScope} from './stages.ts';

export const settings=z.strictObject({read:z.boolean(),organize:z.boolean(),interval:z.int().min(1).max(40),
  idle:z.int().min(1).max(60),count:z.int().min(1).max(10),retrieve:z.boolean(),write:z.boolean(),
  budget:z.int().min(1).max(8000),review:z.boolean(),retry:z.boolean(),hybrid:weightsSchema.optional(),structure:z.boolean().optional(),
  stage:stageOptions.optional(),selectionPreferences:z.string().max(800).optional(),advancedQueries:z.boolean().optional()});
export const spaceSettings=settings.extend({vectorPolicy:z.enum(['off','smart','always']).optional(),automaticRecall:z.boolean().optional(),organizerAgent:z.boolean().optional(),recallRole:z.boolean().optional(),writeRole:z.boolean().optional(),hybrid:spaceWeightsSchema.optional()});
export const accountSettings=spaceSettings.omit({idle:true,interval:true});
export const accountPolicy=(value:z.infer<typeof spaceSettings>)=>accountSettings.parse(
  Object.fromEntries(Object.entries(value).filter(([key])=>key!=='idle'&&key!=='interval')));
// Only new characters get this policy. Existing write and review decisions are preserved.
const defaults={read:true,organize:false,interval:20,idle:10,count:6,retrieve:true,write:true,budget:1200,review:false,retry:false};
const draftDigest=(value:string)=>'draft:'+value;
// The owner can inspect both kinds of edited local records. Model access
// separately requires an exact match against the current consent in accountApproval.
function matchingDecision(record:Record<string,unknown>|undefined,value:string){
  if(!record)return;
  const {decision,digest}=record;
  if(digest===value&&(decision==='native'||decision==='excluded'||decision==='local'))return decision;
  if(decision==='local'&&(digest===draftDigest(value)||digest===ownerDigest(value)))return 'local';
}
export {domains};
const candidates=z.array(z.strictObject({title:z.string().trim().min(1).max(20),content:z.string().min(1).max(4000),
  domain:z.enum(domains),importance:z.int().min(1).max(10),sources:z.array(z.string()).min(1).max(40),
  details:detailsSchema.optional(),link:proposedLink.extend({weight:z.number().min(0).max(1).optional()}).optional(),
  aliasFor:z.string().regex(/^(prior|new)[1-6]$/).optional(),folder:z.string().trim().min(1).max(256).optional(),
  update:z.string().regex(/^prior[1-6]$/).optional(),
  merge:z.array(z.string().regex(/^prior[1-6]$/)).min(2).max(6).optional()})).max(6);
// Accept a single provider envelope only on extraction. Stored candidates and
// every item inside a response must still satisfy the original strict schema.
const extractionOutput=z.union([candidates,
  z.strictObject({items:candidates}).transform(value=>value.items),
  z.strictObject({memories:candidates}).transform(value=>value.memories)]);
type Source={id:string;revision:number;text:string;author:string};
type Candidate=z.infer<typeof candidates>[number]&Proposed&GraphItem;

export const inputLimit=20000;
function consolidate(items:Candidate[]){
  const distinct=new Map<string,Candidate>();
  for(const item of items){
    const key=item.domain+':'+fingerprintOf(item.content);
    const previous=distinct.get(key);
    if(previous&&(item.merge||previous.merge||item.update||previous.update))throw Error('Ambiguous merge');
    distinct.set(key,{...previous??item,importance:Math.max(item.importance,previous?.importance??0),
      sources:[...new Set([...(previous?.sources??[]),...item.sources])]});
  }
  return [...distinct.values()];
}
// Profile-only responses have no entity graph to validate. Match each new
// line against a whole user source, never background, old notes or a substring.
function directProfileChange(before:string,after:string,messages:Source[],items:Candidate[]){
  const lines=(s:string)=>s.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  const old=lines(before);
  let kept=0;
  for(const line of lines(after)){
    if(line===old[kept]){kept++;continue}
    const claim=line.replace(/^[-*] +/u,'');
    const source=messages.find(m=>m.author==='user'&&(m.text.trim()===claim||
      /[.。]$/u.test(claim)&&m.text.trim()===claim.slice(0,-1)));
    if(!source||notePrivacyBoundary(claim)||/[?？\r\n]/u.test(claim)||profileSensitive(claim))return false;
    // Only a single short preference phrase may stand alone without an entity.
    const simple=/^我(?:更|最|一直|通常|平时)?(?:喜欢|喜歡|偏爱|偏愛|爱吃|愛吃|习惯|習慣|不喜欢|不喜歡)([\p{Script=Han}]{1,12})[。.]?$/u.exec(claim);
    const preference=simple?!/我|你|他|她|是|有|住|在|也|但|还|還|而|并|並|且|和|与|與|又|就|因为|所以|然后|然後|已经|已經|叫|爸|妈|媽|哥|弟|姐|妹|爹|娘/u.test(simple[1]):
      /^I (?:prefer|like|love|enjoy|dislike) [a-z]+(?: [a-z]+){0,3}[.]?$/iu.test(claim)&&
      !/\b(?:and|or|but|also|then|because|that|who|while|with|when|as|so|i|we|you|she|he|they|my|our|his|her|their|is|am|are|was|were|have|has|live|lives)\b/iu.test(claim.slice(2));
    if(!preference&&!items.some(i=>!i.aliasFor&&['event','fact','preference'].includes(i.domain)&&
      i.content.trim()===source.text.trim()&&i.sources.includes(source.id)))return false;
  }
  return kept===old.length;
}
const profileSensitive=(s:string)=>/我哥|我弟|我姐|我妹|我爸|我妈|配偶|伴侣|伴侶|恋人|戀人|老婆|老公|丈夫|妻子|爱人|愛人|对象|對象|男女朋友|男友|女友|朋友|结婚|結婚|离婚|離婚|分手|订婚|訂婚|情侣|情侶|家人|父母|爸爸|妈妈|母亲|父亲|兄弟|姐妹|儿子|女儿|取消|完成|改期|\b(?:dad|mom|mum|spouse|partner|wife|husband|boyfriend|girlfriend|friend|fianc[eé]e?|married|marry|dating|divorc\w*|engaged|sibling|sister|brother|parents?|mother|father|daughter|son|cancelled|canceled|completed|rescheduled)\b/iu.test(s);
type Background={author:string;text:string};
type Organizer={recent:string[];context:{profile_markdown?:string;folders?:string[]};batch:Pick<Batch,'examined'|'lookups'>;lookup:(query:string,limit:number)=>number;cursor?:string};
type Scope={role:string;job:string;check:()=>unknown;verifySend?:boolean;signal?:AbortSignal};
type Extraction=Scope&{related?:Prior[];preferences?:string;native?:boolean;shared?:boolean;accountGraph?:boolean;
  profileEnabled?:boolean;background?:Background[];organizer?:Organizer};
const serialize=(messages:Source[],related?:Prior[],selectionPreferences?:string,background?:Background[],recent?:string[],context?:Organizer['context'])=>JSON.stringify({messages,...context,
  ...(recent?.length?{recent}:{}),
  ...(background?.length?{background}:{}),
  ...(selectionPreferences?{selectionPreferences}:{}),...(related?.length?{related}:{})});
export const extractionSize=(messages:Source[],preferences?:string)=>Buffer.byteLength(serialize(messages,undefined,preferences));
class ReviewRequired extends Error {}
export class MemoryExtractor {
  constructor(private repository:ConfigRepository,private transport?:Transport,private managed?:ManagedBudget|false){}
  mayAutoWrite(role:string){return !this.managed||!this.managed.owner||this.allowed(role)}
  allowed(role:string){return this.managed===undefined||!!(this.managed&&this.managed.grant(role,'memory'))}
  ready(scene:'memory-organize'|'memory-summary',requireSnapshot=false){
    if(!requireSnapshot&&!this.repository.hasMemoryRoutes?.())return true;
    try{
      const snapshot=this.repository.snapshot(undefined,scene);
      // Existing managed grants are bound to the exact active configuration.
      return !this.managed||snapshot.id===this.repository.snapshot(snapshot.revision).id;
    }catch{return false}
  }
  async maintain(records:ExistingNote[],scope:Scope){
    const snapshot=this.repository.snapshot(undefined,'memory-organize');
    return this.generate('memory-organize',JSON.stringify({records}),memoryPromptsV1.maintenance,
      z.strictObject({merge:z.boolean()}),{...scope,cap:128,check:()=>{
        const now=this.repository.snapshot(undefined,'memory-organize');
        if(now.id!==snapshot.id||now.revision!==snapshot.revision)throw Error('Stale maintenance configuration');
        return scope.check();
      }});
  }
  private async organize(messages:Source[],scope:Extraction,agent:Organizer){
    const deadline=AbortSignal.timeout(30000);
    const signal=scope.signal?AbortSignal.any([scope.signal,deadline]):deadline;
    const snapshot=this.repository.snapshot(undefined,'memory-organize');
    const check=()=>{
      signal.throwIfAborted();
      const current=this.repository.snapshot(undefined,'memory-organize');
      if(snapshot.id!==current.id||snapshot.revision!==current.revision||scope.check()===false)throw Error('Stale organizer');
      return true;
    };
    const seen=new Set<string>();
    let lookup:{query:string;added:number}|undefined;
    let remaining=inputLimit,tokens=Math.min(snapshot.parameters.tokens??2000,2000);
    const base=memoryPromptsV1.analysis+memoryPromptsV1.organizer+
      (agent.context.profile_markdown!==undefined?memoryPromptsV1.spaceAgentProfile:'')+
      (scope.profileEnabled?memoryPromptsV1.analysisProfile:'')+(scope.preferences?memoryPromptsV1.preferences:'');
    for(let step=0;step<3;step++){
      check();
      const packet=serialize(messages,scope.related,scope.preferences,scope.background,agent.recent,agent.context);
      const data=lookup?JSON.stringify({...JSON.parse(packet),lookup}):packet;
      const bytes=Buffer.byteLength(data);
      remaining-=bytes;
      if(remaining<0||tokens<=0)throw Error('Organizer budget exhausted');
      const search=step<2&&tokens>=512&&remaining>=bytes+560;
      const cap=search?Math.floor(tokens/2):tokens;
      tokens-=cap;
      const task={...scope,signal,check,job:step?scope.job+'-lookup-'+step:scope.job,cap};
      const result=search?
        await this.generate('memory-organize',data,base+memoryPromptsV1.organizerLookup,decision,task):
        await this.generate('memory-organize',data,base,analysis,task);
      check();
      if(!('lookup' in result))return result;
      const query=result.lookup.trim();
      const key=query.normalize('NFKC').toLowerCase();
      if(seen.has(key)||memoryPrivacyBoundary(query)||
        !messages.some(m=>m.author==='user'&&m.text.includes(query))&&
        !scope.related?.some(r=>r.title.includes(query)||r.content.includes(query)))throw Error('Invalid organizer lookup');
      seen.add(key);
      // Keep old references stable. Admit only whole new excerpts that still
      // fit beside the original evidence and the next lookup envelope.
      const next=Buffer.byteLength(JSON.stringify({...JSON.parse(packet),related:[],lookup:{query,added:15}}));
      lookup={query,added:agent.lookup(query,remaining-next)};
      agent.batch.lookups++;
    }
    throw Error('Organizer budget exhausted');
  }
  async extract(messages:Source[],scope?:Extraction){
    if(scope?.accountGraph&&scope.organizer)return this.organize(messages,scope,scope.organizer);
    if(scope?.accountGraph)return this.generate('memory-organize',serialize(messages,scope.related,scope.preferences,scope.background),
      memoryPromptsV1.analysis+(scope.profileEnabled?memoryPromptsV1.analysisProfile:'')+
        (scope.preferences?memoryPromptsV1.preferences:''),analysis,scope);
    return this.generate('memory-organize',serialize(messages,scope?.related,scope?.preferences,scope?.background),
      memoryPromptsV1.extract+(scope?.native?memoryPromptsV1.nativeOrganize:memoryPromptsV1.organize)+
        (scope?.shared?memoryPromptsV1.sharedGraph:'')+(scope?.preferences?memoryPromptsV1.preferences:''),extractionOutput,scope);
  }
  async categorize(packet:CategoryInput,scope:StageScope){
    return this.generate('memory-organize',JSON.stringify(packet),memoryPromptsV1.categorize,categoryResult,scope);
  }
  async summarize(packet:StageInput,scope:StageScope){
    return this.generate('memory-summary',JSON.stringify(packet),memoryPromptsV1.continuity+memoryPromptsV1.summarize,stageOutput,scope);
  }
  private async generate<T>(scene:'memory-organize'|'memory-summary',data:string,prompt:string,schema:z.ZodType<T>,
    scope?:Scope&{cap?:number}){
    if(this.managed===false||this.managed&&!scope)throw Error('Background extraction paused');
    if(Buffer.byteLength(data)>inputLimit)throw Error('Memory input exceeds its byte budget');
    const snapshot=this.repository.snapshot(undefined,scene);
    const {protocol,model,key,base,parameters}=snapshot;
    const cap=Math.min(parameters.tokens??2000,scope?.cap??2000);
    const ticket=this.managed&&scope?this.managed.ticket(scope.role,'memory','memory-'+scope.job,snapshot,cap):undefined;
    const meter=this.repository.bill?.task(scene,snapshot,{role:scope?.role,source:'memory'});
    const deadline=AbortSignal.timeout(30000);
    let transport=ticket?ticket.wrap(this.transport!):this.transport;
    if(scope?.verifySend){
      const send=transport??httpsTransport(new EndpointPolicy());
      // Billing remembers its first dispatch. Revalidate each connection before that hook.
      transport=(url,input)=>send(url,{...input,beforeSend:()=>{
        try{
          if(input.signal.aborted||scope.check()===false)return false;
          return input.beforeSend?.()??true;
        }catch{return false}
      }});
    }
    const output=await callModel({meter,protocol,model,key,url:target(base,protocol,model,false),stream:false,
      signal:scope?.signal?AbortSignal.any([scope.signal,deadline]):deadline,transport,
      onDispatch:bytes=>{
        scope?.check();
        if(ticket&&this.managed)this.managed.repo.transaction(()=>{scope!.check();ticket.reserve(bytes)});
      },onHeaders(){},onProgress(){},
      messages:[{role:'system',content:prompt},{role:'user',content:data}],
      nativeParameters:{top_k:parameters.topK,stop:parameters.stop},
      parameters:{temperature:parameters.temperature,max_tokens:cap,
        top_p:parameters.topP,frequency_penalty:parameters.frequency,presence_penalty:parameters.presence}});
    if(ticket&&!ticket.current())throw Error('Stale extraction');
    try{
      // A single closed Markdown block is presentation only. Never search for
      // a usable fragment inside prose or repair an interrupted response.
      const text=output.trim();
      const fenced=/^```(?:json)?[ \t]*\r?\n([\s\S]*)\r?\n```$/i.exec(text);
      return schema.parse(JSON.parse(fenced?.[1]??text));
    }
    catch(error){meter?.result('invalid');throw error;}
  }
}

const filteredConnections=new WeakSet<ReturnType<ProfileRepository['enableMemory']>>();
const sourceTime=(value:unknown)=>Number(value)||Date.parse(String(value))||0;
export class MemoryWriter{
  analysisIndex?:(role:string)=>import('./hybrid.ts').LocalIndex;
  readonly db;
  private readonly standalone?:CharacterMemoryManager;
  get manager(){
    if(!this.standalone)throw Error('Legacy memory unavailable for account sessions');
    return this.standalone;
  }
  private queues=new Map<string,Promise<unknown>>();
  private closing=false;
  run<T>(role:string,job:string,work:(legacy?:OBAdapter)=>Promise<T>):Promise<T>{
    if(!this.account)return this.manager.run(role,job,work);
    if(this.closing)return Promise.reject(Error('Memory service closed'));
    const space=spaceId(this,role);
    const task=(this.queues.get(space)??Promise.resolve()).catch(()=>{}).then(()=>{
      if(!this.active(role)||space!==spaceId(this,role))return fail(409,'memory_stale');
      return work();
    });
    this.queues.set(space,task);
    return task.finally(()=>{if(this.queues.get(space)===task)this.queues.delete(space)});
  }
  readonly stages:Stages;
  private failures=new Map<string,string>();
  failureReason(role:string,job:string){return this.failures.get(JSON.stringify([role,job]))}
  private recordFailure(role:string,job:string,stage:string){
    this.failures.set(JSON.stringify([role,job]),stage);
    if(this.failures.size>100)this.failures.delete(this.failures.keys().next().value!);
  }
  // Every reader of this writer must observe a change of evidence, including
  // a renewal whose caller never receives the result after commit.
  private visibility=new Map<string,number>();
  revision(role:string){return this.visibility.get(role)??0}
  advanceRevision(role:string){
    const revision=this.revision(role)+1;
    this.visibility.set(role,revision);
    return revision;
  }
  // Explicit host aliases are local to the installation, never inferred from a suffix.
  domainAlias(domain:string){
    return this.aliases.get(domain)??domain;
  }
  filteredDomain(row:Pick<Bucket,'domain'>){
    return row.domain.some(d=>['fiction','inference'].includes(this.domainAlias(d)));
  }
  private initializing=new Set<Promise<void>>();
  private waiting:string[]=[];
  private warm(){
    while(this.waiting.length&&this.initializing.size<3){
      const role=this.waiting.shift()!;
      const task=this.manager.run(role,randomUUID(),async ob=>{
        if(this.manager.indexed)await ob.indexed(()=>{});
        else await ob.health();
        if(this.waiting.length)await ob.stop();
      }).catch(()=>{}).finally(()=>{
        this.initializing.delete(task);
        this.warm();
      });
      this.initializing.add(task);
    }
  }
  async shutdown(){
    clearTimeout(this.senseExpiry);
    this.waiting=[];
    await this.stages.shutdown();
    await Promise.allSettled(this.initializing);
    this.closing=true;
    await Promise.allSettled(this.queues.values());
    await this.standalone?.shutdown();
  }
  private prepared=false;
  constructor(readonly repo:ProfileRepository,private config:RuntimeConfig|undefined,private extractor:Pick<MemoryExtractor,'extract'>&Partial<Pick<MemoryExtractor,'summarize'|'categorize'|'maintain'>>,
    private aliases:ReadonlyMap<string,typeof domains[number]>=config?.domainAliases??new Map(),readonly account=false){
    this.db=repo.enableMemory(account);
    // Reopened stores can verify a prior receipt or resume a job before the
    // scheduler has counted any pending messages on this connection.
    this.ensureSourceFilter();
    this.db.exec(evidenceSchema(account));
    // A grant or binding that was revoked and then restored cannot revive an old proposal.
    if(account){
      for(const [table,event,where] of [
        ['memory_settings','UPDATE','role_id=NEW.role_id'],
        ['memory_bindings','INSERT','role_id=NEW.role_id'],
        ['memory_bindings','DELETE','role_id=OLD.role_id'],
        ['memory_spaces','UPDATE OF active','space=OLD.id AND OLD.active<>NEW.active AND role_id IN (SELECT role_id FROM memory_bindings WHERE fixed IS NULL)'],
        ['app_records','UPDATE OF payload',"NEW.domain='remaining-app' AND NEW.id='settings' AND (json_extract(NEW.payload,'$.behavior0') IS NOT json_extract(OLD.payload,'$.behavior0') OR json_extract(NEW.payload,'$.behavior1') IS NOT json_extract(OLD.payload,'$.behavior1'))"]
      ] as const)this.db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS expire_proposal_${table}_${event.split(' ')[0]}
        AFTER ${event} ON main.${table} BEGIN
          UPDATE memory_maintenance SET state='cancelled' WHERE state='running' AND ${where};
          UPDATE memory_tool_reviews SET value=json_set(value,'$.expired',1) WHERE ${where};
        END`);
    }
    if(account)this.db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS forget_maintenance AFTER DELETE ON main.memory_entities
      BEGIN DELETE FROM memory_maintenance WHERE bucket=OLD.id AND space=OLD.space; END;`);
    // Capture consent at message creation, never retrospectively on bind,
    // retry or review. Imported messages and unbound roles have no grant.
    if(account)this.db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS memory_space_source AFTER INSERT ON main.messages
      WHEN NEW.source_ordinal IS NULL AND NEW.author IN ('user','char','assistant')
      BEGIN
        INSERT INTO memory_space_sources(role_id,message,space)
        SELECT NEW.role_id,NEW.id,CASE WHEN b.role_id IS NULL THEN 'private:'||NEW.role_id ELSE s.id END
          FROM profiles p LEFT JOIN memory_bindings b ON b.role_id=p.id
          LEFT JOIN memory_spaces s ON b.role_id IS NOT NULL AND s.role_id IS NULL
            AND (s.id=b.fixed OR (b.fixed IS NULL AND s.active=1))
          WHERE p.kind='char' AND p.id=NEW.role_id AND (b.role_id IS NULL OR s.id IS NOT NULL);
      END`);
    if(account)for(const [name,event] of [['insert','INSERT'],['replace','UPDATE OF attempt_id']] as const){
      // The reply and its candidate commit in the same transaction. Multiple
      // bubbles and regenerated replies cannot multiply one user message.
      this.db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS memory_queue_${name} AFTER ${event} ON main.messages
        WHEN NEW.author IN ('char','assistant') AND NEW.source_ordinal IS NULL AND NEW.deleted=0
          AND NEW.replaced_by_attempt IS NULL AND NEW.turn_id IS NOT NULL
          AND NOT coalesce(json_extract(NEW.payload,'$.revoked'),0)
          AND coalesce(json_extract(NEW.payload,'$.kind'),'') IN ('','text','voiceMessage')
          AND length(trim(json_extract(NEW.payload,'$.text')))>0
        BEGIN
          INSERT INTO memory_candidates(space,role_id,message,revision,selected,stamp)
          SELECT g.space,m.role_id,m.id,m.revision,0,memory_source_time(m.created_at)
          FROM memory_runtime_registry g JOIN memory_settings s USING(role_id)
          JOIN messages m ON m.role_id=g.role_id AND m.turn_id=NEW.turn_id
          WHERE g.role_id=NEW.role_id AND m.author='user' AND m.deleted=0
            AND m.source_ordinal IS NULL AND m.replaced_by_attempt IS NULL
            AND json_extract(s.value,'$.organize')=1 AND coalesce(json_extract(s.value,'$.writeRole'),EXISTS(SELECT 1 FROM app_records
              WHERE domain='remaining-app' AND id='settings' AND deleted=0 AND json_extract(payload,'$.behavior1')=1))=1
          ON CONFLICT(space,role_id,message) DO UPDATE SET revision=excluded.revision,selected=0,stamp=excluded.stamp
            WHERE revision!=excluded.revision;
        END`);
    }
    this.stages=new Stages(this,extractor.summarize?.bind(extractor));
    if(!account)this.prepareWrite();
    if(!account&&!config)throw Error('Missing standalone memory configuration');
    if(!account&&config)this.standalone=new CharacterMemoryManager(config,role=>this.active(role),role=>{
      const space=this.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=?').get(role)?.space;
      if(typeof space!=='string'||!space)throw Error('Missing memory space');
      return space;
    });
  }
  // Account reads must reflect interrupted work without repairing it on page open.
  jobState(job:Record<string,unknown>){
    if(!this.account)return job.state;
    if(job.mode==='sense'&&job.state!=='done'&&job.candidates!=null&&Number(job.created)<=Date.now()-86400000)return 'cancelled';
    if(!this.prepared){
      if(job.state==='pending'&&(job.mode==='manual'||job.mode==='sense'))return 'cancelled';
      if(job.mode==='manual'&&job.state==='dispatched')return 'failed';
    }
    return job.state;
  }
  // Called in the transaction that inserts the job and its evidence. Never
  // infer a grant for a pre-existing row, even if it has a plausible space.
  bindJob(role:string,job:string,event?:string){
    if(!this.account)return;
    const space=spaceId(this,role);
    const refs=this.db.prepare('SELECT message,revision FROM memory_source_map WHERE role_id=? AND job=? ORDER BY message').all(role,job);
    if(!this.active(role)||!event&&!refs.length)return fail(409,'memory_stale');
    for(const r of refs){
      const source=this.db.prepare(`SELECT m.revision,coalesce(s.space,'private:'||m.role_id) AS space
        FROM messages m LEFT JOIN memory_space_sources s ON s.role_id=m.role_id AND s.message=m.id
        WHERE m.role_id=? AND m.id=? AND m.deleted=0 AND m.replaced_by_attempt IS NULL AND m.source_ordinal IS NULL
        AND NOT coalesce(json_extract(m.payload,'$.revoked'),0)`).get(role,r.message);
      if(source?.space!==space||source.revision!==r.revision)return fail(409,'memory_stale');
    }
    this.db.prepare('INSERT INTO memory_space_jobs VALUES(?,?,?)').run(role,job,space);
    this.db.prepare('INSERT INTO memory_job_origins SELECT role_id,id,mode,? FROM memory_jobs WHERE role_id=? AND id=?')
      .run(JSON.stringify(event?[event]:refs.map(r=>[r.message,r.revision])),role,job);
  }
  requireJob(role:string,job:string){
    if(!this.account)return;
    const row=this.db.prepare('SELECT destination FROM memory_current_jobs WHERE role_id=? AND id=?').get(role,job);
    if(!row)return fail(409,'memory_legacy_unavailable');
    if(!this.active(role)||row.destination!==spaceId(this,role))return fail(409,'memory_stale');
  }
  prepareWrite(){
    if(this.prepared)return;
    // A restarted server cannot resume a browser's expired permission.
    this.repo.transaction(()=>{
      const owned=this.account?' AND (role_id,id) IN (SELECT role_id,id FROM memory_current_jobs)':'';
      this.db.exec("UPDATE memory_jobs SET state='cancelled' WHERE mode='manual' AND state='pending'"+owned);
      this.db.exec("UPDATE memory_jobs SET state='failed' WHERE mode='manual' AND state='dispatched'"+owned);
      this.db.exec(this.account
        ? "UPDATE memory_jobs SET state='cancelled' WHERE mode='sense' AND state='pending'"+owned
        : "UPDATE memory_jobs SET state='cancelled',candidates=NULL WHERE mode='sense' AND state='pending'");
    });
    this.pruneSense();
    this.prepared=true;
  }
  private classifying=new Set<string>();
  async classifySpace(role:string,space:string,authorize:()=>unknown,signal:AbortSignal){
    if(this.classifying.has(space))return fail(409,'memory_stale');
    const allowed=()=>{
      signal.throwIfAborted();
      authorize();
      const p=this.permissions(role);
      if(!this.account||!this.active(role)||spaceId(this,role)!==space||!p.auto||!p.read||
        !p.value.retrieve||!p.value.write||p.value.review||p.value.structure===false||
        !this.mayExtract(role)||!this.modelReady('memory-organize'))return fail(403,'memory_extraction_paused');
    };
    allowed();
    if(!this.extractor.categorize)return fail(503,'memory_native_unavailable');
    const batch=categoryBatch(this,role,space);
    if(!batch.input.entries.length)return;
    const check=()=>{
      allowed();
      if(categoryBatch(this,role,space).key!==batch.key)return fail(409,'memory_stale');
    };
    this.classifying.add(space);
    try{
      const result=await this.extractor.categorize(batch.input,{role,job:randomUUID(),check,signal});
      this.repo.transaction(()=>{check();batch.apply(result)});
    }finally{this.classifying.delete(space)}
  }
  mayAutoWrite(role:string){
    return !(this.extractor instanceof MemoryExtractor)||this.extractor.mayAutoWrite(role);
  }
  mayExtract(role:string){
    return !(this.extractor instanceof MemoryExtractor)||this.extractor.allowed(role);
  }
  modelReady(scene:'memory-organize'|'memory-summary',requireSnapshot=false){
    return !(this.extractor instanceof MemoryExtractor)||this.extractor.ready(scene,requireSnapshot);
  }
  active(role:string){
    return !!this.db.prepare(this.account?"SELECT 1 FROM memory_runtime_registry r JOIN profiles p ON p.kind='char' AND p.id=r.role_id WHERE role_id=?":"SELECT 1 FROM memory_runtime_registry WHERE role_id=? AND archived=0").get(role);
  }
  unregistered(role:string){
    return this.account&&!!this.db.prepare(`SELECT 1 FROM profiles WHERE kind='char' AND id=?
      AND id NOT IN (SELECT role_id FROM memory_runtime_registry)`).get(role);
  }
  initialize(selected?:string){
    const rows=this.db.prepare(`SELECT id FROM profiles WHERE kind='char' AND (? IS NULL OR id=?)
      AND id NOT IN (SELECT role_id FROM memory_runtime_registry)`).all(selected??null,selected??null);
    for(const row of rows){
      const role=String(row.id);
      this.repo.transaction(()=>{
        this.db.prepare("INSERT INTO memory_runtime_registry(role_id,space) VALUES(?,?)").run(role,randomUUID());
        this.db.prepare("INSERT INTO memory_settings VALUES(?,?)").run(role,JSON.stringify(this.account?accountPolicy(defaults):defaults));
      });
      if(!this.account)this.waiting.push(role);
    }
    this.warm();
  }
  permissions(role:string){
    const active=this.active(role);
    if(!active&&!this.unregistered(role))throw Error('Inactive character');
    const row=active?this.db.prepare('SELECT value FROM memory_settings WHERE role_id=?').get(role):undefined;
    const global=this.db.prepare("SELECT payload FROM app_records WHERE domain='remaining-app' AND id='settings' AND deleted=0").get();
    const flags=JSON.parse(String(global?.payload??'{}'));
    const stored=active?JSON.parse(String(row?.value)):defaults;
    const value=this.account?accountPolicy(stored):settings.parse(stored);
    const space=active&&sharedSpace(this,role);
    if(space){
      const policy=spacePolicy(this,space);
      value.hybrid=policy.weights;
      value.selectionPreferences=policy.rules;
    }
    const {recallRole,writeRole}=value as z.infer<typeof spaceSettings>;
    return {value,roleBehavior:{recallRole:recallRole??(flags.behavior0===true),writeRole:writeRole??(flags.behavior1===true)},
      read:value.read&&(recallRole??(flags.behavior0===true)),auto:value.organize&&(writeRole??(flags.behavior1===true))};
  }
  // Scope approvals to this database, the current space and the exact reviewed record.
  activeSpace(role:string){
    const space=this.db.prepare(this.account?'SELECT space FROM memory_runtime_registry WHERE role_id=?':'SELECT space FROM memory_runtime_registry WHERE role_id=? AND archived=0').get(role)?.space;
    if(typeof space!=='string'||!space)throw Error('Inactive character');
    return space;
  }
  private immutableDigests=new WeakMap<Bucket,{role:string;space:string;digest:string}>();
  private rowDigest(space:string,role:string,row:Bucket){
    const cached=this.immutableDigests.get(row);
    if(cached?.space===space&&cached.role===role)return cached.digest;
    const digest=hash(JSON.stringify([space,role,row.id,row.title,row.content,row.domain,row.tags]));
    if(Object.isFrozen(row)&&Object.isFrozen(row.tags)&&Object.isFrozen(row.domain))
      this.immutableDigests.set(row,{role,space,digest});
    return digest;
  }
  digest(role:string,row:Bucket){
    return this.rowDigest(this.activeSpace(role),role,row);
  }
  // An owner may inspect a withdrawn record, but never a native OB write without its receipt.
  confirmedDecisions(role:string,rows:Bucket[]){
    if(this.account||!rows.length)return ()=>undefined;
    const space=this.activeSpace(role);
    const records=this.db.prepare(`SELECT c.bucket,c.decision,c.digest FROM memory_clearance c
      WHERE c.role_id=? AND c.bucket IN (SELECT value FROM json_each(?)) AND
        (c.decision='local' OR (c.decision='native' AND EXISTS (
          SELECT 1 FROM memory_write_records r WHERE r.role_id=c.role_id AND r.bucket=c.bucket)))`)
      .all(role,JSON.stringify(rows.map(r=>r.id)));
    const byId=new Map(records.map(r=>[r.bucket,r]));
    return (row:Bucket)=>matchingDecision(byId.get(row.id),this.rowDigest(space,role,row));
  }
  importApproval(role:string,batch?:Bucket[]){
    // The account callback takes precedence even when it returns no approval.
    if(this.account)return;
    if(this.config?.accountRecall){
      const approval=this.config.accountRecall();
      if(approval?.role===role)return this.accountApproval(approval,batch);
      return;
    }
    const approval=this.config?.approvedImport;
    if(!approval||approval.role!==role||!this.db.prepare(
      'SELECT 1 FROM memory_runtime_registry WHERE role_id=? AND space=? AND archived=0').get(role,approval.space))return;
    return {account:false,allows:(id:string)=>approval.ids.has(id),ownerVersion:undefined};
  }
  private accountApproval({role,space,digests,ownerVersion:version}:AccountReview,batch?:Bucket[]){
    if(!this.db.prepare('SELECT 1 FROM memory_runtime_registry WHERE role_id=? AND space=? AND archived=0').get(role,space))return;
    const ownerVersion=version&&((row:Bucket,reviewed:boolean)=>
      version(row.id,this.rowDigest(space,role,row),row.hidden,row.archived,reviewed));
    // Only synchronous list operations supply a batch. Re-read consent for the next operation.
    if(batch&&batch.length>1){
      const rows=this.db.prepare(`SELECT bucket,digest FROM memory_clearance WHERE role_id=? AND decision='local'
        AND bucket IN (SELECT value FROM json_each(?))`).all(role,JSON.stringify(batch.map(r=>r.id)));
      const approved=new Set(rows.filter(r=>digests.get(String(r.bucket))===r.digest).map(r=>r.bucket));
      return {account:true,ownerVersion,allows:(id:string)=>approved.has(id)};
    }
    const match=this.db.prepare("SELECT 1 FROM memory_clearance WHERE role_id=? AND bucket=? AND decision='local' AND digest=?");
    return {account:true,ownerVersion,allows:(id:string)=>{
      const digest=digests.get(id);
      return !!digest&&!!match.get(role,id,digest);
    }};
  }
  async warmAccountRecall(selectedRole?:string,prepare?:(role:string)=>Promise<void>){
    if(this.account)return;
    const approval=this.config?.accountRecall?.();
    if(!approval||(selectedRole!==undefined&&selectedRole!==approval.role))return;
    const {role,digests}=approval,match=this.accountApproval(approval);
    if(!match||!this.permissions(role).read||!Array.from(digests.keys()).some(match.allows))return;
    if(prepare&&this.manager.indexed)await prepare(role);
    else await this.manager.startup(role);
  }
  reviewed(role:string,id:string){
    return this.importApproval(role)?.allows(id)??false;
  }
  // Only for issuing references in this synchronous batch. Writes recheck the current record and lock.
  editableCandidates(role:string,rows:Bucket[]){
    if(this.account){
      const scope=receiptScope(this,role);
      const owned=this.db.prepare(`SELECT 1 FROM memory_live_receipts r ${scope.join}
        WHERE r.role_id=? AND r.bucket=? AND task.mode IN ('auto','selected') LIMIT 1`);
      return new Set(rows.filter(r=>r.material?.space===spaceId(this,role)&&r.material?.origin==='written'&&
        r.material.extracted&&!locked(this,role,r.id)&&owned.get(...scope.args,role,r.id)));
    }
    const candidates=rows.filter(row=>!row.material);
    const editable=new Set<Bucket>();
    if(!candidates.length)return editable;
    const space=this.activeSpace(role);
    const records=this.db.prepare(`SELECT c.bucket,c.digest FROM memory_clearance c
      WHERE c.role_id=? AND c.decision='native' AND c.bucket IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM memory_catalog m
        WHERE m.role_id=c.role_id AND m.bucket=c.bucket AND m.locked=1)`)
      .all(role,JSON.stringify(candidates.map(row=>row.id)));
    const digests=new Map(records.map(r=>[r.bucket,r.digest]));
    for(const row of candidates){
      const digest=digests.get(row.id);
      if(digest&&digest===this.rowDigest(space,role,row))editable.add(row);
    }
    return editable;
  }
  clearance(role:string,row:Bucket){
    // A matching OB digest proves nothing about an account space entity.
    if(this.account)return;
    const record=this.db.prepare('SELECT decision,digest FROM memory_clearance WHERE role_id=? AND bucket=?').get(role,row.id);
    return matchingDecision(record,this.digest(role,row));
  }
  recordDecision(role:string,row:Bucket,decision:'native'|'local'|'excluded'|'draft'|'owner'){
    if(this.account)return fail(403,'memory_forbidden');
    const value=this.digest(role,row);
    const digest=decision==='draft'?draftDigest(value):decision==='owner'?ownerDigest(value):value;
    this.db.prepare('INSERT INTO memory_clearance VALUES(?,?,?,?) ON CONFLICT(role_id,bucket) DO UPDATE SET digest=excluded.digest,decision=excluded.decision')
      .run(role,row.id,digest,decision==='draft'||decision==='owner'?'local':decision);
    this.surface(role,row,decision==='native');
  }
  // A saved source is eligible for derived work only after its current OB
  // version has been observed. An interrupted hide/restore stays closed.
  surface(role:string,row:Bucket,visible:boolean){
    if(this.account)return fail(403,'memory_forbidden');
    if(!visible||row.hidden||row.archived||this.filteredDomain(row))
      this.db.prepare('DELETE FROM memory_visible_sources WHERE role_id=? AND bucket=?').run(role,row.id);
    else this.db.prepare('INSERT INTO memory_visible_sources VALUES(?,?,?) ON CONFLICT(role_id,bucket) DO UPDATE SET digest=excluded.digest')
      .run(role,row.id,this.digest(role,row));
  }
  // Host-only review. No browser request can supply a vault or promote an import to model input.
  async reviewLegacy(role:string,id:string,expected:string,decision:'local'|'excluded'){
    if(!['local','excluded'].includes(decision))throw Error('Invalid review');
    await this.manager.run(role,randomUUID(),async ob=>{
      const row=await ob.get(id);
      if(!row||this.digest(role,row)!==expected)throw Error('Review mismatch');
      this.repo.transaction(()=>this.recordDecision(role,row,decision));
    });
  }
  eventSourceSql(table:'messages'|'m'|'r'='messages'){
    return this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='wake_runs'").get()
      ? `EXISTS (SELECT 1 FROM wake_runs w WHERE w.role=${table}.role_id AND w.message_id=${table}.id AND json_extract(w.snapshot,'$.kind')='event')` : '0';
  }
  promotedSourceSql(table:'messages'|'m'='messages'){
    return this.db.prepare("SELECT 1 FROM sqlite_schema WHERE name='account_message_origins'").get()
      ? `EXISTS (SELECT 1 FROM account_message_origins p WHERE p.message_id=${table}.id
          AND p.role_id=${table}.role_id AND p.attempt_id IS ${table}.attempt_id)` : '0';
  }
  // Source queries can run on a reopened connection without constructing a writer.
  private ensureSourceFilter(){
    if(filteredConnections.has(this.db))return;
    this.db.function('private_memory_source',{deterministic:true,directOnly:true},text=>
      Number(typeof text==='string'&&automaticMemoryBoundary(text)));
    this.db.function('memory_source_time',{deterministic:true,directOnly:true},sourceTime);
    filteredConnections.add(this.db);
  }
  source(role:string,id:string,automatic:boolean|'scoped-read'=false){
    if(automatic)this.ensureSourceFilter();
    const filter=automatic==='scoped-read'&&this.account?"m.author!='user' OR "+detachedReply('m'):protectedAutomaticSource;
    const source=this.db.prepare(`SELECT id,revision,author,json_extract(payload,'$.text') text FROM messages m
      WHERE role_id=? AND id=? AND NOT ${this.eventSourceSql('m')} AND source_ordinal IS NULL AND author IN ('user','char','assistant') AND deleted=0 AND replaced_by_attempt IS NULL
      ${automatic?'AND NOT ('+filter+')'+this.provenClaims():''}
      AND NOT COALESCE(json_extract(payload,'$.revoked'),0) AND length(trim(json_extract(payload,'$.text')))>0`).get(role,id) as Source|undefined;
    return automatic==='scoped-read'&&source&&!scopedObject(source.text)?undefined:source;
  }
  private pendingFilter(recent=false,exceptJob=false){
    this.ensureSourceFilter();
    // A promoted account message may be saved explicitly. Its original reply must
    // never queue a bulk backfill. A newly generated replacement has a new attempt.
    return `m.role_id=? ${recent?'AND memory_source_time(m.created_at)>=?':''}
      AND NOT ${this.eventSourceSql('m')} AND source_ordinal IS NULL AND deleted=0 AND replaced_by_attempt IS NULL
      AND NOT ${this.promotedSourceSql('m')}
      AND author IN ('user','char','assistant') AND length(trim(json_extract(payload,'$.text')))>0
      AND NOT COALESCE(json_extract(payload,'$.revoked'),0)
      AND coalesce(json_extract(payload,'$.kind'),'') IN ('','text','voiceMessage')
      AND m.id NOT IN (SELECT message FROM memory_isolated_sources WHERE role_id=? AND revision IS NULL)
      AND NOT EXISTS (SELECT 1 FROM memory_source_map s JOIN memory_jobs j ON j.role_id=s.role_id AND j.id=s.job
        WHERE s.role_id=m.role_id AND s.message=m.id AND s.revision=m.revision AND j.state!='cancelled'
          ${exceptJob?'AND j.id!=?':''}
          ${this.prepared?'':"AND NOT (j.mode='manual' AND j.state='pending')"})
      AND NOT ${protectedAutomaticSource}${this.provenClaims()}`;
  }
  hasPendingAfter(role:string,after:number,since?:number){
    // Seek past the page cursor instead of walking this role's entire history on each poll.
    return !!this.db.prepare(`SELECT 1 FROM messages m NOT INDEXED WHERE m.rowid>? AND ${this.pendingFilter(since!==undefined)} LIMIT 1`)
      .get(after,role,...(since===undefined?[]:[since]),role);
  }
  // A stale candidate can outlive a cancelled job. Its presence cannot grant
  // extraction rights for a message already claimed by an unproven job.
  private provenClaims(){
    return this.account?` AND NOT EXISTS (SELECT 1 FROM memory_source_map claim INDEXED BY memory_message_source
      WHERE claim.role_id=m.role_id AND claim.message IN (
        SELECT m.id UNION ALL SELECT sibling.id FROM messages sibling
        WHERE sibling.role_id=m.role_id AND sibling.turn_id=m.turn_id) AND NOT EXISTS (
        SELECT 1 FROM memory_current_jobs proof WHERE proof.role_id=claim.role_id AND proof.id=claim.job))`:'';
  }
  private spaceFilter(role:string){
    if(!this.account)return {sql:'',args:[]};
    return {sql:' AND (SELECT gs.space FROM memory_space_sources gs WHERE gs.role_id=m.role_id AND gs.message=m.id)=?',
      args:[spaceId(this,role)]};
  }
  pending(role:string,countOnly=false,since?:number){
    const grant=this.spaceFilter(role);
    return this.db.prepare(`SELECT ${countOnly?"count(*) AS total":"id,created_at"} FROM messages m WHERE ${this.pendingFilter(since!==undefined)}
      ${grant.sql} ${countOnly?"":"ORDER BY ordinal,bubble,id LIMIT 40"}`).all(role,...(since===undefined?[]:[since]),role,...grant.args);
  }
  private finalizedReply(){
    return `EXISTS (SELECT 1 FROM messages r WHERE r.role_id=m.role_id
      AND r.turn_id=m.turn_id AND r.author IN ('char','assistant') AND r.source_ordinal IS NULL
      AND r.deleted=0 AND r.replaced_by_attempt IS NULL AND NOT ${this.eventSourceSql('r')}
      AND NOT COALESCE(json_extract(r.payload,'$.revoked'),0)
      AND coalesce(json_extract(r.payload,'$.kind'),'') IN ('','text','voiceMessage')
      AND length(trim(json_extract(r.payload,'$.text')))>0
      AND NOT EXISTS (SELECT 1 FROM memory_detached_replies d WHERE d.role_id=r.role_id AND d.message=r.id))`;
  }
  // Unpaired history can provide context. A turn that lost its reply cannot
  // reappear as background after its candidate or claim is filtered out.
  private lostReply(){
    return `m.author='user' AND EXISTS (SELECT 1 FROM messages r WHERE r.role_id=m.role_id
      AND r.turn_id=m.turn_id AND r.author IN ('char','assistant')) AND NOT ${this.finalizedReply()}`;
  }
  hasQueuedSpace(space:string){
    // Candidate.space is the runtime key. The message grant pins its actual destination.
    const roles=this.db.prepare(`SELECT DISTINCT q.role_id FROM memory_candidates q
      JOIN memory_space_sources s ON s.role_id=q.role_id AND s.message=q.message
      JOIN memory_runtime_registry r ON r.role_id=q.role_id AND r.space=q.space
      WHERE s.space=?`).all(space);
    if(!roles.length)return false;
    const pending=this.db.prepare(`SELECT 1 FROM messages m JOIN memory_candidates q
      ON q.role_id=m.role_id AND q.message=m.id AND q.revision=m.revision
      JOIN memory_space_sources s ON s.role_id=q.role_id AND s.message=q.message AND s.space=?
      WHERE ${this.pendingFilter()} AND m.author='user' AND (q.selected=1 OR ${this.finalizedReply()}) LIMIT 1`);
    return roles.some(r=>pending.get(space,r.role_id,r.role_id));
  }
  candidatesFor(role:string,completed=false,since?:number,includeSelected=true){
    if(!this.active(role))return [];
    const grant=this.spaceFilter(role);
    const filter=this.pendingFilter(since!==undefined)+grant.sql;
    const reply=completed?`AND (q.selected=1 OR ${this.finalizedReply()})`:'';
    return this.db.prepare(`SELECT m.id,m.revision,json_extract(m.payload,'$.text') text${completed?',q.selected,q.stamp,m.ordinal':''}
      FROM messages m ${completed?'JOIN memory_candidates q ON q.role_id=m.role_id AND q.message=m.id AND q.revision=m.revision AND q.space=?':''}
      WHERE ${filter} AND m.author='user' ${reply} ${completed&&!includeSelected?'AND q.selected=0':''}
      ${completed?'':'AND NOT EXISTS (SELECT 1 FROM memory_candidates q WHERE q.role_id=m.role_id AND q.message=m.id AND q.revision=m.revision AND q.selected=1)'}
      ORDER BY ${completed?'q.stamp,m.ordinal':'m.ordinal DESC'},m.bubble,m.id LIMIT ${completed?20:100}`)
      .all(...(completed?[this.activeSpace(role)]:[]),role,...(since===undefined?[]:[since]),role,...grant.args) as {id:string;revision:number;text:string;selected?:number;stamp?:number;ordinal?:number}[];
  }
  private background(role:string,job:string,messages:Source[],remaining:number){
    const policy=this.permissions(role);
    if(!this.account||!policy.read||!policy.value.retrieve||!messages.length||messages.some(m=>m.author!=='user'))return [];
    const rows=this.db.prepare(`SELECT m.id FROM messages m JOIN messages last
      ON m.role_id=last.role_id AND last.id=? WHERE m.role_id=? AND (m.ordinal<=last.ordinal OR m.turn_id=last.turn_id)
      AND m.source_ordinal IS NULL AND m.deleted=0 AND m.replaced_by_attempt IS NULL
      AND NOT (${this.lostReply()})
      AND NOT EXISTS(SELECT 1 FROM memory_candidates q WHERE q.role_id=m.role_id AND q.message=m.id AND q.selected=1)
      AND NOT EXISTS(SELECT 1 FROM memory_source_map sm JOIN memory_jobs j ON j.role_id=sm.role_id AND j.id=sm.job
        WHERE sm.role_id=m.role_id AND sm.message=m.id AND j.mode='selected' AND j.state!='cancelled')
      ORDER BY m.ordinal DESC,m.bubble DESC,m.id DESC LIMIT 48`).all(messages.at(-1)!.id,role);
    const candidates=new Set(messages.map(m=>m.id));
    const context:Source[]=[];
    for(const r of sourceWindow(this,role,{ids:rows.map(r=>String(r.id)),exceptJob:job}).reverse()){
      if(r.reason||candidates.has(r.id))continue;
      if(context.length+messages.length>=48)break;
      const size=Buffer.byteLength(JSON.stringify({author:r.author,text:r.text}))+1;
      if(size>remaining)break;
      remaining-=size;
      context.push({id:r.id,revision:r.revision,author:r.author,text:r.text});
    }
    return context.reverse();
  }
  queueSelected(role:string,selection:{id:string;revision:number}[]){
    const policy=this.permissions(role);
    if(!policy.auto||!policy.read||!this.mayExtract(role))return fail(403,'memory_write_disabled');
    this.repo.transaction(()=>{
      const chosen=new Map(selection.map(r=>[r.id,r.revision]));
      const rows=this.candidatesFor(role).filter(r=>chosen.get(r.id)===r.revision);
      if(!selection.length||selection.length>20||rows.length!==selection.length)return fail(409,'memory_stale');
      const originals=sourceWindow(this,role,{ids:rows.map(r=>r.id)});
      if(originals.length!==rows.length||originals.some(r=>r.reason))return fail(409,'memory_stale');
      const save=this.db.prepare(`INSERT INTO memory_candidates VALUES(?,?,?,?,1,?)
        ON CONFLICT(space,role_id,message) DO UPDATE SET selected=1,revision=excluded.revision,stamp=excluded.stamp`);
      for(const r of originals)save.run(this.activeSpace(role),role,r.id,r.revision,sourceTime(r.createdAt));
    });
  }
  private busySpaces=new Set<string>();
  // The registry UUID scopes native receipts. The effective binding scopes the
  // queue, including messages claimed before a switch or a process restart.
  private conversation(role:string,now:number){
    const {read,value}=this.permissions(role);
    const fresh=this.candidatesFor(role,true,undefined,read).map(m=>({...m,job:'',total:1,expires:undefined,independentRetry:false}));
    const retries=this.db.prepare(`SELECT j.id,j.mode,j.state,j.created,j.candidates IS NOT NULL OR EXISTS(
        SELECT 1 FROM memory_write_records r WHERE r.role_id=j.role_id AND r.job=j.id) AS saved,
        (SELECT count(*) FROM memory_source_map s WHERE s.role_id=j.role_id AND s.job=j.id) AS total
      FROM memory_current_jobs j WHERE j.role_id=? AND j.destination=? AND j.mode IN ('auto','selected') AND (j.mode!='selected' OR ?)
      AND (j.state='pending' OR (j.state='failed' AND ? AND j.attempts<3 AND j.retry_at<=?
        AND j.created>=?))
      ORDER BY j.created,j.id`).all(role,spaceId(this,role),+read,+value.retry,now,now-86400000);
    const prior=retries.flatMap(r=>{
      const job=String(r.id),selected=Number(r.mode==='selected');
      const sources=this.eligibleRetrySources(role,job,true,!selected);
      if(!sources.length||r.saved&&sources.length!==r.total)return [];
      if(selected&&sourceWindow(this,role,{ids:sources.map(s=>String(s.id)),exceptJob:job})
        .some(s=>s.reason||s.author!=='user'))return [];
      return sources.map(s=>({id:String(s.id),revision:Number(s.revision),stamp:Number(s.stamp),
        ordinal:Number(s.ordinal),selected,job,total:Number(r.total),
        independentRetry:!selected&&r.state==='failed'&&sources.length===Number(r.total),
        expires:r.state==='failed'?Number(r.created)+86400000:undefined}));
    });
    return [...prior,...fresh].sort((a,b)=>Number(a.stamp)-Number(b.stamp)||Number(a.ordinal)-Number(b.ordinal));
  }
  // Repartition only unextracted work. Preserve the old map for audit and
  // inherit the exact attempts and deadline on both children in this claim.
  private splitClaim(role:string,job:string,head:{id:string;revision:number}[],tail:{id:string;revision:number}[]){
    const changed=this.db.prepare(`SELECT mode,state,created,attempts,retry_at FROM memory_jobs WHERE role_id=? AND id=?
      AND state IN ('pending','failed') AND candidates IS NULL
      AND NOT EXISTS(SELECT 1 FROM memory_write_records WHERE role_id=? AND job=?)`).get(role,job,role,job);
    if(!changed)return;
    this.db.prepare("UPDATE memory_jobs SET state='cancelled' WHERE role_id=? AND id=?").run(role,job);
    const copy=(rows:typeof head)=>{
      const id=randomUUID();
      this.db.prepare(`INSERT INTO memory_jobs(role_id,id,mode,state,created,attempts,retry_at)
        VALUES(?,?,?,?,?,?,?)`).run(role,id,changed.mode,changed.state,
        changed.created,changed.attempts,changed.retry_at);
      for(const row of rows)this.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(role,id,row.id,row.revision);
      this.bindJob(role,id);
      return id;
    };
    if(tail.length)copy(tail);
    return copy(head);
  }
  private plans(space:string,allowed:(role:string)=>boolean,now:number){
    return members(this,space).map(m=>String(m.id)).filter(r=>allowed(r)&&this.permissions(r).auto&&
      this.mayAutoWrite(r)&&this.mayExtract(r)).map(role=>({role,rows:this.conversation(role,now)}));
  }
  spaceProgress(role:string,allowed:(role:string)=>boolean){
    return this.queueState(role,allowed).count;
  }
  queueState(role:string,allowed:(role:string)=>boolean){
    if(!allowed(role)||!this.active(role)||!this.permissions(role).auto)return {count:0,retrying:false};
    const plans=this.plans(spaceId(this,role),allowed,Date.now());
    const count=plans.reduce((n,chat)=>n+chat.rows.length,0);
    return {count:Math.min(5,count),retrying:plans.some(c=>c.rows.some(r=>r.independentRetry))};
  }
  // No credentials, model calls or job claims in the minute timer. Leave a
  // ready space due until an authorized request can actually take the work.
  dueSpaces(allowed:(role:string)=>boolean){
    const now=Date.now(),spaces=new Set<string>();
    for(const row of this.db.prepare('SELECT role_id FROM memory_runtime_registry').all()){
      const role=String(row.role_id);
      if(allowed(role)&&this.permissions(role).auto)spaces.add(spaceId(this,role));
    }
    const due=new Set<string>();
    for(const space of spaces){
      if(this.busySpaces.has(space))continue;
      const clock=spaceClock(this,space);
      if(clock.due!==undefined&&clock.due>now)continue;
      const plans=this.plans(space,allowed,now);
      const count=plans.reduce((n,c)=>n+c.rows.length,0);
      const work=!!this.extractor.maintain&&plans.some(c=>needsMaintenance(this,c.role));
      const retrying=plans.some(c=>c.rows.some(r=>r.independentRetry));
      if(clock.due!==undefined&&(count>=5||retrying||work))due.add(space);
      else if(count||work||clock.due!==undefined)this.repo.transaction(()=>clock.advance(now));
    }
    return due;
  }
  claimSpace(role:string,scheduled=true,allowed:(role:string)=>boolean=()=>true){
    const space=spaceId(this,role),now=Date.now();
    const result:{role:string;job:string;expires?:number;selected:boolean}[]=[];
    if(!this.modelReady('memory-organize'))return result;
    this.prepareWrite();
    return this.repo.transaction(()=>{
      const clock=spaceClock(this,space);
      if(scheduled&&clock.due!==undefined&&clock.due>now)return result;
      const chats=this.plans(space,allowed,now);
      if(!chats.length)return result;
      if(scheduled){
        clock.advance(now);
        if(clock.due===undefined)return result;
      }
      const belowThreshold=chats.reduce((n,c)=>n+c.rows.length,0)<5;
      if(belowThreshold&&!scheduled)return result;
      for(const chat of chats){
        // A failed automatic job already met the threshold when first claimed.
        const {role}=chat;
        const rows=belowThreshold?chat.rows.filter(r=>r.independentRetry):chat.rows;
        const batch=rows.slice(0,20);
        for(const selected of [true,false]){
          const group=batch.filter(r=>!!r.selected===selected);
          for(const job of new Set(group.map(r=>r.job).filter(Boolean))){
            const tail=rows.slice(20).filter(r=>r.job===job);
            const head=group.filter(r=>r.job===job);
            const id=head.length!==head[0].total?this.splitClaim(role,job,head,tail):job;
            if(id)result.push({role,job:id,selected,expires:head[0].expires});
          }
          const pending=group.filter(r=>!r.job);
          if(!pending.length)continue;
          const job=this.enqueue(role,undefined,undefined,{selected,rows:pending});
          if(job)result.push({role,job,selected});
        }
      }
      return result;
    });
  }
  async checkSpace(anchor:string,scheduled:boolean,allowed:(role:string)=>boolean,signal?:AbortSignal){
    const space=spaceId(this,anchor);
    if(this.busySpaces.has(space))return;
    this.busySpaces.add(space);
    try{
      const valid=(role:string)=>!signal?.aborted&&this.active(role)&&spaceId(this,role)===space&&allowed(role);
      if(!valid(anchor))return;
      const due=spaceClock(this,space).due;
      const jobs=this.claimSpace(anchor,scheduled,valid);
      if(!jobs.length&&scheduled&&due!==undefined&&due<=Date.now()&&this.extractor.maintain&&this.modelReady('memory-organize',true)){
        const candidate=this.plans(space,valid,Date.now()).find(c=>needsMaintenance(this,c.role));
        if(candidate){
          const {role}=candidate;
          const current=()=>valid(role)&&this.mayAutoWrite(role)&&this.mayExtract(role)&&this.modelReady('memory-organize',true);
          try{
            await maintainNotes(this,role,current,(records,job,check)=>this.extractor.maintain!(records,{role,job,check,signal,verifySend:true}));
          }catch(error){if(!signal?.aborted)throw error}
        }
      }
      let failure:unknown;
      for(const {role,job,selected,expires} of jobs){
        // Retain the original deadline across waits and state changes. This
        // callback runs before the OB lease and again on model dispatch.
        const check=()=>{
          if(expires!==undefined&&Date.now()>expires)return fail(409,'memory_stale');
          if(!selected&&this.db.prepare(`SELECT 1 FROM memory_source_map s JOIN messages m
            ON m.role_id=s.role_id AND m.id=s.message WHERE s.role_id=? AND s.job=?
            AND NOT ${this.finalizedReply()} LIMIT 1`).get(role,job))return fail(409,'memory_stale');
          if(!valid(role)||!this.permissions(role).auto||!this.mayAutoWrite(role)||!this.mayExtract(role)||
            !this.modelReady('memory-organize'))fail(403,'memory_extraction_paused');
        };
        if(!valid(role))continue;
        try{check();await this.execute(role,job,false,check,signal)}
        catch(error){failure??=error}
      }
      if(failure&&!scheduled)throw failure;
      return jobs.length;
    }finally{this.busySpaces.delete(space)}
  }
  enqueue(role:string,message?:string,since?:number,claimed?:{selected:boolean;rows:{id:string;revision:number}[]}){
    const {auto,value}=this.permissions(role);
    if(this.account&&!message&&!claimed)return fail(403,'memory_forbidden');
    if(message&&!this.source(role,message))throw Error('Invalid source');
    if(!message&&!auto)throw Error('Automatic writing disabled');
    if(!message&&(!this.mayExtract(role)||!this.modelReady('memory-organize')))return fail(403,'memory_extraction_paused');
    this.prepareWrite();
    const record=(sources:Source[],state:string)=>{
      const job=randomUUID();
      this.db.prepare('INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,?,?,?)')
        .run(role,job,message?'manual':claimed?.selected?'selected':'auto',state,Date.now());
      for(const source of sources){
        this.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(role,job,source.id,source.revision);
      }
      this.bindJob(role,job);
      return job;
    };
    const collect=()=>{
      const batch:Source[]=[];
      const rows=message?[{id:message}]:claimed?.rows??this.pending(role,false,since);
      for(const row of rows){
        const source=this.source(role,String(row.id));
        if(!source)throw Error('Invalid source');
        if('revision' in row&&source.revision!==row.revision)return fail(409,'memory_stale');
        if(!message&&extractionSize([...batch,source],value.selectionPreferences)>inputLimit){
          if(batch.length&&extractionSize([source],value.selectionPreferences)<=inputLimit)break;
          record([source],'oversize');
          continue;
        }
        batch.push(source);
        if(!this.account&&!claimed&&'interval' in value&&batch.length>=value.interval)break;
      }
      if(claimed)for(const r of batch)this.db.prepare('DELETE FROM memory_candidates WHERE space=? AND role_id=? AND message=? AND revision=?')
        .run(this.activeSpace(role),role,r.id,r.revision);
      return batch.length?record(batch,'pending'):undefined;
    };
    return this.repo.transaction(collect);
  }
  // Only a confirmed failed extraction can be subdivided. Keep its source map
  // for audit, and never restart the automatic attempt allowance on either half.
  private stopped(job:Record<string,unknown>){
    return job.mode==='auto'&&(Number(job.attempts)>=3||this.account&&Number(job.created)<Date.now()-86400000);
  }
  canSplit(job:Record<string,unknown>){
    return job.mode==='auto'&&job.state==='failed'&&job.candidates===null&&Number(job.n)>1&&
      !job.written&&this.stopped(job);
  }
  private eligibleRetrySources(role:string,job:string,bound=false,requireReply=false){
    // Keep the claim while checking it. Any other job for this exact revision
    // still takes precedence, including a later manual save.
    const grant=bound?this.spaceFilter(role):{sql:'',args:[]};
    return this.db.prepare(`SELECT m.id,m.revision,m.ordinal,memory_source_time(m.created_at) stamp FROM memory_source_map old JOIN messages m
      ON m.role_id=old.role_id AND m.id=old.message AND m.revision=old.revision
      WHERE old.role_id=? AND old.job=? AND ${this.pendingFilter(false,true)} ${grant.sql}
      ${requireReply?`AND m.author='user' AND ${this.finalizedReply()}`:''} ORDER BY m.ordinal,m.bubble,m.id`)
      .all(role,job,role,role,job,...grant.args);
  }
  splitFailed(role:string,job:string){
    this.requireJob(role,job);
    if(!this.permissions(role).auto)return fail(403,'memory_write_disabled');
    this.repo.transaction(()=>{
      const prior=this.db.prepare(`SELECT j.*,
        (SELECT count(*) FROM memory_source_map s WHERE s.role_id=j.role_id AND s.job=j.id) n,
        EXISTS(SELECT 1 FROM memory_write_records r WHERE r.role_id=j.role_id AND r.job=j.id) written
        FROM memory_jobs j WHERE role_id=? AND id=?`).get(role,job);
      if(!prior||!this.canSplit(prior))return fail(409,'memory_job_state');
      const eligible=this.eligibleRetrySources(role,job);
      if(!eligible.length)return fail(409,'memory_stale');
      this.db.prepare("UPDATE memory_jobs SET state='cancelled' WHERE role_id=? AND id=?").run(role,job);
      const half=Math.ceil(eligible.length/2);
      for(const group of [eligible.slice(0,half),eligible.slice(half)]){
        if(!group.length)continue;
        const id=randomUUID();
        this.db.prepare(`INSERT INTO memory_jobs(role_id,id,mode,state,created,attempts,retry_at)
          VALUES(?,?,'auto','failed',?,?,?)`).run(role,id,prior.created,prior.attempts,prior.retry_at);
        for(const row of group)this.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(role,id,row.id,row.revision);
        this.bindJob(role,id);
      }
    });
  }
  suggestForReview(role:string,source:Source,domain:'preference'|'fact',verify:()=>void){
    this.repo.transaction(()=>{
      verify();
      const {auto,value}=this.permissions(role);
      if(!auto||!value.review||!['preference','fact'].includes(domain)||source.author!=='user'||notePrivacyBoundary(source.text)||
        !isDeepStrictEqual(source,this.source(role,source.id))||!this.pending(role).some(r=>r.id===source.id))return;
      const job=randomUUID();
      const batch=candidates.parse([{title:Array.from(source.text.trim()).slice(0,10).join(''),
        content:source.text,domain,importance:5,sources:[source.id]}]);
      this.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created,candidates) VALUES(?,?,'auto','review',?,?)")
        .run(role,job,Date.now(),JSON.stringify(batch));
      this.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(role,job,source.id,source.revision);
      this.bindJob(role,job);
    });
  }
  // The foreground model already extracted this candidate. Never enqueue a second
  // model call or hand an interrupted foreground operation to the scheduler.
  async rememberFromChat(role:string,turn:string,message:string,
    item:{title:string;content:string;domain:typeof domains[number]},check:()=>void,previous?:Bucket,
    verifiedUpdate?:(row:Bucket)=>void
  ):Promise<{status:'saved'|'updated'|'unchanged'|'unavailable';id?:string;reason?:'historical_turn'}>{
    const denied={status:'unavailable'} as const;
    try{
      const source=this.source(role,message);
      if(!source||source.author!=='user'||!turn||automaticMemoryBoundary(source.text))return denied;
      const {domain}=item,title=item.title.normalize().trim().replace(/\s+/g,' '),content=item.content.trim();
      if(!title||title.length>20||!content||content.length>4000||!domains.includes(domain))return denied;
      const prior=previous&&structuredClone(previous);
      const turnDigest=hash(JSON.stringify([role,turn]));
      const job=(this.account?'space-chat-':'chat-')+turnDigest;
      if(this.account&&this.db.prepare(`SELECT 1 FROM memory_intents WHERE role_id=? AND fingerprint=?
        UNION ALL SELECT 1 FROM memory_jobs WHERE role_id=? AND id=?`).get(role,'chat-'+turnDigest,role,'chat-'+turnDigest))
        return {...denied,reason:'historical_turn'};
      const destination=this.account?spaceId(this,role):undefined;
      if(this.account&&(this.db.prepare('SELECT space FROM memory_space_sources WHERE role_id=? AND message=?')
          .get(role,message)?.space??'private:'+role)!==destination)return denied;
      const guard=()=>{
        check();
        const {read,auto,value}=this.permissions(role);
        const now=this.source(role,message);
        if(destination!==(this.account?spaceId(this,role):undefined)||!auto||!value.write||value.review||(prior&&(!read||locked(this,role,prior.id)))||!isDeepStrictEqual(source,now)||
          !this.db.prepare('SELECT 1 FROM messages WHERE role_id=? AND id=? AND turn_id=?').get(role,message,turn))
          throw Error('Memory write no longer authorized');
      };
      guard();
      const fingerprint=fingerprintOf(content);
      const request=hash(JSON.stringify([job,message,source.revision,title,content,domain,prior&&this.digest(role,prior),
        ...this.account?[]:[prior?.pinned,prior?.anchor],prior?.importance,prior?.created]));
      return await this.run(role,job,async ob=>{
        guard();
        const rows=ob?await ob.list():[];
        guard();
        const visible=(row:Bucket)=>!row.hidden&&!row.archived&&row.domain.length===1&&row.domain[0]===domain;
        const backed=evidenceGuard(this,role);
        const native=(row:Bucket)=>visible(row)&&this.clearance(role,row)==='native'&&backed(row.id);
        const matches=(row:Bucket)=>visible(row)&&row.title===title&&row.content===content;
        // A turn owns one durable intent, independent of the provider attempt id.
        // A lost response can be reconciled by read-back, never by blind replay.
        const intent=this.db.prepare('SELECT nonce FROM memory_intents WHERE role_id=? AND fingerprint=?').get(role,job);
        const [signature,nonce]=String(intent?.nonce??'').split(':');
        if(intent&&signature!==request)return denied;
        const scope=receiptScope(this,role);
        const receipt=this.account
          ? this.db.prepare(`SELECT r.bucket FROM memory_live_receipts r ${scope.join}
              WHERE r.role_id=? AND r.job=? AND task.mode='auto'`).get(...scope.args,role,job)
          : this.db.prepare('SELECT bucket FROM memory_write_records WHERE role_id=? AND job=?').get(role,job);
        if(receipt&&destination){
          const saved=materials(this,role,[String(receipt.bucket)])[0];
          return saved?.space===destination&&saved.authorized&&!saved.archived&&saved.title===title&&saved.content===content&&saved.domain===domain?
            {status:'unchanged' as const,id:saved.id}:denied;
        }
        if(receipt){
          const saved=rows.find(row=>row.id===receipt.bucket);
          return saved&&native(saved)&&matches(saved)?{status:'unchanged' as const,id:saved.id}:denied;
        }
        const tag=nonce||'n'+hash(randomUUID()).slice(0,16);
        const reserve=()=>{
          guard();
          this.prepareWrite();
          this.repo.transaction(()=>{
            // Claim the message before OB dispatch so the background extractor cannot
            // pick it up while the write or its receipt is still outstanding.
            if(this.db.prepare(`SELECT 1 FROM memory_source_map s JOIN memory_jobs j ON j.role_id=s.role_id AND j.id=s.job
              WHERE s.role_id=? AND s.message=? AND s.revision=? AND j.state!='cancelled'`).get(role,message,source.revision))
              throw Error('Memory source already claimed');
            this.db.prepare('INSERT INTO memory_intents VALUES(?,?,?)').run(role,job,request+':'+tag);
            this.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created,attempts) VALUES(?,?,'auto','dispatched',?,1)").run(role,job,Date.now());
            this.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(role,job,message,source.revision);
          });
        };
        if(destination){
          if(intent||(this.db.prepare('SELECT space FROM memory_space_sources WHERE role_id=? AND message=?').get(role,message)?.space??'private:'+role)!==destination)return denied;
          return this.repo.transaction(()=>{
            reserve();
            this.bindJob(role,job);
            const edit=()=>{
              if(!prior||!this.editableCandidates(role,[prior]).has(prior))return fail(403,'memory_forbidden');
              const m=materials(this,role,[prior.id])[0];
              if(!m||!isDeepStrictEqual(materialRows([m])[0],prior))return fail(409,'memory_stale');
              const updated={...m,title,content,domain,version:m.version+1,updated:Date.now()};
              saveMaterial(this,role,updated);
              return {id:m.id,status:'updated' as const};
            };
            const {id,status}=prior?edit():storeSharedExtraction(this,role,destination,{title,content,domain,importance:6},[],undefined,false,message);
            this.db.prepare('INSERT INTO memory_write_records VALUES(?,?,?,?,?)').run(role,job,fingerprint,id,JSON.stringify([message]));
            this.db.prepare("UPDATE memory_jobs SET state='done' WHERE role_id=? AND id=?").run(role,job);
            this.db.prepare('INSERT INTO memory_native_jobs VALUES(?,?)').run(role,job);
            return {status,id};
          });
        }
        if(!ob)return denied;
        const duplicates=rows.filter(row=>fingerprintOf(row.content)===fingerprint);
        if(!intent&&!duplicates.length&&this.previouslyRecorded(role,fingerprint))return denied;
        let result:Bucket|undefined,status:'saved'|'updated'|'unchanged'='unchanged';
        if(prior){
          if(!native(prior)||duplicates.some(row=>row.id!==prior.id))return denied;
          const current=rows.find(row=>row.id===prior.id);
          const expected={...prior,title,content};
          if(!current||!isDeepStrictEqual(current,intent?expected:prior))return denied;
          result=current;
          if(!intent&&matches(current))reserve();
          else if(!intent){
            await ob.update(current.id,{title,content},reserve);
            result=await ob.get(current.id);
            if(!result||!isDeepStrictEqual(result,expected))return denied;
            verifiedUpdate?.(result);
            status='updated';
          }
        }else if(duplicates.length&&!intent){
          if(duplicates.length!==1||!native(duplicates[0])||!matches(duplicates[0]))return denied;
          reserve();
          result=duplicates[0];
        }else{
          if(!intent)await ob.hold(content,title,domain,6,tag,reserve);
          const observed=intent?rows:await ob.list();
          const tagged=observed.filter(row=>row.tags.includes(tag));
          if(tagged.length!==1||!matches(tagged[0])||
             this.db.prepare('SELECT 1 FROM memory_clearance WHERE role_id=? AND bucket=?').get(role,tagged[0].id))return denied;
          result=tagged[0];
          status='saved';
        }
        if(!result)return denied;
        guard();
        const bucket=result;
        this.repo.transaction(()=>{
          if(!this.db.prepare("UPDATE memory_jobs SET state='done' WHERE role_id=? AND id=? AND state='dispatched'").run(role,job).changes)
            throw Error('Memory write not pending');
          this.db.prepare('INSERT INTO memory_write_records VALUES(?,?,?,?,?)').run(role,job,fingerprint,bucket.id,JSON.stringify([message]));
          if(prior)saveVersion(this,role,prior,bucket,job);
          this.recordDecision(role,bucket,'native');
        });
        return {status,id:bucket.id};
      });
    }catch{return denied}
  }
  private senseExpiry?:NodeJS.Timeout;
  // Device-mode accounts do not run the automatic memory scheduler when offline.
  // Expire drafts independently, even when no browser or OB runtime is active.
  pruneSense(){
    clearTimeout(this.senseExpiry);
    const due=this.db.prepare("SELECT min(created) AS at FROM memory_jobs WHERE mode='sense' AND candidates IS NOT NULL AND state!='done'");
    const cutoff=Date.now()-86400000;
    let at=due.get()?.at;
    if(typeof at==='number'&&at<=cutoff){
      this.repo.transaction(()=>this.db.prepare(`UPDATE memory_jobs SET state='cancelled',candidates=NULL
        WHERE mode='sense' AND candidates IS NOT NULL AND state!='done' AND created<=?`).run(cutoff));
      at=due.get()?.at;
    }
    if(typeof at!=='number')return;
    const sweep=()=>{
      try{this.pruneSense()}
      catch{this.senseExpiry=setTimeout(sweep,60000).unref()}
    };
    this.senseExpiry=setTimeout(sweep,Math.max(1,at-cutoff)).unref();
  }
  private senseAllowed(role:string,occurredAt:number){
    const profile=this.repo.get('char',role);
    const age=Date.now()-occurredAt;
    return !!profile&&JSON.parse(profile.payload).permissions?.[14]===true&&
      age>=0&&age<86400000&&this.active(role)&&this.permissions(role).auto&&this.mayAutoWrite(role);
  }
  // A character may form a memory without a conversation. Keep only the semantic
  // candidate and an opaque event receipt, never a synthetic message or sensor payload.
  async rememberSense(role:string,eventId:string,occurredAt:number,summary:string,valid:()=>boolean){
    const content=summary.trim();
    if(!eventId.trim()||!Number.isSafeInteger(occurredAt)||!content||content.length>240||
       !safeSenseText(content)||!valid()||!this.senseAllowed(role,occurredAt))return;
    this.prepareWrite();
    const source='sense-'+hash(JSON.stringify([role,eventId]));
    const job=randomUUID();
    const item:Candidate={content,title:Array.from(content).slice(0,10).join(''),domain:'event',importance:6,sources:[source]};
    const claimed=this.repo.transaction(()=>{
      if(!this.db.prepare('INSERT OR IGNORE INTO memory_intents VALUES(?,?,?)').run(role,source,job).changes)return false;
      this.db.prepare("INSERT INTO memory_jobs(role_id,id,mode,state,created,candidates) VALUES(?,?,'sense','pending',?,?)")
        .run(role,job,occurredAt,JSON.stringify([item]));
      this.bindJob(role,job,source);
      return true;
    });
    if(!claimed)return;
    this.pruneSense();
    await this.execute(role,job,false,()=>{
      if(!valid())throw Error('Sense event no longer authorized');
    });
  }
  private previouslyRecorded(role:string,fingerprint:string){
    return !!this.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND fingerprint=?').get(role,fingerprint)||
      !this.account&&this.db.prepare("SELECT json_extract(previous,'$.content') AS text FROM memory_versions WHERE role_id=?").all(role)
        .some(v=>typeof v.text==='string'&&fingerprintOf(v.text)===fingerprint);
  }
  // OB coalesces equal text. Only a new, fully checked verbatim save can prove
  // an unmodified bucket again. A partially stale multi-source claim stays
  // invalid as a unit, and old receipts remain in the exclusion ledger.
  private renewEvidence(role:string,job:string,bucket:Bucket,item:Candidate){
    const stale=staleReceipts(this).all(role,bucket.id);
    if(!stale.length)return false;
    const manual=this.db.prepare("SELECT 1 FROM memory_jobs WHERE role_id=? AND id=? AND mode='manual'").get(role,job);
    const altered=this.db.prepare(`SELECT 1 FROM memory_versions WHERE role_id=? AND bucket=?
      UNION ALL SELECT 1 FROM memory_facts WHERE role_id=? AND bucket=?
      UNION ALL SELECT 1 FROM memory_edges WHERE role_id=? AND (source=? OR target=?) LIMIT 1`)
      .get(role,bucket.id,role,bucket.id,role,bucket.id,bucket.id);
    if(!manual||item.sources.length!==1||this.source(role,item.sources[0])?.text!==item.content||
       bucket.hidden||bucket.archived||this.clearance(role,bucket)!=='native'||locked(this,role,bucket.id)||altered||
       bucket.content!==item.content||bucket.title!==item.title||bucket.domain.length!==1||bucket.domain[0]!==item.domain)
      return fail(409,'memory_change_unconfirmed');
    const detach=this.db.prepare('INSERT INTO memory_detached_receipts VALUES(?,?,?)');
    for(const old of stale)detach.run(role,old.job,old.fingerprint);
    return true;
  }
  private async write(role:string,job:string,ob:OBAdapter,item:Candidate,check:(dispatch?:boolean)=>void,finishRenewal:()=>void,prior?:Bucket,
      inspect?:(rows:Bucket[])=>void,targets?:Map<string,Bucket>){
    const fingerprint=fingerprintOf(item.content);
    // A durable random intent permits recovery after hold, never adoption by text alone.
    const tag=this.repo.transaction(()=>{
      this.db.prepare('INSERT OR IGNORE INTO memory_intents VALUES(?,?,?)').run(role,fingerprint,'n'+hash(randomUUID()).slice(0,16));
      return String(this.db.prepare('SELECT nonce FROM memory_intents WHERE role_id=? AND fingerprint=?').get(role,fingerprint)?.nonce);
    });
    if(this.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND job=? AND fingerprint=?').get(role,job,fingerprint))return;
    // Reusing an approved hidden bucket preserves the user's choice across repeated saves.
    const find=async()=>{
      const snapshot=await ob.list();
      inspect?.(snapshot);
      const matches=snapshot.filter(row=>fingerprintOf(row.content)===fingerprint);
      if(!matches.length)return;
      const row=matches[0];
      if(matches.length!==1||row.archived||retired(this,role).has(row.id))return fail(409,'memory_change_unconfirmed');
      if(this.clearance(role,row)==='native'||(!row.hidden&&row.tags.includes(tag)&&
        !this.db.prepare('SELECT 1 FROM memory_clearance WHERE role_id=? AND bucket=?').get(role,row.id)))return row;
      return fail(409,'memory_change_unconfirmed');
    };
    let bucket=await find();
    if(!bucket){
      check();
      if(this.previouslyRecorded(role,fingerprint))return fail(409,'memory_change_unconfirmed');
      await ob.hold(item.content,item.title,item.domain,item.importance,tag,()=>check(true));
      bucket=await find();
    }
    if(!bucket)throw Error('Write not confirmed');
    check();
    const renewed=this.repo.transaction(()=>{
      const renew=this.renewEvidence(role,job,bucket,item);
      this.db.prepare('INSERT OR IGNORE INTO memory_write_records VALUES(?,?,?,?,?)').run(role,job,fingerprint,bucket.id,JSON.stringify(item.sources));
      this.recordDecision(role,bucket,'native');
      persistProposal(this,role,bucket,item,job,prior,targets);
      if(renew){
        if(!evidenceGuard(this,role)(bucket.id))return fail(409,'memory_change_unconfirmed');
        this.stages.invalidateRecord(role,bucket.id);
        finishRenewal();
      }
      return renew;
    });
    if(renewed)this.advanceRevision(role);
    return renewed;
  }
  async execute(role:string,job:string,approved=false,authorize?:()=>void,signal?:AbortSignal,accountPoll=false){
    const checkExtraction=()=>{
      signal?.throwIfAborted();
      this.requireJob(role,job);
      const row=this.db.prepare('SELECT mode,state,created,candidates,attempts,retry_at FROM memory_jobs WHERE role_id=? AND id=?').get(role,job);
      if((row?.mode==='auto'||row?.mode==='selected')&&((!row.candidates&&(!this.mayExtract(role)||!this.modelReady('memory-organize')))||(!authorize&&!this.mayAutoWrite(role))))fail(403,'memory_extraction_paused');
      if(row?.mode==='history'){
        const p=this.permissions(role);
        if(!authorize||!p.read||!p.value.retrieve||!this.mayExtract(role))fail(403,'memory_extraction_paused');
        if(this.account){
          const grouped=this.db.prepare(`SELECT json_extract(plan,'$.cancelled') cancelled FROM memory_rebuilds r,json_each(r.plan,'$.steps') s
            WHERE r.role_id=? AND json_extract(plan,'$.group') IS NOT NULL AND json_extract(s.value,'$.job')=?`).get(role,job);
          if(grouped&&(grouped.cancelled||!p.auto||!p.value.write))fail(403,'memory_extraction_paused');
        }
      }
      return row;
    };
    // Do not acquire an OB lease or consume an attempt for a paused extraction.
    const current=checkExtraction();
    const revision=this.revision(role);
    if(current&&this.jobState(current)!==current.state)return;
    let entered=false;
    return this.run(role,job,async ob=>{
      entered=true;
      const row=checkExtraction();
      if(!row||!(approved?row.state==='review':['pending','failed'].includes(String(row.state))||
         row.mode==='history'&&row.state==='ready'))return;
      const history=row.mode==='history';
      const preferences=this.permissions(role).value.selectionPreferences;
      const historyPlan=history?this.db.prepare("SELECT json_extract(plan,'$.preferences') AS pref FROM memory_rebuilds "+
        "WHERE role_id=? AND EXISTS(SELECT 1 FROM json_each(plan,'$.steps') WHERE json_extract(value,'$.job')=?)")
        .get(role,job):undefined;
      if(history&&historyPlan?.pref!==hash(preferences??''))return fail(409,'memory_stale');
      let invalidBinding=false;
      let dispatched=false;
      const verifyBinding=()=>{
        if(dispatched&&row.mode==='manual')return;
        try{authorize?.()}catch(error){invalidBinding=true;throw error}
      };
      const sources=this.db.prepare('SELECT * FROM memory_source_map WHERE role_id=? AND job=? ORDER BY rowid').all(role,job);
      const selected=row.mode==='selected';
      const organize=row.mode==='auto'||selected;
      const destination=this.account?spaceProfile(this,role):undefined;
      const grant=(id:string)=>this.db.prepare('SELECT space FROM memory_space_sources WHERE role_id=? AND message=?').get(role,id)?.space;
      const savedSpace=destination?this.db.prepare('SELECT destination FROM memory_current_jobs WHERE role_id=? AND id=?').get(role,job)?.destination:undefined;
      if(savedSpace&&savedSpace!==destination?.space)return fail(409,'memory_stale');
      const spaceBatch=destination&&savedSpace===destination.space;
      if(this.account&&history&&!this.db.prepare(`SELECT 1 FROM memory_rebuilds b,json_each(b.plan,'$.steps') s
        WHERE b.role_id=? AND json_extract(b.plan,'$.space')=? AND json_extract(s.value,'$.job')=?`)
        .get(role,destination!.space,job))return fail(409,'memory_legacy_unavailable');
      if(destination&&sources.some(s=>(grant(String(s.message))??'private:'+role)!==destination.space))
        return fail(409,'memory_stale');
      const profile=destination;
      if(destination&&!spaceBatch)return fail(409,'memory_stale');
      const extracting=organize&&row.candidates===null;
      const retrying=!selected&&extracting&&row.state==='failed';
      let expired=false,extractionStarted=false;
      let phase='source';
      let stale=false;
      let background:Source[]=[];
      const priorRows=new Map<string,Bucket>();
      let graph:ReturnType<typeof graphContext>|undefined;
      const agentContext:Organizer['context']={};
      let profileStatus:Batch['profileStatus']=!profile?.automatic?'off':profile.locked?'locked':'unavailable';
      const agentEnabled=!!spaceBatch&&!selected&&extracting&&
        (this.permissions(role).value as z.infer<typeof accountSettings>).organizerAgent;
      const mayCompare=()=>{
        const policy=this.permissions(role);
        return policy.read&&policy.value.retrieve&&policy.value.structure!==false&&(!agentEnabled||currentLookup(this,role));
      };
      const check=()=>{
        verifyBinding();
        this.requireJob(role,job);
        if(destination&&(spaceId(this,role)!==destination.space||
          sources.some(s=>(grant(String(s.message))??'private:'+role)!==destination.space)||
          background.some(m=>grant(m.id)!==destination.space)))
          throw Error('Memory space changed');
        if(agentContext.profile_markdown!==undefined&&!isDeepStrictEqual(profile,spaceProfile(this,role)))
          throw Error('Profile changed during analysis');
        if(agentEnabled&&(revision!==this.revision(role)||graph&&!mayCompare()))throw Error('Organizer permission revoked');
        graph?.verify();
        if(!this.active(role)||selected&&!this.permissions(role).read||organize&&(!this.permissions(role).auto||!authorize&&!this.mayAutoWrite(role)))throw Error('Disabled');
        if(background.length){
          const current=sourceWindow(this,role,{ids:background.map(r=>r.id),exceptJob:job});
          const policy=this.permissions(role);
          const lost=this.db.prepare(`SELECT 1 FROM messages m WHERE m.role_id=? AND m.id IN
            (SELECT value FROM json_each(?)) AND ${this.lostReply()} LIMIT 1`).get(role,JSON.stringify(background.map(r=>r.id)));
          if(lost||!policy.read||!policy.value.retrieve||current.length!==background.length||
            current.some((r,i)=>r.reason||r.id!==background[i].id||r.revision!==background[i].revision||r.text!==background[i].text)){
            stale=true;throw Error('Conversation changed');
          }
        }
        if(priorRows.size&&(!mayCompare()||factRows(this,role,[...priorRows.values()],true).length!==priorRows.size)){
          stale=true;
          throw Error('Prior evidence changed');
        }
        if(row.mode==='sense'){
          if(!this.senseAllowed(role,Number(row.created))){stale=true;throw Error('Sense permission expired')}
          return [];
        }
        if(selected){
          const visible=sourceWindow(this,role,{ids:sources.map(s=>String(s.message)),exceptJob:job});
          if(visible.length!==sources.length||visible.some(v=>v.reason||v.author!=='user')){
            stale=true;throw Error('Selection changed');
          }
        }
        if(!sources.length){stale=true;throw Error('Missing evidence')}
        // Explicit retry may exceed the automatic deadline, but a withdrawn
        // reply never grants permission to send its original user message.
        if(this.account&&extracting&&!selected&&this.db.prepare(`SELECT 1 FROM memory_source_map s
          JOIN messages m ON m.role_id=s.role_id AND m.id=s.message WHERE s.role_id=? AND s.job=?
          AND ${this.lostReply()} LIMIT 1`).get(role,job)){
          stale=true;
          throw Error('Reply withdrawn');
        }
        if(accountPoll&&extracting&&this.db.prepare(`SELECT 1 FROM memory_source_map s JOIN messages m
          ON m.role_id=s.role_id AND m.id=s.message WHERE s.role_id=? AND s.job=?
          AND memory_source_time(m.created_at)<? LIMIT 1`).get(role,job,Date.now()-86400000)){
          expired=true;
          return fail(409,'memory_stale');
        }
        if((retrying||this.stopped(row))&&this.eligibleRetrySources(role,job).length!==sources.length){
          stale=true;
          throw Error('Source changed');
        }
        if(history){
          checkExtraction();
          const fresh=sourceWindow(this,role,{ids:sources.map(s=>String(s.message)),exceptJob:job});
          if(fresh.length!==sources.length||fresh.some(r=>r.reason)||this.permissions(role).value.selectionPreferences!==preferences){
            stale=true;
            throw Error('History changed');
          }
        }
        return sources.map(s=>{
          const source=this.source(role,String(s.message),organize);
          if(!source||source.revision!==s.revision||selected&&source.author!=='user'){
            stale=true;
            throw Error('Source changed');
          }
          return source;
        });
      };
      const state=(status:string)=>this.repo.transaction(()=>{
        // A cancelled job normally releases its sources. Never restart automatic
        // extraction for surviving messages of a stopped batch, even if it was
        // awaiting approval or became too large after a preferences change.
        if(status==='cancelled'&&this.stopped(row)&&this.eligibleRetrySources(role,job).length){
          const written=this.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND job=? LIMIT 1').get(role,job);
          this.db.prepare('UPDATE memory_jobs SET state=?,candidates=NULL WHERE role_id=? AND id=?')
            .run(written?'rejected':'failed',role,job);
          return;
        }
        const clear=row.mode==='sense'&&(status==='cancelled'||status==='done');
        this.db.prepare('UPDATE memory_jobs SET state=?,candidates=CASE WHEN ? THEN NULL ELSE candidates END WHERE role_id=? AND id=?')
          .run(status,+clear,role,job);
        // Existing records and verbatim saves retain their original evidence rules.
        // Only a fully committed account extraction becomes an independent entity.
        if(this.account&&organize&&status==='done')this.db.prepare(`INSERT OR IGNORE INTO memory_native_jobs
          SELECT role_id,job FROM memory_write_records WHERE role_id=? AND job=? LIMIT 1`).run(role,job);
      });
      try{
        verifyBinding();
        this.repo.transaction(()=>this.db.prepare('UPDATE memory_jobs SET attempts=attempts+1,retry_at=? WHERE role_id=? AND id=?')
          .run(Date.now()+60000*2**Math.min(6,Number(row.attempts)),role,job));
        const messages=check();
        const remaining=inputLimit-extractionSize(messages,preferences);
        if((history||organize)&&!row.candidates&&remaining<0){
          state(messages.length===1?'oversize':'cancelled');
          return;
        }
        phase='storage';
        if(ob)await ob.health();
        const first=messages[0];
        let related:Prior[]|undefined,organizer:Organizer|undefined;
        let semanticUnavailable=false;
        const refs=new Map<string,Bucket>();
        if(extracting&&!selected&&destination){
          background=this.background(role,job,messages,remaining-32)
            .filter(m=>grant(m.id)===destination.space);
          check();
        }
        if(spaceBatch&&destination&&extracting&&mayCompare()){
          const window=new Map([...background,...messages].map(m=>[m.id,m]));
          const ordered=this.db.prepare(`SELECT id FROM messages WHERE role_id=? AND id IN (SELECT value FROM json_each(?))
            ORDER BY ordinal,bubble,id`).all(role,JSON.stringify([...window.keys()])).map(r=>window.get(String(r.id))!);
          // Preserve the order of both speakers without duplicating text or exposing background IDs.
          const recent:string[]=[];
          let room=inputLimit-Buffer.byteLength(serialize(messages,undefined,preferences,background.map(({author,text})=>({author,text}))));
          if(agentEnabled&&background.length){
            const labels=new Map([...messages.map((m,i)=>[m.id,'m'+(i+1)] as const),
              ...background.map((m,i)=>[m.id,'b'+(i+1)] as const)]);
            const windowRefs=ordered.slice(-10).map(m=>labels.get(m.id)!);
            const cost=Buffer.byteLength(JSON.stringify({recent:windowRefs}))-1;
            if(cost<=room){recent.push(...windowRefs);room-=cost}
          }
          let referenceBudget=this.permissions(role).value.budget;
          if(agentEnabled&&destination.automatic&&!destination.locked){
            const cost=Buffer.byteLength(JSON.stringify({profile_markdown:destination.markdown}))-1;
            if(cost<=room-32&&Buffer.byteLength(destination.markdown)<=referenceBudget){
              agentContext.profile_markdown=destination.markdown;
              profileStatus='unchanged';
              room-=cost;
              referenceBudget-=Buffer.byteLength(destination.markdown);
            }else profileStatus='budget';
          }
          graph=graphContext(this,role,destination.space,ordered,Math.max(0,Math.min(room-32,referenceBudget)),selected,agentEnabled?messages:[]);
          const weights=this.permissions(role).value.hybrid;
          const semantic=await graph.semantic(check,signal);
          semanticUnavailable=semantic===false&&weights?.lexical===0&&!weights.tags;
          if(agentEnabled){
            const {examined,cursor}=graph.maintain();
            const remainingRefs=Math.min(room-32,referenceBudget)-Buffer.byteLength(JSON.stringify(graph.related));
            const folders=graph.folders(Math.min(1024,remainingRefs));
            if(folders.length)agentContext.folders=folders;
            organizer={lookup:graph.lookup,cursor,recent,context:agentContext,batch:{examined,lookups:0}};
          }
          if(graph.related.length||organizer)related=graph.related;
        }
        if(ob&&!selected&&!this.account&&!signal?.aborted&&organize&&!row.candidates&&mayCompare()&&remaining>100&&
           this.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? LIMIT 1').get(role)){
          check();
          const snapshot=await ob.list();
          check();
          if(mayCompare()){
            const match=knownFacts(this,role,snapshot,messages,Math.min(remaining,this.permissions(role).value.budget));
            related=match.related;
            for(const [ref,target] of match.targets){refs.set(ref,target);priorRows.set(target.id,target);}
          }
        }
        if(signal?.aborted){
          // A disconnect during lookup did not spend a model attempt.
          this.repo.transaction(()=>this.db.prepare('UPDATE memory_jobs SET attempts=?,retry_at=? WHERE role_id=? AND id=?')
            .run(row.attempts,row.retry_at,role,job));
          return;
        }
        check();
        phase='extraction';
        extractionStarted=extracting;
        const raw=row.candidates?JSON.parse(String(row.candidates)):row.mode==='manual'?
          [{title:Array.from(first.text.trim()).slice(0,10).join(''),content:first.text,importance:6,domain:'event',sources:[first.id]}]:
          await this.extractor.extract(messages,{role,job,check,verifySend:this.account,related,preferences,signal,organizer,
            native:this.account&&organize&&mayCompare(),accountGraph:!!spaceBatch&&organize,profileEnabled:!!graph&&profile?.automatic&&!profile.locked,
            background:background.map(({author,text})=>({author,text}))});
        const structured=spaceBatch&&!Array.isArray(raw);
        const batch=structured?(row.candidates?raw:unpack(raw,destination!.revision)):undefined;
        const extras:Extras|undefined=batch?.extras;
        if(extras&&semanticUnavailable)extras.semanticUnavailable=true;
        if(extras&&agentEnabled){
          extras.batch={profileStatus,related:related?.length??0,candidates:messages.length,background:background.length,examined:organizer?.batch.examined??0,lookups:organizer?.batch.lookups??0,
            proposed:batch.items.length,links:extras.links.length,written:0,reused:0};
          extras.cursor=organizer?.cursor;
        }
        if(extras&&!row.candidates){
          if(agentContext.profile_markdown===undefined||extras.profile?.length||extras.profileDraft===agentContext.profile_markdown)
            delete extras.profileDraft;
          if(agentContext.profile_markdown!==undefined&&batch&&raw&&typeof raw==='object'&&!('profile' in raw)&&!extras.profileDraft){
            // A missing optional reference list need not lose a verbatim preference.
            // An explicit empty list remains an opt-out.
            extras.profile=batch.items.flatMap((item:Candidate,i:number)=>item.domain==='preference'&&!item.aliasFor&&
              /^(?:我(?:更|最|一直|通常|平时)?(?:喜欢|喜歡|偏爱|偏愛|爱吃|愛吃|习惯|習慣|不喜欢|不喜歡)|I (?:prefer|like|love|enjoy|dislike|usually|always)\b)/iu.test(item.content.trim())&&
              !/[?？\r\n]/u.test(item.content)&&messages.some(m=>m.author==='user'&&item.sources.includes(m.id)&&m.text.trim()===item.content.trim())?[i]:[]);
          }
          if(extras.batch&&(extras.profileDraft||extras.profile?.length&&profileStatus==='unchanged'))extras.batch.profileStatus='review';
        }
        const proposed:Candidate[]=batch?batch.items:row.candidates?raw:candidates.parse(raw);
        signal?.throwIfAborted();
        phase='source';
        check();
        if(row.mode==='sense'){
          const origin=this.db.prepare("SELECT fingerprint FROM memory_intents WHERE role_id=? AND nonce=?").get(role,job);
          if(proposed.length!==1||proposed[0].sources.length!==1||proposed[0].sources[0]!==origin?.fingerprint)
            throw Error('Invalid sense evidence');
        }else if(proposed.some(item=>item.sources.some(id=>!messages.some(m=>m.id===id))))throw Error('Invalid evidence');
        // Check every source first. Previously reviewed jobs keep their exact contents.
        if(structured&&new Set(proposed.map(i=>fingerprintOf(i.content))).size!==proposed.length)
          throw Error('Ambiguous batch references');
        let items=(history||organize)&&!row.candidates&&!structured?consolidate(proposed):proposed;
        if(history){
          // Historical extraction only adds reviewed observations. Never adopt a
          // pre-existing bucket or let past statements supersede a later edit.
          const snapshot=ob?await ob.list():materialRows(materials(this,role));
          check();
          const seen=new Set(snapshot.map(r=>fingerprintOf(r.content)));
          if(!this.account)for(const v of this.db.prepare("SELECT json_extract(previous,'$.content') AS content FROM memory_versions WHERE role_id=?").all(role))
            if(typeof v.content==='string')seen.add(fingerprintOf(v.content));
          const scope=receiptScope(this,role);
          const already=this.db.prepare(`SELECT 1 FROM memory_write_records r ${scope.join} WHERE r.role_id=? AND r.fingerprint=?`);
          items=items.filter(item=>{
            delete item.link;delete item.details;delete item.merge;delete item.update;
            const key=fingerprintOf(item.content);
            if(seen.has(key)||already.get(...scope.args,role,key))return false;
            seen.add(key);return true;
          });
        }
        if(!spaceBatch&&!row.candidates&&proposed.some(item=>item.aliasFor||item.folder||item.link?.weight!==undefined)&&!graph)
          throw Error('Unexpected graph fields');
        // Classify before a restricted read removes structured fields. An
        // absent comparison graph must never turn a review into a direct write.
        const sensitive=spaceBatch&&organize&&(extras?.sensitive||
          extras?.profileDraft&&!directProfileChange(destination.markdown,extras.profileDraft,messages,items)||
          extras?.profile?.some(i=>items[i]&&profileSensitive(items[i].content))||items.some(item=>item.domain==='relationship'||
          item.details?.state&&['completed','cancelled','changed'].includes(item.details.state))||
          (agentEnabled||extras?.batch)&&(extras?.links.length||items.some(item=>item.link)));
        if(sensitive&&extras)extras.sensitive=true;
        if(spaceBatch&&destination&&organize&&!row.candidates){
          if(items.length!==proposed.length&&proposed.some(i=>i.link||i.aliasFor||i.merge||i.update))throw Error('Ambiguous batch references');
          for(const item of items){
            if(!graph&&item.folder)item.folder=folderPath(item.folder);
            if(!mayCompare()&&(item.merge||item.update||item.link||item.aliasFor))throw Error('Comparison disabled');
            if(this.permissions(role).value.structure===false)delete item.details;
            bindProposal(this,role,{sources:item.sources,content:item.content,details:item.details},messages,refs);
            if(item.link?.weight!==undefined){item.weight=item.link.weight;delete item.link.weight}
          }
          if(graph)bindGraph(this,role,destination.space,items,messages,graph.refs);
          if(extras){
            if(extras.links.length&&!graph)throw Error('Comparison disabled');
            bindEdges(extras,items,messages,graph?.refs??new Map());
            if(extras.profile?.some(i=>!['fact','preference'].includes(items[i].domain)||items[i].aliasFor||
              !messages.some(m=>m.author==='user'&&items[i].sources.includes(m.id)&&m.text.includes(items[i].content))))
              throw Error('Invalid profile evidence');
          }
        }
        if(spaceBatch&&destination&&organize)checkAliases(this,role,destination.space,items,messages);
        if(!spaceBatch&&organize&&!row.candidates)for(const item of items){
          if(this.permissions(role).value.structure===false){delete item.details;delete item.link;delete item.merge;delete item.update;}
          if(item.update)throw Error('Invalid update');
          bindProposal(this,role,item,messages,refs);
        }
        const recorded=(item:Candidate)=>this.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND job=? AND fingerprint=?')
          .get(role,job,fingerprintOf(item.content));
        const merges=spaceBatch?[]:items.filter(i=>i.merge&&!recorded(i));
        if(merges.length){
          if(!this.account||!mayCompare()){stale=true;throw Error('Merge access disabled')}
          if(!ob)return fail(409,'memory_stale');
          const prior=factRows(this,role,await ob.list());
          check();
          const used=new Set(items.flatMap(i=>i.link?[i.link.target]:[]));
          for(const item of merges)for(const [i,id] of item.merge!.entries()){
            const row=prior.find(r=>r.id===id);
            if(!row||used.has(id)||this.digest(role,row)!==item.mergeDigests?.[i]){
              stale=true;throw Error('Merge target changed');
            }
            if(approved&&locked(this,role,id))return fail(409,'memory_link_invalid');
            used.add(id);priorRows.set(id,row);
          }
        }
        if(!spaceBatch&&items.some(item=>item.link)){
          if(!mayCompare()){stale=true;throw Error('Prior access disabled')}
          if(row.candidates){
            if(!ob)return fail(409,'memory_stale');
            const prior=factRows(this,role,await ob.list());
            for(const item of items)if(item.link){
              if(recorded(item))continue;
              const match=prior.find(p=>p.id===item.link!.target&&this.digest(role,p)===item.targetDigest);
              if(!match){stale=true;throw Error('Prior record changed')}
              priorRows.set(match.id,match);
            }
            check();
          }
          const changing=items.flatMap(i=>i.link&&['conflict','duplicate','corrects'].includes(i.link.type)?[i.link.target]:[]);
          if(new Set(changing).size!==changing.length)throw Error('Competing replacements for one record');
        }
        const pendingCorrection=(item:Candidate)=>!approved&&item.link?.type==='corrects'&&!recorded(item);
        const corrections=spaceBatch?[]:items.filter(pendingCorrection);
        if(corrections.length){
          if(!ob)return fail(409,'memory_stale');
          const current=await ob.list();
          check();
          reviewCorrections(this,role,current,corrections,messages);
        }
        const saveCandidates=()=>this.repo.transaction(()=>{
          this.db.prepare('UPDATE memory_jobs SET candidates=? WHERE role_id=? AND id=?').run(JSON.stringify(extras?{items,extras}:items),role,job);

        });
        saveCandidates();
        if(structured&&!items.length&&!extras?.links.length&&!extras?.profileDraft){
          check();
          state('done');
          return;
        }
        // A cached replacement may predate the current subject checks or have
        // become ambiguous while waiting for a retry. Never replay it silently.
        if((sensitive||extras?.profileDraft&&(!agentEnabled||row.mode!=='auto'||!!row.candidates))&&!approved)throw new ReviewRequired();
        if(spaceBatch&&!approved&&(extras?.links.some(e=>e.type==='samePerson')||items.some(i=>i.graph?.review||row.candidates&&i.update)))throw new ReviewRequired();
        // Resolve ambiguity before writing any part of the batch.
        if((history||selected||merges.length)&&!approved&&(items.length||extras?.links.length))throw new ReviewRequired();
        if(items.some(item=>item.link&&['corrects','conflict','duplicate'].includes(item.link.type)&&locked(this,role,item.link.target))){
          throw new ReviewRequired();
        }
        if(!approved&&items.some(item=>item.link&&['conflict','duplicate','samePerson'].includes(item.link.type)))
          throw new ReviewRequired();
        phase='storage';
        const checkWrite=(dispatch=false)=>{
          check();
          const policy=this.permissions(role).value;
          // The domain remains attached to the stored item. Recall excludes inferences
          // from both private chat and wake requests regardless of the write policy.
          if((row.mode==='auto'||row.mode==='sense')&&!approved&&(!policy.write||policy.review))
            throw new ReviewRequired();
          if(dispatch&&row.mode==='manual'){
            state('dispatched');
            dispatched=true;
          }
        };
        const finishRenewal=()=>{
          // Only the single verbatim item of a manual save can be renewed.
          // Its receipt, old evidence isolation and job state commit together.
          if(row.mode!=='manual'||items.length!==1)return fail(409,'memory_change_unconfirmed');
          state('done');
        };
        const profileFacts=()=>items.filter(item=>
          (item.domain==='fact'||item.domain==='preference')&&item.sources.some(id=>messages.some(m=>m.id===id&&m.author==='user')))
          .map(item=>item.content);
        const writeSpace=spaceBatch&&profile;
        if(writeSpace)this.repo.transaction(()=>{
          checkWrite();
          if(spaceProfile(this,role).space!==writeSpace.space)return fail(409,'memory_stale');
          // Serialize the evidence check with insertion, including concurrent device retries.
          if(row.mode==='manual'&&this.db.prepare(`SELECT 1 FROM memory_live_receipts r
            JOIN memory_current_jobs j ON j.role_id=r.role_id AND j.id=r.job
            JOIN memory_source_map s ON s.role_id=r.role_id AND s.job=r.job
            JOIN memory_entities e ON e.id=r.bucket AND e.space=j.destination AND e.role_id=r.role_id
            WHERE r.role_id=? AND j.destination=? AND j.mode='manual' AND j.state='done'
              AND s.message=? AND s.revision=? AND json_extract(e.value,'$.quote')=1
              AND json_extract(e.value,'$.quoteJob')=j.id`).get(role,writeSpace.space,first.id,first.revision)){
            state('done');
            return;
          }
          // The space library owns the entity. Only the originating role
          // retains the private receipt and message IDs.
          const ids=organize?writeGraph(this,role,writeSpace.space,items,extras):items.map(item=>{
            const id='material-'+randomUUID(),now=Date.now();
            saveMaterial(this,role,{id,kind:'written',space:writeSpace.space,title:item.title,domain:item.domain,
              content:item.content,importance:item.importance,authorized:true,archived:false,version:1,created:now,updated:now,
              ...row.mode==='manual'&&{quote:true,quoteJob:job},...history&&{history:true,historyJob:job}});
            return id;
          });
          for(const [i,item] of items.entries()){
            this.db.prepare('INSERT INTO memory_write_records VALUES(?,?,?,?,?)')
              .run(role,job,fingerprintOf(item.content),ids[i],JSON.stringify(item.sources));
          }
          if(extras?.batch)extras.batch.written=ids.length-extras.batch.reused;
          if(history){
            // Bind every approved result to its step before the transaction
            // commits. A redirected write record cannot change this list.
            const steps=this.db.prepare(`SELECT p.id,s.key FROM memory_rebuilds p,json_each(p.plan,'$.steps') s
              WHERE p.role_id=? AND json_extract(p.plan,'$.space')=? AND json_extract(s.value,'$.job')=?
                AND json_type(s.value,'$.outputs') IS NULL`).all(role,writeSpace.space,job);
            if(steps.length!==1)return fail(409,'memory_stale');
            const outputs=ids.map((id,i)=>({id,sources:items[i].sources}));
            this.db.prepare('UPDATE memory_rebuilds SET plan=json_insert(plan,?,json(?)) WHERE role_id=? AND id=?')
              .run('$.steps['+steps[0].key+'].outputs',JSON.stringify(outputs),role,steps[0].id);
          }
          if(row.mode==='manual'){
            // Seal the originating message/revision tuple to the newly created
            // entity in this transaction. Never infer a link for an older job.
            const sealed=this.db.prepare(`UPDATE memory_job_origins SET source_versions=json_insert(source_versions,'$[0][2]',?)
              WHERE role_id=? AND job=? AND mode='manual' AND json_array_length(source_versions)=1
                AND json_array_length(source_versions,'$[0]')=2 AND json_extract(source_versions,'$[0][0]')=?`);
            if(ids.length!==1||sealed.run(ids[0],role,job,first.id).changes!==1)return fail(409,'memory_stale');
          }
          state('done');
          if(organize&&mayCompare()&&(!extras||extras.revision===writeSpace.revision)){
            if(extras?.profileDraft){
              const live=this.permissions(role);
              if((!approved&&(!agentEnabled||row.mode!=='auto'||live.value.review))||!writeSpace.automatic||writeSpace.locked||!('organizerAgent' in live.value&&live.value.organizerAgent)||
                !live.value.write||!currentLookup(this,role)||!isDeepStrictEqual(spaceProfile(this,role),writeSpace))
                return fail(409,'memory_stale');
              applySpace(this,role,{action:'spaceProfile',...writeSpace,markdown:extras.profileDraft});
              delete extras.profileDraft;
              if(extras.batch)extras.batch.profileStatus='updated';
            }else if(!extras||extras.profile?.length){
              const result=appendProfile(this,role,writeSpace,extras?(extras.profile??[]).map(i=>items[i].content):profileFacts());
              if(extras?.batch)extras.batch.profileStatus=result;
            }
          }else if(extras?.profileDraft)return fail(409,'memory_stale');
          else if(extras?.batch&&extras.profile?.length)extras.batch.profileStatus='stale';
          if(extras?.batch)this.db.prepare('UPDATE memory_jobs SET candidates=? WHERE role_id=? AND id=?')
            .run(JSON.stringify({items,extras}),role,job);
        });
        if(writeSpace)return;
        if(!ob)return fail(409,'memory_stale');
        for(const item of items){
          checkWrite();
          const inspect=pendingCorrection(item)?(rows:Bucket[])=>{
            checkWrite();
            if(reviewCorrections(this,role,rows,[item],messages)){
              saveCandidates();
              throw new ReviewRequired();
            }
          }:undefined;
          if(await this.write(role,job,ob,item,checkWrite,finishRenewal,item.link?priorRows.get(item.link.target):undefined,inspect,priorRows))
            return 'renewed' as const;
        }
        this.repo.transaction(()=>{
          state('done');
          if(profile&&mayCompare())appendProfile(this,role,profile,profileFacts());
        });
      }catch(error){
        if(history&&this.db.prepare("SELECT 1 FROM memory_jobs WHERE role_id=? AND id=? AND state='cancelled'").get(role,job))throw error;
        if(error instanceof ReviewRequired){state('review');return}
        if(expired){
          // Crossing the account window before dispatch must not consume a try
          // or free these sources for a new automatic batch.
          if(!extractionStarted)this.repo.transaction(()=>this.db.prepare(
            "UPDATE memory_jobs SET state='failed',attempts=?,retry_at=? WHERE role_id=? AND id=?")
            .run(row.attempts,row.retry_at,role,job));
          else state('failed');
        }else if(stale&&retrying&&!this.stopped(row)&&this.eligibleRetrySources(role,job).length){
          // Leave surviving versions claimed. The user can regroup the failed
          // batch without giving its unchanged messages a fresh automatic quota.
          state('failed');
        }else if(invalidBinding&&this.account&&organize){
          // Keep the durable claim while its session or original space is unavailable.
          this.repo.transaction(()=>this.db.prepare('UPDATE memory_jobs SET attempts=?,retry_at=? WHERE role_id=? AND id=?')
            .run(row.attempts,row.retry_at,role,job));
        }else if(stale||invalidBinding&&row.state==='pending')state('cancelled');
        else if(!invalidBinding){
          this.recordFailure(role,job,error instanceof z.ZodError||error instanceof SyntaxError?'invalid_output':phase);
          state('failed');
        }
        throw error;
      }
    }).catch(error=>{
      if(!entered&&this.active(role)){
        checkExtraction();
        this.recordFailure(role,job,'storage');
        this.repo.transaction(()=>this.db.prepare(`UPDATE memory_jobs SET attempts=attempts+1,retry_at=?,state='failed'
          WHERE role_id=? AND id=? AND state IN ('pending','failed')`).run(Date.now()+60000,role,job));
      }
      throw error;
    });
  }
}

export class MemoryScheduler{
  private running=new Set<string>();
  constructor(private writer:MemoryWriter){}
  async dispatch(spaces:Set<string>,allowed:(role:string)=>boolean,signal?:AbortSignal){
    for(const space of spaces){
      if(signal?.aborted)return;
      const member=members(this.writer,space).find(m=>allowed(String(m.id))&&this.writer.permissions(String(m.id)).auto);
      if(member)await this.writer.checkSpace(String(member.id),true,allowed,signal);
    }
  }
  tick(allowed?:(role:string)=>boolean,signal?:AbortSignal,page?:{openedAt:number;after:number}){
    const w=this.writer;
    if(!page)w.initialize();
    if(w.account&&!page)return allowed?this.dispatch(w.dueSpaces(allowed),allowed,signal):undefined;
    const roles=w.account?'SELECT role_id FROM memory_runtime_registry':
      'SELECT role_id FROM memory_runtime_registry WHERE archived=0';
    for(const row of w.db.prepare(roles).all()){
      const role=String(row.role_id);
      if(this.running.has(role)||allowed&&!allowed(role))continue;
      if(!w.mayAutoWrite(role))continue;
      // The account or role grant can expire while queued, in OB or at the provider.
      const authorize=allowed?()=>{
        if(!allowed(role)||!w.mayAutoWrite(role))fail(403,'memory_extraction_paused');
      }:undefined;
      const extract=w.mayExtract(role)&&w.modelReady('memory-organize');
      const {auto,value}=w.permissions(role);
      if(!auto)continue;
      // Only an eligible insert or a deadline crossed on this page can resume work.
      // The insert may be beyond the first batch. Browser timestamps can be ahead.
      const opened=page?.openedAt??0;
      // Apply the account age window before LIMIT, including when claiming the
      // batch. An old backlog must neither block nor hitch a ride on fresh work.
      const since=allowed?Date.now()-86400000:undefined;
      const fresh=!page||w.hasPendingAfter(role,page.after,since);
      if(value.stage?.enabled&&w.mayExtract(role)){
        const stage=w.stages.generate(role,false,authorize,signal,fresh?0:opened);
        if(stage){
          this.running.add(role);
          const work=stage.catch(()=>{}).finally(()=>this.running.delete(role));
          if(allowed)return work;
          continue;
        }
      }
      if(w.account||!('interval' in value))continue;
      const previous=w.db.prepare(`SELECT id FROM memory_jobs j WHERE role_id=? AND mode='auto'
        AND (? OR length(candidates)>0)
        AND (state='pending' OR (state='failed' AND ? AND attempts<3 AND retry_at<=?))
        AND (?=0 OR created>=?) AND (?=0 OR created>? OR (state='failed' AND retry_at>?))
        AND (?=0 OR candidates IS NOT NULL OR NOT EXISTS(
          SELECT 1 FROM memory_source_map s JOIN messages m ON m.role_id=s.role_id AND m.id=s.message
          WHERE s.role_id=j.role_id AND s.job=j.id AND memory_source_time(m.created_at)<?))
        ORDER BY created LIMIT 1`).get(role,+extract,+value.retry,Date.now(),+!!allowed,since??0,opened,opened,opened,+!!allowed,since??0);
      const pending=extract?w.pending(role,false,since):[];
      const now=Date.now(),idle=value.idle*60000;
      const last=sourceTime(pending.at(-1)?.created_at),oldest=sourceTime(pending[0]?.created_at);
      // Respect small user thresholds. Let sparse conversations age out of
      // batching at the next idle check, even with only a single message.
      const idleAt=Math.max(last+idle,pending.length>=5?0:oldest+3*idle);
      const due=pending.length>=value.interval?fresh:pending.length>0&&now>=idleAt&&(fresh||idleAt>opened);
      if(!previous&&!due)continue;
      w.prepareWrite();
      const job=previous?String(previous.id):w.enqueue(role,undefined,since);
      if(!job)continue;
      this.running.add(role);
      const work=w.execute(role,job,false,authorize,signal,!!allowed).catch(()=>{}).finally(()=>this.running.delete(role));
      if(allowed)return work;
    }
  }
}

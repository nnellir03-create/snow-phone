import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {ManagedBudget} from '../business/managed-budget.ts';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {callModel,target} from '../b1/client.ts';
import type {ConfigRepository} from '../b2/repository.ts';
import type {Transport} from '../upstream.ts';
import {memoryPromptsV1} from '../prompts.ts';
import {automaticMemoryBoundary,notePrivacyBoundary} from '../core/tool-selection.ts';
import {safeSenseText} from '../core/sense-text.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import {CharacterMemoryManager,contentFingerprint as fingerprintOf,hash,type RuntimeConfig,type AccountReview,type Bucket,type OBAdapter} from './ob.ts';
import {ownerDigest} from './account-recall.ts';
import {weightsSchema} from './hybrid.ts';
import {maintainEvidence} from './schema.ts';
import {locked} from './catalog.ts';
import {protectedAutomaticSource,sourceWindow} from './source-window.ts';
import {bindProposal,detailsSchema,evidenceGuard,factRows,knownFacts,persistProposal,proposedLink,retired,reviewCorrections,saveVersion,staleReceipts,type Prior,type Proposed} from './facts.ts';
import {Stages,stageOptions,stageOutput,type StageInput,type StageScope} from './stages.ts';

export const settings=z.strictObject({read:z.boolean(),organize:z.boolean(),interval:z.int().min(1).max(40),
  idle:z.int().min(1).max(60),count:z.int().min(1).max(10),retrieve:z.boolean(),write:z.boolean(),
  budget:z.int().min(1).max(8000),review:z.boolean(),retry:z.boolean(),hybrid:weightsSchema.optional(),structure:z.boolean().optional(),
  stage:stageOptions.optional(),selectionPreferences:z.string().max(800).optional(),advancedQueries:z.boolean().optional()});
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
export const domains=['preference','event','relationship','fact','character_self','ongoing','fiction','inference'] as const;
const candidates=z.array(z.strictObject({title:z.string().trim().min(1).max(20),content:z.string().min(1).max(4000),
  domain:z.enum(domains),importance:z.int().min(1).max(10),sources:z.array(z.string()).min(1).max(40),
  details:detailsSchema.optional(),link:proposedLink.optional()})).max(6);
// Accept a single provider envelope only on extraction. Stored candidates and
// every item inside a response must still satisfy the original strict schema.
const extractionOutput=z.union([candidates,
  z.strictObject({items:candidates}).transform(value=>value.items),
  z.strictObject({memories:candidates}).transform(value=>value.memories)]);
type Source={id:string;revision:number;text:string;author:string};
type Candidate=z.infer<typeof candidates>[number]&Proposed;

export const inputLimit=20000;
function consolidate(items:Candidate[]){
  const distinct=new Map<string,Candidate>();
  for(const item of items){
    const key=item.domain+':'+fingerprintOf(item.content);
    const previous=distinct.get(key);
    distinct.set(key,{...previous??item,importance:Math.max(item.importance,previous?.importance??0),
      sources:[...new Set([...(previous?.sources??[]),...item.sources])]});
  }
  return [...distinct.values()];
}
const serialize=(messages:Source[],related?:Prior[],selectionPreferences?:string)=>JSON.stringify({messages,
  ...(selectionPreferences?{selectionPreferences}:{}),...(related?.length?{related}:{})});
export const extractionSize=(messages:Source[],preferences?:string)=>Buffer.byteLength(serialize(messages,undefined,preferences));
class ReviewRequired extends Error {}
export class MemoryExtractor {
  constructor(private repository:ConfigRepository,private transport?:Transport,private managed?:ManagedBudget|false){}
  mayAutoWrite(role:string){return !this.managed||!this.managed.owner||this.allowed(role)}
  allowed(role:string){return this.managed===undefined||!!(this.managed&&this.managed.grant(role,'memory'))}
  ready(scene:'memory-organize'|'memory-summary'){
    if(!this.repository.hasMemoryRoutes?.())return true;
    try{
      const snapshot=this.repository.snapshot(undefined,scene);
      // Existing managed grants are bound to the exact active configuration.
      return !this.managed||snapshot.id===this.repository.snapshot(snapshot.revision).id;
    }catch{return false}
  }
  async extract(messages:Source[],scope?:{role:string;job:string;check:()=>unknown;related?:Prior[];preferences?:string;signal?:AbortSignal}){
    return this.generate('memory-organize',serialize(messages,scope?.related,scope?.preferences),
      memoryPromptsV1.extract+memoryPromptsV1.organize+(scope?.preferences?memoryPromptsV1.preferences:''),extractionOutput,scope);
  }
  async summarize(packet:StageInput,scope:StageScope){
    return this.generate('memory-summary',JSON.stringify(packet),memoryPromptsV1.summarize,stageOutput,scope);
  }
  private async generate<T>(scene:'memory-organize'|'memory-summary',data:string,prompt:string,schema:z.ZodType<T>,
    scope?:{role:string;job:string;check:()=>unknown;signal?:AbortSignal}){
    if(this.managed===false||this.managed&&!scope)throw Error('Background extraction paused');
    if(Buffer.byteLength(data)>inputLimit)throw Error('Memory input exceeds its byte budget');
    const snapshot=this.repository.snapshot(undefined,scene);
    const {protocol,model,key,base,parameters}=snapshot;
    const ticket=this.managed&&scope?this.managed.ticket(scope.role,'memory','memory-'+scope.job,snapshot,Math.min(parameters.tokens??2000,2000)):undefined;
    const meter=this.repository.bill?.task(scene,snapshot,{role:scope?.role,source:'memory'});
    const deadline=AbortSignal.timeout(30000);
    const output=await callModel({meter,protocol,model,key,url:target(base,protocol,model,false),stream:false,
      signal:scope?.signal?AbortSignal.any([scope.signal,deadline]):deadline,transport:ticket?ticket.wrap(this.transport!):this.transport,
      onDispatch:bytes=>{
        scope?.check();
        if(ticket&&this.managed)this.managed.repo.transaction(()=>{scope!.check();ticket.reserve(bytes)});
      },onHeaders(){},onProgress(){},
      messages:[{role:'system',content:prompt},{role:'user',content:data}],
      nativeParameters:{top_k:parameters.topK,stop:parameters.stop},
      parameters:{temperature:parameters.temperature,max_tokens:Math.min(parameters.tokens??2000,2000),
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
  readonly db;
  readonly manager;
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
    await this.manager.shutdown();
  }
  private prepared=false;
  constructor(readonly repo:ProfileRepository,private config:RuntimeConfig,private extractor:Pick<MemoryExtractor,'extract'>&Partial<Pick<MemoryExtractor,'summarize'>>,
    private aliases:ReadonlyMap<string,typeof domains[number]>=config.domainAliases??new Map(),readonly account=false){
    this.db=repo.enableMemory();
    // Reopened stores can verify a prior receipt or resume a job before the
    // scheduler has counted any pending messages on this connection.
    this.ensureSourceFilter();
    this.db.exec(maintainEvidence);
    this.stages=new Stages(this,extractor.summarize?.bind(extractor));
    if(!account)this.prepareWrite();
    this.manager=new CharacterMemoryManager(config,role=>this.active(role),role=>{
      const space=this.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=?').get(role)?.space;
      if(typeof space!=='string'||!space)throw Error('Missing memory space');
      return space;
    },account&&!!config.server&&!!config.python);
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
  prepareWrite(){
    if(this.prepared)return;
    // A restarted server cannot resume a browser's expired permission.
    this.repo.transaction(()=>{
      this.db.exec("UPDATE memory_jobs SET state='cancelled' WHERE mode='manual' AND state='pending'");
      this.db.exec("UPDATE memory_jobs SET state='failed' WHERE mode='manual' AND state='dispatched'");
      this.db.exec("UPDATE memory_jobs SET state='cancelled',candidates=NULL WHERE mode='sense' AND state='pending'");
    });
    this.pruneSense();
    this.prepared=true;
  }
  mayAutoWrite(role:string){
    return !(this.extractor instanceof MemoryExtractor)||this.extractor.mayAutoWrite(role);
  }
  mayExtract(role:string){
    return !(this.extractor instanceof MemoryExtractor)||this.extractor.allowed(role);
  }
  modelReady(scene:'memory-organize'|'memory-summary'){
    return !(this.extractor instanceof MemoryExtractor)||this.extractor.ready(scene);
  }
  active(role:string){
    return !!this.db.prepare("SELECT 1 FROM memory_runtime_registry WHERE role_id=? AND archived=0").get(role);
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
        this.db.prepare("INSERT INTO memory_settings VALUES(?,?)").run(role,JSON.stringify(defaults));
      });
      this.waiting.push(role);
    }
    this.warm();
  }
  permissions(role:string){
    const active=this.active(role);
    if(!active&&!this.unregistered(role))throw Error('Inactive character');
    const row=active?this.db.prepare('SELECT value FROM memory_settings WHERE role_id=?').get(role):undefined;
    const global=this.db.prepare("SELECT payload FROM app_records WHERE domain='remaining-app' AND id='settings' AND deleted=0").get();
    const flags=JSON.parse(String(global?.payload??'{}'));
    const value=settings.parse(active?JSON.parse(String(row?.value)):defaults);
    return {value,read:value.read&&flags.behavior0===true,auto:value.organize&&flags.behavior1===true};
  }
  // Scope approvals to this database, the current space and the exact reviewed record.
  private activeSpace(role:string){
    const space=this.db.prepare('SELECT space FROM memory_runtime_registry WHERE role_id=? AND archived=0').get(role)?.space;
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
    if(!rows.length)return ()=>undefined;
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
    if(this.config.accountRecall){
      const approval=this.config.accountRecall();
      if(approval?.role===role)return this.accountApproval(approval,batch);
      return;
    }
    const approval=this.config.approvedImport;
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
    const approval=this.config.accountRecall?.();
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
    const record=this.db.prepare('SELECT decision,digest FROM memory_clearance WHERE role_id=? AND bucket=?').get(role,row.id);
    return matchingDecision(record,this.digest(role,row));
  }
  recordDecision(role:string,row:Bucket,decision:'native'|'local'|'excluded'|'draft'|'owner'){
    const value=this.digest(role,row);
    const digest=decision==='draft'?draftDigest(value):decision==='owner'?ownerDigest(value):value;
    this.db.prepare('INSERT INTO memory_clearance VALUES(?,?,?,?) ON CONFLICT(role_id,bucket) DO UPDATE SET digest=excluded.digest,decision=excluded.decision')
      .run(role,row.id,digest,decision==='draft'||decision==='owner'?'local':decision);
    this.surface(role,row,decision==='native');
  }
  // A saved source is eligible for derived work only after its current OB
  // version has been observed. An interrupted hide/restore stays closed.
  surface(role:string,row:Bucket,visible:boolean){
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
  eventSourceSql(table:'messages'|'m'='messages'){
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
  source(role:string,id:string,automatic=false){
    if(automatic)this.ensureSourceFilter();
    return this.db.prepare(`SELECT id,revision,author,json_extract(payload,'$.text') text FROM messages m
      WHERE role_id=? AND id=? AND NOT ${this.eventSourceSql('m')} AND source_ordinal IS NULL AND author IN ('user','char','assistant') AND deleted=0 AND replaced_by_attempt IS NULL
      ${automatic?'AND NOT '+protectedAutomaticSource:''}
      AND NOT COALESCE(json_extract(payload,'$.revoked'),0) AND length(trim(json_extract(payload,'$.text')))>0`).get(role,id) as Source|undefined;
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
      AND coalesce(json_extract(payload,'$.kind'),'') IN ('','voiceMessage')
      AND m.id NOT IN (SELECT message FROM memory_isolated_sources WHERE role_id=? AND revision IS NULL)
      AND NOT EXISTS (SELECT 1 FROM memory_source_map s JOIN memory_jobs j ON j.role_id=s.role_id AND j.id=s.job
        WHERE s.role_id=m.role_id AND s.message=m.id AND s.revision=m.revision AND j.state!='cancelled'
          ${exceptJob?'AND j.id!=?':''}
          ${this.prepared?'':"AND NOT (j.mode='manual' AND j.state='pending')"})
      AND NOT ${protectedAutomaticSource}`;
  }
  hasPendingAfter(role:string,after:number,since?:number){
    // Seek past the page cursor instead of walking this role's entire history on each poll.
    return !!this.db.prepare(`SELECT 1 FROM messages m NOT INDEXED WHERE m.rowid>? AND ${this.pendingFilter(since!==undefined)} LIMIT 1`)
      .get(after,role,...(since===undefined?[]:[since]),role);
  }
  pending(role:string,countOnly=false,since?:number){
    return this.db.prepare(`SELECT ${countOnly?"count(*) AS total":"id,created_at"} FROM messages m WHERE ${this.pendingFilter(since!==undefined)}
      ${countOnly?"":"ORDER BY ordinal,bubble,id LIMIT 40"}`).all(role,...(since===undefined?[]:[since]),role);
  }
  enqueue(role:string,message?:string,since?:number){
    const {auto,value}=this.permissions(role);
    if(message&&!this.source(role,message))throw Error('Invalid source');
    if(!message&&!auto)throw Error('Automatic writing disabled');
    if(!message&&(!this.mayExtract(role)||!this.modelReady('memory-organize')))return fail(403,'memory_extraction_paused');
    this.prepareWrite();
    const record=(sources:Source[],state:string)=>{
      const job=randomUUID();
      this.db.prepare('INSERT INTO memory_jobs(role_id,id,mode,state,created) VALUES(?,?,?,?,?)')
        .run(role,job,message?'manual':'auto',state,Date.now());
      for(const source of sources){
        this.db.prepare('INSERT INTO memory_source_map VALUES(?,?,?,?)').run(role,job,source.id,source.revision);
      }
      return job;
    };
    return this.repo.transaction(()=>{
      const batch:Source[]=[];
      const rows=message?[{id:message}]:this.pending(role,false,since);
      for(const row of rows){
        const source=this.source(role,String(row.id));
        if(!source)throw Error('Invalid source');
        if(!message&&extractionSize([...batch,source],value.selectionPreferences)>inputLimit){
          if(batch.length&&extractionSize([source],value.selectionPreferences)<=inputLimit)break;
          record([source],'oversize');
          continue;
        }
        batch.push(source);
        if(batch.length>=value.interval)break;
      }
      return batch.length?record(batch,'pending'):undefined;
    });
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
  private eligibleRetrySources(role:string,job:string){
    // Keep the claim while checking it. Any other job for this exact revision
    // still takes precedence, including a later manual save.
    return this.db.prepare(`SELECT m.id,m.revision FROM memory_source_map old JOIN messages m
      ON m.role_id=old.role_id AND m.id=old.message AND m.revision=old.revision
      WHERE old.role_id=? AND old.job=? AND ${this.pendingFilter(false,true)} ORDER BY m.ordinal,m.bubble,m.id`)
      .all(role,job,role,role,job);
  }
  splitFailed(role:string,job:string){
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
    });
  }
  // The foreground model already extracted this candidate. Never enqueue a second
  // model call or hand an interrupted foreground operation to the scheduler.
  async rememberFromChat(role:string,turn:string,message:string,
    item:{title:string;content:string;domain:typeof domains[number]},check:()=>void,previous?:Bucket,
    verifiedUpdate?:(row:Bucket)=>void
  ):Promise<{status:'saved'|'updated'|'unchanged'|'unavailable';id?:string}>{
    const denied={status:'unavailable'} as const;
    try{
      const source=this.source(role,message);
      if(!source||source.author!=='user'||!turn||automaticMemoryBoundary(source.text))return denied;
      const {domain}=item,title=item.title.normalize().trim().replace(/\s+/g,' '),content=item.content.trim();
      if(!title||title.length>20||!content||content.length>4000||!domains.includes(domain))return denied;
      const prior=previous&&structuredClone(previous);
      const job='chat-'+hash(JSON.stringify([role,turn]));
      const guard=()=>{
        check();
        const {read,auto,value}=this.permissions(role);
        const now=this.source(role,message);
        if(!auto||!value.write||value.review||(prior&&(!read||locked(this,role,prior.id)))||!isDeepStrictEqual(source,now)||
          !this.db.prepare('SELECT 1 FROM messages WHERE role_id=? AND id=? AND turn_id=?').get(role,message,turn))
          throw Error('Memory write no longer authorized');
      };
      guard();
      const fingerprint=fingerprintOf(content);
      const request=hash(JSON.stringify([job,message,source.revision,title,content,domain,prior&&this.digest(role,prior),
        prior?.pinned,prior?.anchor,prior?.importance,prior?.created]));
      return await this.manager.run(role,job,async ob=>{
        guard();
        const rows=await ob.list();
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
        const receipt=this.db.prepare('SELECT bucket FROM memory_write_records WHERE role_id=? AND job=?').get(role,job);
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
      this.db.prepare("SELECT json_extract(previous,'$.content') AS text FROM memory_versions WHERE role_id=?").all(role)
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
      inspect?:(rows:Bucket[])=>void){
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
      persistProposal(this,role,bucket,item,job,prior);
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
      const row=this.db.prepare('SELECT mode,state,created,candidates,attempts,retry_at FROM memory_jobs WHERE role_id=? AND id=?').get(role,job);
      if(row?.mode==='auto'&&((!row.candidates&&(!this.mayExtract(role)||!this.modelReady('memory-organize')))||(!authorize&&!this.mayAutoWrite(role))))fail(403,'memory_extraction_paused');
      if(row?.mode==='history'){
        const p=this.permissions(role);
        if(!authorize||!p.read||!p.value.retrieve||!this.mayExtract(role))fail(403,'memory_extraction_paused');
      }
      return row;
    };
    // Do not acquire an OB lease or consume an attempt for a paused extraction.
    const current=checkExtraction();
    if(current&&this.jobState(current)!==current.state)return;
    let entered=false;
    return this.manager.run(role,job,async ob=>{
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
      const extracting=row.mode==='auto'&&row.candidates===null;
      const retrying=extracting&&row.state==='failed';
      let expired=false,extractionStarted=false;
      let phase='source';
      let stale=false;
      const priorRows=new Map<string,Bucket>();
      const mayCompare=()=>{
        const policy=this.permissions(role);
        return policy.read&&policy.value.retrieve&&policy.value.structure!==false;
      };
      const check=()=>{
        verifyBinding();
        if(!this.active(role)||row.mode==='auto'&&(!this.permissions(role).auto||!authorize&&!this.mayAutoWrite(role)))throw Error('Disabled');
        if(priorRows.size&&(!mayCompare()||factRows(this,role,[...priorRows.values()],true).length!==priorRows.size)){
          stale=true;
          throw Error('Prior evidence changed');
        }
        if(row.mode==='sense'){
          if(!this.senseAllowed(role,Number(row.created))){stale=true;throw Error('Sense permission expired')}
          return [];
        }
        if(!sources.length){stale=true;throw Error('Missing evidence')}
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
          const source=this.source(role,String(s.message),row.mode==='auto');
          if(!source||source.revision!==s.revision){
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
      });
      try{
        verifyBinding();
        this.repo.transaction(()=>this.db.prepare('UPDATE memory_jobs SET attempts=attempts+1,retry_at=? WHERE role_id=? AND id=?')
          .run(Date.now()+60000*2**Math.min(6,Number(row.attempts)),role,job));
        const messages=check();
        const remaining=inputLimit-extractionSize(messages,preferences);
        if((history||row.mode==='auto')&&!row.candidates&&remaining<0){
          state(messages.length===1?'oversize':'cancelled');
          return;
        }
        phase='storage';
        await ob.health();
        const first=messages[0];
        let related:Prior[]|undefined;
        const refs=new Map<string,Bucket>();
        if(!signal?.aborted&&row.mode==='auto'&&!row.candidates&&mayCompare()&&remaining>100&&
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
        const proposed:Candidate[]=row.candidates?JSON.parse(String(row.candidates)):row.mode==='manual'?
          [{title:Array.from(first.text.trim()).slice(0,10).join(''),content:first.text,importance:6,domain:'event',sources:[first.id]}]:
          candidates.parse(await this.extractor.extract(messages,{role,job,check,related,preferences,signal}));
        signal?.throwIfAborted();
        phase='source';
        check();
        if(row.mode==='sense'){
          const origin=this.db.prepare("SELECT fingerprint FROM memory_intents WHERE role_id=? AND nonce=?").get(role,job);
          if(proposed.length!==1||proposed[0].sources.length!==1||proposed[0].sources[0]!==origin?.fingerprint)
            throw Error('Invalid sense evidence');
        }else if(proposed.some(item=>item.sources.some(id=>!messages.some(m=>m.id===id))))throw Error('Invalid evidence');
        // Check every source first. Previously reviewed jobs keep their exact contents.
        let items=(history||row.mode==='auto')&&!row.candidates?consolidate(proposed):proposed;
        if(history){
          // Historical extraction only adds reviewed observations. Never adopt a
          // pre-existing bucket or let past statements supersede a later edit.
          const snapshot=await ob.list();
          check();
          const seen=new Set(snapshot.map(r=>fingerprintOf(r.content)));
          for(const v of this.db.prepare("SELECT json_extract(previous,'$.content') AS content FROM memory_versions WHERE role_id=?").all(role))
            if(typeof v.content==='string')seen.add(fingerprintOf(v.content));
          const already=this.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND fingerprint=?');
          items=items.filter(item=>{
            delete item.link;delete item.details;
            const key=fingerprintOf(item.content);
            if(seen.has(key)||already.get(role,key))return false;
            seen.add(key);return true;
          });
        }
        if(row.mode==='auto'&&!row.candidates)for(const item of items){
          if(this.permissions(role).value.structure===false){delete item.details;delete item.link;}
          bindProposal(this,role,item,messages,refs);
        }
        const recorded=(item:Candidate)=>this.db.prepare('SELECT 1 FROM memory_write_records WHERE role_id=? AND job=? AND fingerprint=?')
          .get(role,job,fingerprintOf(item.content));
        if(items.some(item=>item.link)){
          if(!mayCompare()){stale=true;throw Error('Prior access disabled')}
          if(row.candidates){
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
        const corrections=items.filter(pendingCorrection);
        if(corrections.length){
          const current=await ob.list();
          check();
          reviewCorrections(this,role,current,corrections,messages);
        }
        const saveCandidates=()=>this.repo.transaction(()=>this.db.prepare('UPDATE memory_jobs SET candidates=? WHERE role_id=? AND id=?').run(JSON.stringify(items),role,job));
        saveCandidates();
        // Resolve ambiguity before writing any part of the batch.
        if(history&&!approved&&items.length)throw new ReviewRequired();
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
        for(const item of items){
          checkWrite();
          const inspect=pendingCorrection(item)?(rows:Bucket[])=>{
            checkWrite();
            if(reviewCorrections(this,role,rows,[item],messages)){
              saveCandidates();
              throw new ReviewRequired();
            }
          }:undefined;
          if(await this.write(role,job,ob,item,checkWrite,finishRenewal,item.link?priorRows.get(item.link.target):undefined,inspect))
            return 'renewed' as const;
        }
        state('done');
      }catch(error){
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
  tick(allowed?:(role:string)=>boolean,signal?:AbortSignal,page?:{openedAt:number;after:number}){
    const w=this.writer;
    if(!page)w.initialize();
    for(const row of w.db.prepare('SELECT role_id FROM memory_runtime_registry WHERE archived=0').all()){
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

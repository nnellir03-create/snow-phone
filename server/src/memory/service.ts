import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {FastifyInstance,FastifyReply,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail,parse,type textInput} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import {abortable} from '../upstream.ts';
import {activityHistory,activityProjection,barText,declinesActivityLookup,sceneMatch,recentForScene,projectedContext,sceneBooks,type Scope} from './scene-context.ts';
import {validOriginals} from './source-window.ts';
import {localMemoryOnly,memoryPrivacyBoundary} from '../core/tool-selection.ts';
import {fallbackTopicKeys,hasActionQuestion,questionEvidence,recalledPhrase} from './midterm-match.ts';
import {ContextBuilder} from '../context.ts';
import type {LocalMemoryRef} from '../business/chat-context.ts';
import {memoryPromptsV1} from '../prompts.ts';
import {characterCard,roleProfileFields} from '../core/wake-context.ts';
import {rankSpace,spaceDefaults,spaceQuery,spaceSemantic,spaceThreshold} from './space-search.ts';
import {reviewGraph} from './space-graph.ts';
import {MemoryWriter,MemoryScheduler,spaceSettings,settings,domains} from './jobs.ts';
import {groupActions,groupHistory,rebuild,rebuildActions,rebuildView,undoRebuild} from './rebuild.ts';
import {externalLinks,invalidateReviews,transfer,transferActions,transferRequest,transfers} from './exchange.ts';
import {maintenanceLog} from './maintenance.ts';
import {turnTrace,traceTurn,type TurnTrace,type ToolTrace} from './turn-trace.ts';
import {reviewActions,reviewTools} from './proposals.ts';
import {panelActions,ToolPanel} from './tool-panel.ts';
import {openMemoryTools} from './role-tools.ts';
import {automaticSearch,currentMemories,type SearchOptions} from './automatic.ts';
import {privateDocumentRows} from './query.ts';
import {inspectDialogue,readMidterm,type DialogueRef,type MidtermInput,type MidtermRead} from './midterm.ts';
import {hash,type Bucket,type OBAdapter} from './ob.ts';
import type {Encoder} from './encoder.ts';
import {currentFiles,qualifierMatch} from './vault-index.ts';
import {fuse,LocalIndex,standardWeights,topical,spaceWeightsSchema,weightsSchema} from './hybrid.ts';
import {factStamp,editFacts,evidenceGuard,factActions,factQuery,factRows,factView,groupSources,hasFacts,rankFacts,saveVersion,
  snapshotEvidence,type SnapshotEvidence} from './facts.ts';
import {automaticWeights,applySpace,members,resolveBinding,sharedSpace,spaceActions,spaceClock,spaceId,spaceLinks,spaceOptions,spacePolicy,spaceProfile,spaceView,vectorStore} from './spaces.ts';
import {applyCatalog,editStamps,catalog,catalogActions,checkMaterials,documentInfo,materialMatches,materialRows,
  materials,materialSource,profile,receiptScope,saveMaterial,tagged} from './catalog.ts';

const key=z.string().min(1).max(256);
const reference=z.strictObject({binding:z.uuid(),channel:z.uuid()});
export const sceneReference=reference.extend({role:key});
export const memoryTurn=reference.extend({message:key});
const item=z.strictObject({id:key,title:z.string().trim().min(1).max(200),text:z.string().min(1).max(16000),
  date:z.string().regex(/^(?:\d{4}-\d\d-\d\d)?$/),category:z.int().min(1).max(8)});
const unit=z.number().min(0).max(1);
const lockType=z.enum(['none','timed','permanent']);
const lock={lockType,unlockDate:z.iso.datetime({offset:true}).optional()};
const validLock=(value:{lockType:string;unlockDate?:string})=>(value.lockType==='timed')===(value.unlockDate!==undefined);
const section=z.enum(['library','settings','timeline','organizer','manage']);
const legacyRevision=z.string().regex(/^[a-f0-9]{64}$/);
const expectedMaterial={space:key.optional(),version:z.int().positive().optional()};
const ownerChanges=[
  z.strictObject({action:z.literal('edit'),item,legacyRevision:legacyRevision.optional()}),
  z.strictObject({action:z.literal('reauthorize'),id:key,legacyRevision}),
  z.strictObject({action:z.enum(['archive','forget']),id:key,value:z.boolean(),...expectedMaterial,legacyRevision:legacyRevision.optional()})
] as const;
const expectedLibrary=z.strictObject({space:z.uuid(),revision:z.int().nonnegative()}).nullable().optional();
const operation=z.discriminatedUnion('action',[
  ...factActions,
  ...panelActions,...reviewActions,
  ...spaceActions,
  z.strictObject({action:z.literal('spaceOptions')}),
  z.strictObject({action:z.literal('spaceCheck'),space:key}),
  z.strictObject({action:z.literal('spaceClassify'),space:z.string().min(1).max(512)}),
  ...catalogActions,
  ...groupActions,
  ...rebuildActions,
  ...transferActions,
  z.strictObject({action:z.literal('summarize')}),
  z.strictObject({action:z.literal('stageOriginals'),stage:z.uuid()}),
  z.strictObject({action:z.literal('checkEvidence'),kind:z.enum(['phase','detail','document']),id:key,version:z.int().nonnegative().optional(),
    space:key.optional(),stamp:z.string().length(64).optional()}),
  z.strictObject({action:z.literal('stageReview'),stage:z.uuid(),approve:z.boolean()}),
  z.strictObject({action:z.literal('view'),summary:z.literal(true).optional(),section:section.optional()})
    .refine(op=>!op.summary||!op.section),
  z.strictObject({action:z.literal('run'),selection:z.array(z.strictObject({id:key,revision:z.int().nonnegative()})).min(1).max(20).optional()}),
  z.strictObject({action:z.enum(['backup','archiveRole'])}),
  z.strictObject({action:z.literal('approve'),job:z.uuid(),profileRevision:z.int().nonnegative().optional()}),
  z.strictObject({action:z.enum(['retry','reject','splitFailed']),job:z.uuid()}),
  z.strictObject({action:z.literal('settings'),value:spaceSettings.partial({idle:true,interval:true})}),
  z.strictObject({action:z.literal('turn'),message:key}),
  z.strictObject({action:z.literal('save'),message:key}),
  ...ownerChanges,
  z.strictObject({action:z.enum(['pin','anchor']),id:key,value:z.boolean(),...expectedMaterial}),
  z.strictObject({action:z.literal('search'),query:key}),
  z.strictObject({action:z.literal('rankPreview'),query:key,weights:spaceWeightsSchema,threshold:z.number().nonnegative().optional(),library:expectedLibrary}),
  z.strictObject({action:z.literal('indexBatch'),restart:z.boolean(),library:expectedLibrary}),
  z.strictObject({action:z.literal('spaceGraph')}),
  z.strictObject({action:z.literal('spaceQueue'),space:key,selection:z.array(z.strictObject({id:key,revision:z.int().nonnegative()})).min(1).max(20)}),
  z.strictObject({action:z.literal('network'),includeItems:z.literal(true).optional()}),
  z.strictObject({action:z.literal('breath'),query:key,valence:unit.optional(),arousal:unit.optional(),includeItems:z.literal(true).optional()}),
  z.strictObject({action:z.literal('inbox')}),
  z.strictObject({action:z.literal('sendLetter'),title:z.string().min(1).max(120),text:z.string().min(1).max(10000),
    writer:z.string().max(80),...lock}).refine(validLock),
  z.strictObject({action:z.literal('letterLock'),id:key,...lock}).refine(validLock),
  z.strictObject({action:z.literal('letters'),query:z.string().max(256)}),
  z.strictObject({action:z.literal('letter'),title:key,text:z.string().min(1).max(10000)})
]);
const mailbox=z.object({letters:z.array(z.object({
  id:key,author:z.string(),user_name:z.string(),writer_name:z.string(),date:z.string(),created:z.string(),
  lock_type:lockType,unlock_date:z.string().nullable(),locked:z.boolean(),lock_owner:z.boolean(),
  title:z.string().optional(),content:z.string().optional()
}).refine(l=>!l.locked||l.title===undefined&&l.content===undefined))});
const written=z.object({ok:z.literal(true),id:key});
const conceptGraph=z.object({mode:z.literal('concept'),
  nodes:z.array(z.object({id:z.string(),label:z.string(),kind:z.enum(['wiki','tag','mixed']),
    freq:z.int(),buckets:z.array(key),anchor:z.boolean()})),
  edges:z.array(z.object({source:z.string(),target:z.string(),weight:z.number(),kind:z.literal('cooccur')}))});
const simulation=z.object({threshold:z.number(),total_candidates:z.int(),passed_count:z.int(),
  results:z.array(z.object({id:key,normalized:z.number(),passed_threshold:z.boolean(),
    scores:z.object({topic:z.number(),emotion:z.number(),time:z.number(),importance:z.number()})}))});
async function native<T>(ob:OBAdapter,input:object,schema:z.ZodType<T>,write=false){
  try{
    return schema.parse(await ob.native(input));
  }catch(error){
    if(write&&error instanceof Error&&error.message==='OB operation rejected')return fail(409,'memory_letter_lock');
    return write?fail(409,'memory_change_unconfirmed'):fail(503,'memory_native_unavailable');
  }
}
const category=(domain:string)=>domain==='person'?4:domains.findIndex(d=>d===domain)+1;
// Account logs are references, never snapshots of a prior account response.
const receiptReference=z.object({
  id:z.string(),material:z.object({
    space:z.string(),id:z.string(),origin:z.enum(['written','imported','document']),version:z.int(),
    updated:z.number().optional(),extracted:z.boolean().optional(),paragraph:z.int().optional(),
    start:z.int().optional(),end:z.int().optional(),chunkIndex:z.int().optional()
  })
});
function accountReferences(entries:unknown,space:string){
  if(!Array.isArray(entries))return [];
  return entries.flatMap(entry=>{
    const ref=receiptReference.safeParse(entry);
    return ref.success&&ref.data.material.space===space?[{...ref.data,title:'',text:''}]:[];
  });
}
const format=(row:Bucket,domain:string)=>({id:row.id,title:row.title,text:row.content,category:category(domain),
  date:row.tags.find(tag=>tag.startsWith('date:'))?.slice(5)??row.created.slice(0,10),
  ...!row.material?.space&&{anchor:row.anchor,pin:row.pinned,hidden:row.hidden},archived:row.archived});
type Ref=z.infer<typeof reference>;
type Session={role:string;binding:string;expires:number;order:number};
const acceptedTask=Symbol.for('snow-phone.acceptedTask');
type TaskRequest=FastifyRequest['raw']&{[acceptedTask]?:()=>boolean};
type SpaceChange=Extract<z.infer<typeof operation>,{action:'spaceBind'|'spaceSelect'}>;
type TaskBinding={current:(owner:string,ref:Ref)=>string;initialized:()=>void;transition:(op:SpaceChange)=>void;source?:{id:string;revision:number}};
const taskReference=z.object({ref:reference,operation:z.object({action:z.string(),message:z.unknown().optional()})});
const cancellableReads=new Set(['checkEvidence','stageOriginals','view','search','spaceGraph','network','breath','inbox','letters']);

// Dispatch already parsed operations from the same literal actions as the request schema.
function belongsTo<A extends string>(op:{action:string},schemas:readonly {shape:{action:{value:A}}}[]):op is {action:A}{
  return schemas.some(schema=>schema.shape.action.value===op.action);
}

function recallContext(content:string){
  return {messages:[{role:'user' as const,content}],
    tokens:{system:0,persona:0,history:0,worldbook:0,memory:0,app:0,current:Buffer.byteLength(content)}};
}

function uniqueAnswer(pool:Bucket[],question:(value:string,semantic?:boolean)=>boolean,barMatch?:ReturnType<typeof sceneMatch>,semantic?:Set<string>){
  // An incidental mention of the requested person must not make a direct bar answer ambiguous.
  const hits=pool.filter(row=>question(row.title+' '+row.content,semantic?.has(row.id))&&(!barMatch||barMatch(row.content,'memory')));
  if(!hits.length||hits.some(row=>row.content!==hits[0].content))return;
  const answer=hits.find(row=>!row.material)??hits[0];
  return !memoryPrivacyBoundary(answer.title+' '+answer.content)?answer:undefined;
}

function inspectLocal(w:MemoryWriter,role:string,refs:LocalMemoryRef[]){
  const saved=w.db.prepare("SELECT 1 FROM messages WHERE role_id=? AND id=? AND json_type(payload,'$.remembered')='true'");
  const calls=w.db.prepare(`SELECT json_extract(t.payload,'$.text') AS text FROM call_sessions c JOIN call_turns t ON c.id=t.call_id
    WHERE c.role_id=? AND c.id=? AND c.revision=? AND c.source_ordinal IS NULL AND t.id=? AND t.author IN ('user','char','assistant')
    AND json_type(t.payload,'$.remembered')='true' AND NOT COALESCE(json_extract(t.payload,'$.revoked'),0)`);
  return refs.flatMap(({call,id,revision})=>{
    const source=call===null?w.source(role,id):undefined;
    const text=call!==null?calls.get(role,call,revision,id)?.text:
      source?.revision===revision&&saved.get(role,id)&&source.text;
    return typeof text==='string'?[{title:'Saved memory',text}]:[];
  });
}

// Counts only. Never retain a query, candidate, filtered ID or model output here.
type RecallDiagnostics={
  elapsedMs:number;lookup:'ok'|'timeout'|'unavailable'|'disabled'|'privacy'|'warming';
  semantic:'ready'|'partial'|'unavailable'|'disabled'|'timeout'|'skipped';
  raw:number;filtered:number;regular:number;materials:number;dialogue:number;tools:number;
  eligible?:number;vectorReady?:number;
  duplicate:number;present:number;budget:number;count:number;lexical:number;semanticHits:number;
};
type RecallRefs={toolOnly?:true;reason?:string;diagnostics?:RecallDiagnostics;local?:LocalMemoryRef[];dialogue?:DialogueRef[];history?:{id:string;digest:string}[];phase?:{id:string;digests:string[]}};
export class MemoryService{
  private sessions=new Map<string,Session>();
  private readonly panel=new ToolPanel();
  private deviceAllowed?:(role:string)=>boolean;
  readonly index:LocalIndex;
  // Ephemeral like the request trace. Never persist queries or provider errors.
  // Keep source versions only. Never duplicate dialogue in durable recall logs.
  private recallRefs=new Map<string,RecallRefs>();
  private latest=new Map<string,{attempt:string;reason:string}>();
  private warming=new Map<string,Promise<void>>();
  recallBudget(role:string){
    const {read,value}=this.writer.permissions(role);
    return read?value.budget:0;
  }
  private cloudIndexes=new Map<string,{key:string;index:LocalIndex}>();
  private forRole(role:string){
    const w=this.writer;
    if(!this.cloud||this.index.encoder||!w.account)return this.index;
    const space=spaceId(w,role);
    const policy=space?spacePolicy(w,space):undefined;
    const config=policy?.embedding;
    const enabled=()=>{
      const p=w.permissions(role);
      return p.read&&p.value.retrieve&&spaceId(w,role)===space&&!!space&&
        spacePolicy(w,space).revision===policy?.revision;
    };
    if(!space||!config||!enabled()||this.cloud.available(config.independent,hash(space))?.provider!==config.provider)return this.index;
    const key=JSON.stringify([space,policy.revision]);
    const old=this.cloudIndexes.get(role);
    if(old?.key===key)return old.index;
    old?.index.close();
    const index=new LocalIndex(this.cloud.encoder({...config,space:hash(space)},enabled,role),vectorStore(w));
    this.cloudIndexes.set(role,{key,index});
    return index;
  }
  constructor(readonly writer:MemoryWriter,encoder?:Encoder,private cloud?:import('./cloud.ts').CloudEmbeddings){
    this.index=new LocalIndex(encoder,writer.account?vectorStore(writer):undefined);
    if(writer.account)writer.analysisIndex=role=>this.forRole(role);
    // Prewarm only the reviewed, readable role without blocking account startup.
    void writer.warmAccountRecall?.(undefined,role=>this.prewarm(role)).catch(()=>{});
  }
  private prewarm(role:string){
    const w=this.writer,prior=this.warming.get(role);
    if(prior)return prior;
    const check=()=>{
      if(!w.active(role)||!w.permissions(role).read)throw Error('Inactive memory reader');
    };
    const work=w.manager.run(role,randomUUID(),async ob=>{
      const {rows}=await ob.indexed(check);
      const {value}=w.permissions(role),weights=value.hybrid??(w.account?spaceDefaults:standardWeights);
      const encoder=this.forRole(role).encoder;
      if(encoder&&weights.enabled&&weights.semantic){
        encoder.prime?.();
        const documents=value.retrieve?materialRows(materials(w,role)):[];
        this.warmVectors(role,this.modelRows(role,[...rows,...documents]));
      }
    }).finally(()=>this.warming.delete(role));
    this.warming.set(role,work);
    return work;
  }
  // This guard must outlive the original request without retaining its text.
  private warmVectors(role:string,rows:Bucket[]){
    const w=this.writer,revision=this.revision(role);
    const guard=(batch?:Bucket[])=>{
      const {read,value}=w.permissions(role),weights=value.hybrid??(w.account?spaceDefaults:standardWeights);
      if(!read||!weights.enabled||!weights.semantic||revision!==this.revision(role)||
        batch&&(!currentFiles(batch)||this.modelRows(role,batch).length!==batch.length))
        throw Error('Stale memory index');
    };
    void this.forRole(role).warm(role,rows,guard).catch(()=>{});
  }
  async rememberSense(role:string,eventId:string,occurredAt:number,summary:string,valid:()=>boolean){
    try{
      if(!this.writer.account)this.writer.initialize();
      await this.writer.rememberSense(role,eventId,occurredAt,summary,valid);
    }catch{
      // A rejected or unavailable memory write must not interrupt outreach.
    }
  }
  openTools(owner:string,ref:z.infer<typeof memoryTurn>,turn:string,attempt:string,allowLookup=true){
    return openMemoryTools(this,owner,ref,turn,attempt,allowLookup);
  }
  revision(role:string){return this.writer.revision(role)}
  userProfile(role:string){
    const w=this.writer;
    const read=()=>{
      if(!w.account||!w.active(role))return;
      const p=w.permissions(role);
      if(!p.read||!p.value.retrieve)return;
      const profile=spaceProfile(w,role);
      if(profile.markdown.trim()&&Buffer.byteLength(profile.markdown)<=p.value.budget)return profile;
    };
    const current=read();
    if(current)return {text:current.markdown,verify:()=>isDeepStrictEqual(current,read())};
  }
  conversationSummary(role:string,message:string){
    if(!this.writer.account||!this.writer.active(role))return;
    return this.writer.stages.conversation(role,message);
  }
  observePressure(role:string,input:number,window?:number|null){this.writer.stages.pressure(role,input,window)}
  invalidate(role:string,drop=true){
    const cached=this.cloudIndexes.get(role);
    if(drop){cached?.index.close();this.cloudIndexes.delete(role)}
    else cached?.index.cancelWarm(role);
    // Ordinary edits keep unchanged content fingerprints. Every future
    // search still intersects vectors with the freshly authorized set.
    if(drop)this.index.invalidate(role);
    else this.index.cancelWarm(role);
    return this.writer.advanceRevision(role);
  }
  bind(owner:string,channel:string,role:string,expires:number,order:number){
    const w=this.writer;
    if(!w.account)w.initialize();
    for(const [key,value] of this.sessions)if(value.expires<=Date.now())this.sessions.delete(key);
    const key=owner+':'+channel;
    const previous=this.sessions.get(key);
    if(!previous&&this.sessions.size>=2048)return fail(429,'memory_binding_limit');
    if(previous&&previous.order>=order)return fail(409,'memory_stale');
    this.sessions.delete(key);
    if(!w.active(role)&&!w.unregistered(role))return fail(403,'memory_forbidden');
    const binding=randomUUID();
    this.sessions.set(key,{role,binding,expires,order});
    if(!w.account&&w.manager.indexed&&w.active(role)&&w.permissions(role).read&&
      (w.importApproval(role)?.account||w.db.prepare('SELECT 1 FROM memory_live_receipts WHERE role_id=? LIMIT 1').get(role)))
      void this.prewarm(role).catch(()=>{});
    return {binding,channel};
  }
  private session(owner:string,ref:Ref){
    const session=this.sessions.get(owner+':'+ref.channel);
    if(!session||session.binding!==ref.binding||session.expires<=Date.now()||
      !this.writer.active(session.role)&&!this.writer.unregistered(session.role))
      return fail(403,'memory_forbidden');
    return session;
  }
  checkEmbedding(owner:string,scope:{ref:Ref;slot:string;revision:number}){
    const role=this.current(owner,scope.ref),space=spaceId(this.writer,role);
    if(!this.writer.account||hash(space)!==scope.slot||spacePolicy(this.writer,space).revision!==scope.revision)
      return fail(409,'memory_stale');
  }
  current(owner:string,ref:Ref){
    return this.session(owner,ref).role;
  }
  prepare(owner:string,ref:z.infer<typeof memoryTurn>,turn:string,input:z.infer<typeof textInput>){
    const role=this.current(owner,ref);
    const db=this.writer.db;
    const source=db.prepare("SELECT ordinal FROM messages WHERE role_id=? AND id=? AND turn_id=? AND source_ordinal IS NULL AND deleted=0 AND author='user' AND json_extract(payload,'$.text')=?")
      .get(role,ref.message,turn,input.current.text);
    if(!source||!this.writer.source(role,ref.message)||input.current.id!==turn)return fail(403,'memory_source_invalid');
    const row=db.prepare("SELECT payload FROM profiles WHERE kind='char' AND id=?").get(role);
    const profile=JSON.parse(String(row?.payload));
    const projection=characterCard(profile);
    const projected=roleProfileFields(projection,18000);
    for(const [field,value] of Object.entries(projection)){
      if(input.persona?.[field]!==undefined&&input.persona[field]!==value)return fail(403,'memory_profile_mismatch');
      for(const suffix of ['StartExcerpt','EndExcerpt']){
        const key=field+suffix;
        if(input.persona?.[key]!==undefined&&input.persona[key]!==projected[key])return fail(403,'memory_profile_mismatch');
      }
    }
    if(this.writer.account){
      // Supply the persisted card even for clients that send only a role name.
      input.persona={...projected,...input.persona};
    }
    const history=db.prepare(`SELECT author,json_extract(payload,'$.text') text,json_extract(payload,'$.remembered') remembered,created_at,${this.writer.eventSourceSql()} AS event_source FROM messages
      WHERE role_id=? AND source_ordinal IS NULL AND author IN ('user','assistant','char') AND ordinal<? AND deleted=0 AND replaced_by_attempt IS NULL
      AND NOT COALESCE(json_extract(payload,'$.revoked'),0)
      UNION ALL SELECT t.author,json_extract(t.payload,'$.text'),json_extract(t.payload,'$.remembered'),t.created_at,0
      FROM call_turns t JOIN call_sessions c ON c.id=t.call_id WHERE c.role_id=? AND c.source_ordinal IS NULL AND t.author IN ('user','assistant','char')
      AND NOT COALESCE(json_extract(t.payload,'$.revoked'),0) ORDER BY created_at DESC`).all(role,source.ordinal,role);
    // Browser history ids are positional. Authorize by persisted source first;
    // an event cannot supply a history slot, even if the client repeats it.
    const allowed=new Map<string,number>(),events=new Set<string>(),saved=new Set<unknown>();
    for(const row of history){
      const key=JSON.stringify([row.author==='user'?'user':'assistant',row.text]);
      if(row.event_source){events.add(key);continue}
      allowed.set(key,(allowed.get(key)??0)+1);
      if(row.remembered)saved.add(row.text);
    }
    input.history=input.history.filter(item=>{
      const key=JSON.stringify([item.role,item.text]);
      if(!allowed.has(key)&&!events.has(key))return fail(403,'memory_history_mismatch');
      if(!events.has(key))return true;
      const remaining=allowed.get(key)??0;
      if(!remaining)return false;
      allowed.set(key,remaining-1);
      return true;
    });
    input.memories=!this.writer.account&&this.writer.permissions(role).read&&!sharedSpace(this.writer,role)?input.memories?.filter(text=>saved.has(text)):[];
    return role;
  }
  bindScene(owner:string,ref:z.infer<typeof sceneReference>,scope:Scope,query:string,input:z.infer<typeof textInput>){
    const {role}=ref,w=this.writer;
    if(this.current(owner,ref)!==role)return fail(403,'memory_forbidden');
    const profile=()=>w.db.prepare("SELECT revision,payload FROM profiles WHERE kind='char' AND id=?").get(role);
    const row=profile(),char=JSON.parse(String(row?.payload??'{}'));
    if(!row||input.persona?.name!==(char.name||char.nickname||'Char'))return fail(403,'memory_profile_mismatch');
    // Only use posts fetched from the bound role. Client fields were stripped
    // before binding, and must not be able to introduce a private post here.
    const ownPosts=()=>w.db.prepare(`SELECT json_extract(payload,'$.text') AS text FROM moments
      WHERE deleted=0 AND role_id=? AND json_extract(payload,'$.visibility')='public'
      AND json_type(payload,'$.text')='text' AND length(json_extract(payload,'$.text')) BETWEEN 1 AND 1000
      ORDER BY ordinal DESC,id DESC LIMIT 2`).all(role).map(row=>String(row.text));
    const posts=scope==='moments'&&!query?ownPosts():[];
    if(posts.length){
      input.app={...input.app,recentPublicPosts:JSON.stringify(posts)};
      query=posts[0]!;
    }
    let alias='';
    if(scope==='garden'){
      try{
        const record=JSON.parse(input.app?.gardenRecord??'{}');
        if(typeof record.species==='string')query=record.species.trim().slice(0,120);
        if(typeof record.localSpecies==='string')alias=record.localSpecies.trim().slice(0,60);
      }catch{/* An unstructured record has no species names. */}
    }
    if(scope==='game')query=barText(query);
    const bookQuery=[query,alias,scope==='moments'?input.app?.post:''].filter(Boolean).join(' ');
    const activity=scope==='book'||scope==='invitation'||scope==='shopping';
    if(activity)input.persona={...input.persona,...roleProfileFields(characterCard(char),18000)};
    const books=activity?{}:sceneBooks(w,role,scope,bookQuery);
    const stamp=w.db.prepare('SELECT total_changes() AS changes,data_version FROM pragma_data_version');
    let previous=stamp.get();
    const verify=()=>{
      if(this.current(owner,ref)!==role)return fail(409,'memory_stale');
      const current=stamp.get();
      if(isDeepStrictEqual(current,previous))return;
      if(profile()?.revision!==row.revision||posts.length&&!isDeepStrictEqual(posts,ownPosts())||
        !activity&&!isDeepStrictEqual(books,sceneBooks(w,role,scope,bookQuery)))
        return fail(409,'memory_stale');
      previous=current;
    };
    const {value,read}=w.permissions(role);
    const budget=read&&value.retrieve?Math.min(value.budget,scope==='moments'?180:activity?8000:900):0;
    const readContext=async(signal:AbortSignal,history:number,room:number)=>{
      const active=()=>{
        signal.throwIfAborted();
        const grant=w.permissions(role);
        return this.current(owner,ref)===role&&grant.read&&isDeepStrictEqual(grant.value,value);
      };
      const empty=(reason:string)=>({content:'',reason,recent:0,memories:0,verify});
      if(!budget||!active())return empty('disabled');
      if(activity){
        if(memoryPrivacyBoundary(query))return empty('disabled');
        const recent=activityHistory(w,role,history,query);
        if(!recent)return empty('disabled');
        const consentVersion=stamp.get();
        const latest=recent.findLast(item=>item.row.author==='user')?.row.text;
        const topic=topical(query)?query:latest;
        let verifyMemory:(()=>void)|undefined;
        let hits:Bucket[]=[],failure:string|undefined;
        if(topic&&topical(topic)){
          if(w.account){
            hits=await this.searchSpace(role,topic,()=>{
              if(!active())return fail(409,'memory_stale');
            },'automatic',undefined,undefined,{signal,localOnly:true,trace:trace=>{verifyMemory=trace.verify}});
          }else{
            const weights=value.hybrid??standardWeights;
            if(!weights.enabled||weights.lexical){
              const search=await this.lookup(role,randomUUID(),topic,signal,active,true);
              failure=search.failure;
              verifyMemory=()=>{if(!search.current())return fail(409,'memory_stale')};
              if(sharedSpace(w,role)){
                const entries=this.modelRows(role,materialRows(materials(w,role),false,false));
                search.pool.push(...entries);
                search.rows.push(...materialMatches(entries,topic));
              }
              hits=this.ranked(role,search.pool,search.rows,undefined,topic,weights).rows;
            }
          }
        }
        hits=hits.filter(r=>!r.hidden&&!r.archived&&!memoryPrivacyBoundary(r.content)&&
          !recent.some(item=>item.row.text===r.content)).slice(0,value.count);
        const {content,visible,selected}=activityProjection(recent,hits.map(r=>r.content),Math.min(room,budget));
        const evidence=hits.filter(r=>selected.includes(r.content));
        const check=()=>{
          verify();
          if(!active()||!isDeepStrictEqual(stamp.get(),consentVersion)&&!activityHistory(w,role,history,query)||
            recent.length&&!validOriginals(w,role,recent.map(r=>r.row),{})||
            evidence.length&&this.modelRows(role,evidence).length!==evidence.length)return fail(409,'memory_stale');
          if(evidence.length)verifyMemory?.();
        };
        check();
        return {content,reason:failure??(content?'included':recent.length||hits.length?'budget':'no_match'),
          recent:visible.length,memories:selected.length,verify:check};
      }
      if(!topical(query))return empty('no_match');
      if(room<=12)return empty('budget');
      const match=sceneMatch(scope,query,alias);
      const recent=recentForScene(w,role,query,history,match,scope);
      const weights=value.hybrid??(w.account?spaceDefaults:standardWeights);
      const search=(!weights.enabled||weights.lexical)?
        await this.lookup(role,randomUUID(),query,signal,active,true):undefined;
      if(!active()||search&&!search.current())return fail(409,'memory_stale');
      if(search&&!w.account&&sharedSpace(w,role)){
        const entries=this.modelRows(role,materialRows(materials(w,role),false,false));
        search.pool.push(...entries);
        search.rows.push(...materialMatches(entries,query));
      }
      const hits=search?this.ranked(role,search.pool,search.rows,undefined,query,weights,undefined,
        scope==='game'?match:undefined).rows:[];
      const eligible=(r:Bucket)=>(!r.material||!!r.material.space&&r.material.origin==='written')&&!r.hidden&&!r.archived&&!memoryPrivacyBoundary(r.content)&&
        r.content!==recent?.text&&match(r.content,'memory')&&
        (scope!=='moments'||!r.pinned||r.content.toLowerCase().includes(query.toLowerCase()));
      // Check both plant names against the same authorized snapshot, after rejecting unrelated pins.
      const memory=hits.find(eligible)??(scope==='garden'&&alias&&topical(alias)?search?.pool.find(eligible):undefined);
      const cap=Math.min(room,budget);
      for(const [r,m] of [[recent,memory],[undefined,memory],[recent,undefined]] as const){
        if(!r&&!m||r&&m&&value.count<2)continue;
        const content=projectedContext(scope,r?.text,m?.content);
        if(Buffer.byteLength(content)+12>cap)continue;
        const check=()=>{
          verify();
          if(!active()||search&&!search.current()||r&&!validOriginals(w,role,[r],{})||
            m&&!this.modelRows(role,[m]).length)return fail(409,'memory_stale');
        };
        check();
        return {content,reason:search?.failure??'included',recent:Number(!!r),memories:Number(!!m),verify:check};
      }
      return empty(search?.failure??(recent||memory?'budget':'no_match'));
    };
    return {books,verify,budget,readContext};
  }
  private async lookup(role:string,attempt:string,text:string,signal:AbortSignal,allowed:()=>boolean,inspect=false,indexed=false){
    const w=this.writer;
    const permission=w.permissions(role);
    let failure:string|undefined;
    let pool:Bucket[]=[],observed:Bucket[]=[];
    let rows:Bucket[]=[],originals:Bucket[]=[],version=this.revision(role);
    if(w.account&&permission.read&&permission.value.retrieve&&!memoryPrivacyBoundary(text)&&allowed()){
      pool=this.modelRows(role,materialRows(materials(w,role),false,false));
      rows=materialMatches(pool,text);
      originals=rows;
    }else if(!w.account&&permission.read&&!memoryPrivacyBoundary(text)&&!sharedSpace(w,role)){
      const deadline=AbortSignal.timeout(1800);
      const active=AbortSignal.any([signal,deadline]);
      try{
        rows=await abortable(w.manager.run(role,attempt,async ob=>{
          const check=()=>{
            active.throwIfAborted();
            if(!allowed())throw Error('Inactive memory request');
          };
          check();
          version=this.revision(role);
          let snapshot:Bucket[]=[];
          let results:Bucket[];
          if(indexed){
            const fresh=await ob.indexed(check);
            snapshot=fresh.rows;
            results=fresh.index.search(text.slice(0,2000));
          }else results=await ob.search(text.slice(0,2000),'automatic',check,w.importApproval(role)?.account,
            inspect?rows=>{snapshot=rows}:undefined);
          check();
          if(inspect){
            pool=this.modelRows(role,snapshot);
            observed=snapshot;
          }
          originals=results;
          return this.confirmed(role,results,true).filter(row=>!row.domain.some(d=>d==='fiction'||d==='inference'));
        }),active);
      }catch{failure=deadline.aborted?'timeout':'unavailable'}
    }
    signal.throwIfAborted();
    return {rows,originals,pool,observed,failure,current:()=>version===this.revision(role)};
  }
  private async spaceResult(role:string,query:string,check:()=>unknown,weights:z.infer<typeof spaceWeightsSchema>,
      threshold:number,pool:Bucket[],signal:AbortSignal,requested?:Bucket[],localOnly=false){
    const w=this.writer,space=spaceId(w,role),policy=w.permissions(role),revision=this.revision(role);
    if(!policy.read||!policy.value.retrieve)return fail(403,'memory_search_disabled');
    const phrase=recalledPhrase(query);
    pool=pool.filter(r=>!phrase?.refused&&(!phrase?.strict||phrase.literal.test((r.title+' '+r.content).normalize('NFKC').toLowerCase())));
    // An alternative admits only its own fragments and semantic matches. Without a pipe,
    // every identifier in the single query remains mandatory.
    const alternatives=query.split('|').map(t=>t.trim()).filter(Boolean).map(text=>({text,match:qualifierMatch(text)}));
    const branches=alternatives.length>1&&alternatives.some(b=>b.match)?alternatives.map(({text,match})=>({
      text,tokens:new Set(spaceQuery(text,true).tokens),ids:new Set(pool.filter(row=>!match||match(row)).map(row=>row.id))
    })):undefined;
    if(branches)pool=pool.filter(row=>branches.some(b=>b.ids.has(row.id)));
    else {
      const match=alternatives[0]?.match;
      if(match)pool=pool.filter(row=>match(row));
    }
    const verify=()=>{
      check();
      if(space!==spaceId(w,role)||revision!==this.revision(role)||!isDeepStrictEqual(policy,w.permissions(role))||
        this.modelRows(role,pool).length!==pool.length)return fail(409,'memory_stale');
      if(requested?.length){
        const current=privateDocumentRows(query,this.modelRows(role,materialRows(materials(w,role))));
        const ids=new Set(current?.map(r=>r.id));
        if(requested.some(r=>!ids.has(r.id)))fail(409,'memory_stale');
      }
    };
    verify();
    const matches=localOnly?[]:await spaceSemantic(this.forRole(role),role,pool,query,weights,signal,verify,branches);
    verify();
    const edges=policy.value.structure===false?[]:[...spaceLinks(w,space),...externalLinks(w,role,pool)];
    const baseline=requested??(branches?branches.flatMap(b=>b.text.includes('*')?[]:
      materialMatches(pool.filter(r=>b.ids.has(r.id)),b.text)):query.includes('*')?[]:materialMatches(pool,query));
    const original=new Map(pool.map(row=>[row.id,row]));
    const result=rankSpace(tagged(pool,catalog(w,role)),query,weights,matches??[],edges,baseline,threshold,branches);
    return {...result,unavailable:matches===undefined,rows:result.rows.map(r=>original.get(r.id)!)};
  }
  async searchSpace(role:string,query:string,check:()=>unknown,mode:'manual'|'owner'|'automatic'='owner',scope?:Bucket[],threshold?:number,options?:SearchOptions){
    if(mode!=='owner'&&localMemoryOnly(query))options={...options,localOnly:true};
    if(mode==='automatic')return automaticSearch(this,role,query,check,()=>{
      const index=this.forRole(role),revision=this.cloud?.revision();
      return {index,verify:()=>{
        if(index!==this.forRole(role)||revision!==this.cloud?.revision())fail(403,'memory_stale');
      }};
    },options);
    const w=this.writer,weights=w.permissions(role).value.hybrid??spaceDefaults;
    const pool=scope??this.modelRows(role,materialRows(materials(w,role)));
    const requested=privateDocumentRows(query,pool);
    return (await this.spaceResult(role,query,check,weights,threshold??(mode==='manual'?0:spaceThreshold(weights)),
      requested??pool,AbortSignal.timeout(20000),requested,options?.localOnly)).rows;
  }
  library(role:string,query:string){
    const w=this.writer,p=w.permissions(role);
    if(!p.read||!p.value.retrieve)return [];
    return materialMatches(materialRows(materials(w,role)),query);
  }
  private ranked(role:string,pool:Bucket[],lexical:Bucket[],matches:{id:string;score:number}[]|undefined,text:string,
      weights:z.infer<typeof spaceWeightsSchema>,facts?:ReturnType<typeof rankFacts>,barMatch?:ReturnType<typeof sceneMatch>){
    const linked=new Map(facts?.linked);
    const phrase=recalledPhrase(text);
    if(phrase?.refused)return {rows:[],diagnostics:[]};
    // A high similarity score must not bypass a possessive or date in a
    // conversational phrase. Keep the same scope for documents and memories.
    if(phrase?.strict){
      const matchesPhrase=(r:Bucket)=>phrase.literal.test((r.title+' '+r.content).normalize('NFKC').toLowerCase());
      pool=pool.filter(matchesPhrase);
      lexical=lexical.filter(matchesPhrase);
    }
    const qualifies=qualifierMatch(text);
    if(qualifies){
      const eligible=(row:Bucket)=>row.pinned||facts?.history.has(row.id)||qualifies(row,facts?.meta.get(row.id)?.eventOn);
      pool=pool.filter(eligible);
      lexical=lexical.filter(eligible);
    }
    const byId=new Map(pool.map(row=>[row.id,row]));
    const {retrieve}=this.writer.permissions(role).value;
    const labels=retrieve?catalog(this.writer,role):new Map();
    // Undefined means the optional path is unavailable. Both preview and chat
    // can still use exact labels and explicit timeline links, without expansion.
    if(this.writer.account){
      const edges=retrieve&&this.writer.permissions(role).value.structure!==false?[...spaceLinks(this.writer,spaceId(this.writer,role)),...externalLinks(this.writer,role,pool)]:[];
      const result=rankSpace(tagged(pool,labels),text,weights,matches??[],edges,lexical);
      return {...result,rows:result.rows.map(r=>byId.get(r.id)!)};
    }
    const full=matches!==undefined;
    const effective=full?weights:{...weights,lexical:weights.enabled?weights.lexical:1,semantic:0,
      tags:labels.size&&topical(text)?weights.tags:0,links:linked?.size?weights.links:0};
    // A full-sentence search can miss an exact topic. Use only the same
    // authorized snapshot and do not manufacture matches for generic chatter.
    const question=questionEvidence(text);
    const fallback=effective.enabled&&effective.lexical&&retrieve&&topical(text);
    if(question){
      // A native hit is a candidate, not proof of the requested person or date.
      // Check uniqueness against the authorized snapshot, not just the top hits.
      const semantic=new Set(matches?.map(hit=>hit.id));
      const unique=uniqueAnswer(pool,question,barMatch,semantic);
      // Version comparisons may explicitly request more than one verified subject.
      pool=pool.filter(row=>row===unique||facts?.history.has(row.id));
      lexical=lexical.filter(row=>row.id===unique?.id||facts?.history.has(row.id));
      if(fallback&&unique&&!unique.material&&!unique.pinned&&!lexical.some(r=>r.id===unique.id))lexical=[...lexical,unique];
    }else if(!lexical.some(r=>!r.pinned&&!r.material)&&fallback){
      // A distinctive topic is necessary, but shorter terms such as names
      // must also match. Never broaden a query by dropping those constraints.
      const keys=fallbackTopicKeys(text);
      if(keys.some(k=>/\p{Script=Han}/u.test(k)?k.length>=2:k.length>=5)){
        // fallbackTopicKeys returns only Han or Latin alphanumeric terms.
        const patterns=keys.map(k=>/^\p{Script=Han}/u.test(k)?k:new RegExp('(?<![\\p{Script=Latin}\\d])'+k+'(?![\\p{Script=Latin}\\d])','u'));
        const exact=pool.filter(row=>{
          if(row.pinned||row.material)return false;
          const value=(row.title+' '+row.content).normalize('NFKC').toLowerCase();
          return phrase?.literal.test(value)||patterns.every(p=>typeof p==='string'?value.includes(p):p.test(value));
        });
        if(exact.length<=6)lexical=[...lexical.filter(r=>!r.material),...exact,...lexical.filter(r=>r.material)];
      }
    }
    const result=fuse(tagged(pool,labels),lexical,matches??[],text,effective,linked,full);
    return {...result,rows:result.rows.map(row=>byId.get(row.id)!)};
  }
  private candidates(role:string,rows:Bucket[],facts:ReturnType<typeof rankFacts>|undefined,tools:'live'|'preview'|'none',paragraph=false){
    const w=this.writer,{auto,value}=w.permissions(role);
    const editable=tools!=='none'&&auto&&value.retrieve&&value.write&&!value.review?w.editableCandidates(role,rows):undefined;
    // The material pool has already been narrowed to one authorized paragraph.
    // Keep the original order within that paragraph and among the remaining hits.
    if(paragraph)rows=[...rows.filter(r=>r.material),...rows.filter(r=>!r.material)];
    return rows.map(row=>{
      const details=facts?.meta.get(row.id);
      // Price the exact serialized field in a preview without issuing a usable reference.
      return {...row,...(details&&{event:{eventOn:details.eventOn,state:details.state,subject:details.entity}}),
        source:materialSource(row),...(paragraph&&row.material&&{requested:true}),
        ...(editable?.has(row)&&{ref:tools==='live'?randomUUID():'0'.repeat(36)})};
    });
  }
  // Server-only. The scheduler binds the trigger, never a model-selected role or query.
  // Background activities use the account's existing local evidence. They never
  // send device readings, plant actions or scheduling instructions to an encoder.
  async activityRecall(role:string,history:readonly {author:string;text:string}[],signal:AbortSignal){
    const w=this.writer;
    if(!w.account||!history.length)return;
    const text=history.findLast(row=>row.author==='user')?.text;
    if(!text||declinesActivityLookup(history)||history.some(row=>row.author==='user'&&memoryPrivacyBoundary(row.text)))return;
    const permission=w.permissions(role),{value}=permission;
    if(!permission.read||!value.retrieve||!value.budget||!value.count)return;
    let verify:(()=>void)|undefined;
    const rows=await this.searchSpace(role,text,()=>signal.throwIfAborted(),'automatic',undefined,undefined,
      {signal,localOnly:true,trace:trace=>{verify=trace.verify}});
    if(!rows.length||!verify)return;
    const built=recallContext(text);
    const {selected}=new ContextBuilder().addCharacterMemories(built,rows,value.budget,value.count,memoryPromptsV1.recall);
    if(!selected.length)return;
    const evidence=rows.filter(row=>selected.some(item=>item.id===row.id));
    const check=verify;
    const valid=()=>{
      try{
        if(signal.aborted||!isDeepStrictEqual(permission,w.permissions(role)))return false;
        check();
        return this.modelRows(role,evidence).length===selected.length;
      }catch{return false}
    };
    if(valid())return {valid,value:built.messages.slice(0,-1).map(m=>m.content)};
  }
  async wakeRecall(role:string,id:string,context:string,signal:AbortSignal,active:()=>boolean){
    const w=this.writer,source=w.source(role,id);
    if(!source||source.author!=='user'||!w.permissions(role).read)return;
    if(w.account){
      const recall=await this.activityRecall(role,[{author:'user',text:source.text}],signal);
      if(recall)return {value:recall.value,valid:()=>active()&&w.source(role,id)?.revision===source.revision&&recall.valid()};
      return;
    }
    const permitted=()=>active()&&w.permissions(role).read&&w.source(role,id)?.revision===source.revision;
    // Bound cold runtime startup separately from F1's 1.8 second search window.
    const ready=AbortSignal.any([signal,AbortSignal.timeout(5000)]);
    try{
      await abortable(w.manager.run(role,randomUUID(),async ob=>{
        ready.throwIfAborted();
        if(!permitted())throw Error('Inactive wake');
        await ob.health();
      }),ready);
    }catch{
      signal.throwIfAborted();
      if(!permitted())return fail(409,'memory_stale');
      return;
    }
    const {rows,originals,current}=await this.lookup(role,randomUUID(),source.text,signal,permitted);
    if(!permitted())return fail(409,'memory_stale');
    const {value}=w.permissions(role);
    const built=recallContext(context);
    const {selected}=new ContextBuilder().addCharacterMemories(built,rows,Math.min(512,value.budget),Math.min(2,value.count),memoryPromptsV1.recall);
    const evidence=originals.filter(row=>selected.some(item=>item.id===row.id));
    const valid=()=>!signal.aborted&&current()&&w.permissions(role).read&&w.source(role,id)?.revision===source.revision&&
      this.confirmed(role,evidence,true).length===selected.length;
    if(!valid())return fail(409,'memory_stale');
    return {valid,value:built.messages.slice(0,-1).map(m=>m.content)};
  }
  async recall(owner:string,ref:z.infer<typeof memoryTurn>,turn:string,attempt:string,text:string,
    context:Parameters<ContextBuilder['addCharacterMemories']>[0],signal:AbortSignal,
    track?:(rows:Bucket[],tokens:number,refs:ReadonlyMap<string,string>,midterm?:MidtermRead,input?:MidtermInput,deadline?:AbortSignal)=>void,
    input?:MidtermInput){
    const started=performance.now(),w=this.writer;
    const role=this.current(owner,ref);
    const source=w.source(role,ref.message);
    signal.throwIfAborted();
    const valid=()=>!signal.aborted&&this.current(owner,ref)===role&&source?.author==='user'&&source.text===text&&
      w.db.prepare(`SELECT 1 FROM messages WHERE role_id=? AND id=? AND turn_id=? AND deleted=0 AND revision=?
        AND NOT COALESCE(json_extract(payload,'$.revoked'),0)`).get(role,ref.message,turn,source.revision);
    if(!valid())return fail(403,'memory_source_invalid');
    signal.throwIfAborted();
    if(w.unregistered(role))w.initialize(role);
    // Join this role's startup without sending chat text or spending the search budget.
    const readable=w.permissions(role).read;
    const account=readable&&w.importApproval(role)?.account;
    const native=!w.account&&readable&&w.db.prepare('SELECT 1 FROM memory_live_receipts WHERE role_id=? LIMIT 1').get(role);
    let available=true;
    const indexed=!w.account&&w.manager.indexed;
    if(!w.account&&!indexed&&(native||account)&&!sharedSpace(w,role)){
      const ready=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
      try{await abortable(native?w.manager.startup(role):w.warmAccountRecall(role),ready)}
      catch{signal.throwIfAborted();available=false}
      if(!valid())return fail(409,'memory_stale');
    }
    const initial=w.permissions(role),weights=initial.value.hybrid??(w.account?spaceDefaults:standardWeights);
    const index=this.forRole(role);
    const canRetrieve=input&&initial.read&&initial.value.retrieve;
    const hasTopic=input&&initial.read&&topical(text);
    const hybrid=!!(hasTopic&&weights.enabled&&index.encoder);
    const shortQuery=!!(input&&initial.read&&!hasTopic&&weights.enabled&&index.encoder&&hasActionQuestion(text));
    const organized=!!(canRetrieve&&initial.value.structure!==false&&factQuery(text)&&hasFacts(w,role));
    const extra=!!(canRetrieve&&hasTopic&&(w.account
      ? w.db.prepare('SELECT 1 FROM memory_entities WHERE space=? AND (role_id IS NULL OR role_id=?) LIMIT 1').get(spaceId(w,role),role)
      : w.db.prepare('SELECT 1 FROM memory_catalog WHERE role_id=? UNION ALL SELECT 1 FROM memory_materials WHERE role_id=? LIMIT 1').get(role,role)));
    const fallback=!!(canRetrieve&&hasTopic&&weights.enabled&&weights.lexical);
    const inspect=hybrid||organized||extra||fallback;
    const boundSpace=sharedSpace(w,role);
    const allowed=()=>Boolean(valid()&&boundSpace===sharedSpace(w,role)&&w.permissions(role).read&&(!account||w.importApproval(role)?.account));
    const deadline=Date.now()+1800;
    const local=AbortSignal.any([signal,AbortSignal.timeout(1800)]);
    // Encoding runs alongside retrieval. An optional encoder cannot hold
    // an otherwise complete turn for the whole ordinary search deadline.
    const cutoff=performance.now()+120;
    const stopQuery=new AbortController();
    const semanticSignal=AbortSignal.any([local,indexed?stopQuery.signal:AbortSignal.timeout(120)]);
    const encoding=(hybrid||shortQuery)&&weights.semantic&&available&&allowed()?
      index.query(text,semanticSignal,shortQuery,()=>{if(!allowed())throw Error('Stale query')}).catch(()=>undefined):undefined;
    let {rows,originals,pool,observed,current,failure}=available
      ?await this.lookup(role,attempt,text,signal,allowed,inspect,indexed)
      :{rows:[] as Bucket[],originals:[] as Bucket[],pool:[] as Bucket[],observed:[] as Bucket[],failure:'unavailable',current:()=>true};
    if(!current()||!valid())return fail(409,'memory_stale');
    const {read,value}=w.permissions(role);
    const check=(batch?:Bucket[])=>{
      signal.throwIfAborted();
      if(boundSpace!==sharedSpace(w,role)||!current()||!valid()||!isDeepStrictEqual(initial,w.permissions(role)))fail(409,'memory_stale');
      if(batch&&(!currentFiles(batch)||this.modelRows(role,batch).length!==batch.length))fail(409,'memory_stale');
    };
    let vector:Float32Array|undefined;
    const raw=originals.length,rejected=Math.max(0,raw-rows.length);
    const ordinary=inspect&&read&&!failure&&!memoryPrivacyBoundary(text)?pool.slice():undefined;
    let duplicate=0,lexical=rows.length;
    let semantic:RecallDiagnostics['semantic']=!read||!weights.enabled||!weights.semantic?'disabled':
      !index.encoder?'unavailable':'skipped';
    if(inspect)check();
    if(!read)index.invalidate(role);
    if(indexed&&hybrid&&weights.semantic&&!failure&&read){
      const docs=canRetrieve?materialRows(materials(w,role)):[];
      this.warmVectors(role,[...pool,...docs]);
    }
    let paragraph=false;
    if(extra){
      if(w.account){pool=[];rows=[];originals=[]}
      const documents=materialRows(materials(w,role));
      const selected=track&&initial.value.advancedQueries?privateDocumentRows(text,documents):undefined;
      paragraph=!!selected?.length;
      const lexical=selected??materialMatches(documents,text);
      pool.push(...selected??documents);
      originals.push(...lexical);
      rows.push(...lexical);
    }
    const facts=organized&&read&&observed.length?rankFacts(w,role,observed,text):undefined;
    if(facts){
      const allowed=(row:Bucket)=>!facts.ambiguous.has(row.id);
      pool=pool.filter(allowed);
      rows=rows.filter(allowed);
      originals=originals.filter(allowed);
    }
    let matches:{id:string;score:number}[]|undefined;
    if((hybrid||shortQuery)&&read&&deadline>Date.now()){
      try{
        // Allow encoding to overlap all mandatory work. Once the original
        // foreground allowance has elapsed, take only an already settled result.
        if(encoding){
          const left=Math.floor(cutoff-performance.now());
          if(left<=0)stopQuery.abort();
          const timer=left>0?setTimeout(()=>stopQuery.abort(),left):undefined;
          try{vector=await encoding}finally{clearTimeout(timer)}
        }
        if(hybrid&&pool.length&&(!weights.semantic||vector)){
          matches=!vector?[]:indexed?index.readySearch(role,pool,vector,check):
            await index.search(role,pool,vector,local,check);
        }
      }catch{/* Continue with the authorized non-vector channels. */}
      if(encoding)semantic=local.aborted||!vector&&semanticSignal.aborted?'timeout':!vector||hybrid&&pool.length&&!matches?'unavailable':
        hybrid&&pool.length&&index.status(role,pool).missing?'partial':'ready';
      check();
    }
    // Even without an encoder or catalog, disabling lexical hits must still
    // respect the saved weights and pins. Reuse the authorized OB result set.
    const filtered=originals.length>0&&!rows.length;
    if(pool.length&&(hybrid||extra||facts||fallback)||input&&read&&weights.enabled&&!weights.lexical){
      const candidates=pool.length?pool:this.modelRows(role,originals);
      const ranked=this.ranked(role,candidates,rows,matches,text,weights,facts);
      duplicate=ranked.diagnostics.filter(hit=>hit.duplicate).length;
      const regularIds=new Set(candidates.filter(r=>!r.material).map(r=>r.id));
      lexical=ranked.diagnostics.filter(hit=>hit.parts.lexical&&regularIds.has(hit.id)).length;
      originals=ranked.rows;
      rows=this.confirmed(role,originals,true);
    }else if(rows.length){
      // Basic recall has no extended snapshot. Narrow only the hits it supplied.
      const question=questionEvidence(text);
      if(question){
        const answer=uniqueAnswer(rows,question);
        rows=answer?[answer]:[];
      }
    }
    const candidates=this.candidates(role,rows,facts,track?'live':'none',paragraph);
    let midterm:MidtermRead|undefined;
    if(!w.account&&read&&input){
      const left=Math.floor(cutoff-performance.now());
      const rerankSignal=!indexed?local:left<=0?AbortSignal.abort():AbortSignal.any([local,AbortSignal.timeout(left)]);
      try{midterm=await readMidterm(w,role,ref.message,text,input,context,value.budget,value.count,candidates,
        vector&&!rerankSignal.aborted?(texts,order,unchanged)=>index.midterm(texts,order,vector!,weights,rerankSignal,()=>{check();unchanged()}):undefined)}
      catch{/* Optional local lookup. Never log the query or candidate messages. */}
      check();
    }
    const omitted=new Map<string,'count'|'present'|'budget'|'duplicate'>();
    const {selected,tokens}=new ContextBuilder().addCharacterMemories(context,read?candidates:[],
      value.budget-(midterm?.tokens??0),value.count-(midterm?.texts.length??0),
      memoryPromptsV1.recall,omitted);
    const refs:RecallRefs={dialogue:midterm?.sources,local:context.localMemoryRefs};
    let historyCost=0;
    if(facts&&selected.length){
      const prior=midterm;
      const earlier=selected.flatMap(row=>facts.history.get(row.id)??[]);
      const history=new ContextBuilder().addCharacterMemories(context,earlier,value.budget-tokens-(prior?.tokens??0),
        value.count-selected.length-(prior?.texts.length??0),memoryPromptsV1.history);
      historyCost=history.tokens;
      refs.history=history.selected.map(row=>({id:row.id,digest:hash(row.content)}));
      midterm={texts:[...prior?.texts??[],...history.selected.map(r=>r.content)],tokens:(prior?.tokens??0)+history.tokens,
        verify:()=>{prior?.verify();facts.verify()}};
      midterm.verify();
    }
    if(read&&input&&value.stage?.enabled){
      const prior=midterm;
      const phase=w.stages.recall(role,text,attempt,turn,input,context,value.budget-tokens-(prior?.tokens??0),
        value.count-selected.length-(prior?.texts.length??0));
      if(phase){
        historyCost+=phase.tokens;
        refs.phase={id:phase.phaseId,digests:phase.texts.map(text=>hash(text))};
        midterm={texts:[...prior?.texts??[],...phase.texts],tokens:(prior?.tokens??0)+phase.tokens,
          verify:()=>{prior?.verify();phase.verify()}};
      }
    }
    const reasons=new Set(omitted.values());
    const otherMemoryIncluded=context.tokens.memory>tokens;
    const reason=!read?'disabled':selected.length?'included':failure??(
      reasons.has('budget')?'budget':reasons.has('count')?'count':reasons.has('present')?'present':filtered?'filtered':
      otherMemoryIncluded?'other_context':'no_match');
    context.selection={...context.selection,memory:reason,otherMemoryIncluded};
    this.latest.set(role,{attempt,reason});
    const evidence=originals.filter(row=>selected.some(item=>item.id===row.id));
    if(!currentFiles(evidence))return fail(409,'memory_stale');
    const injected=this.logItems(role,selected.map(row=>rows.find(r=>r.id===row.id)!));
    const dropped=Array.from(omitted.values()),documents=injected.filter(row=>'material' in row&&row.material).length;
    refs.diagnostics={
      elapsedMs:Math.round(performance.now()-started),
      lookup:!read?'disabled':memoryPrivacyBoundary(text)?'privacy':failure==='timeout'?'timeout':
        failure==='warming'?'warming':failure?'unavailable':'ok',
      semantic,raw,filtered:rejected,lexical,semanticHits:matches?.length??0,
      ...(ordinary&&{eligible:ordinary.length,vectorReady:index.status(role,ordinary).ready}),
      regular:injected.length-documents,materials:documents,dialogue:refs.dialogue?.length??0,tools:0,
      duplicate:duplicate+dropped.filter(v=>v==='duplicate').length,
      count:dropped.filter(v=>v==='count').length,present:dropped.filter(v=>v==='present').length,
      budget:dropped.filter(v=>v==='budget').length
    };
    w.repo.transaction(()=>w.db.prepare('INSERT INTO memory_recall_logs VALUES(?,?,?,?,?,?,?)')
      .run(role,attempt,turn,ref.message,Date.now(),JSON.stringify(injected),tokens+historyCost));
    this.recallRefs.set(JSON.stringify([role,turn,attempt]),{...refs,reason});
    if(this.recallRefs.size>512)this.recallRefs.delete(this.recallRefs.keys().next().value!);
    // A turn with native tools tracks both automatic and explicit reads. Its own
    // verified update can retire an old version without clearing unrelated checks.
    if(track)track(evidence,tokens,new Map(selected.flatMap(row=>row.ref?[[row.id,row.ref] as const]:[])),midterm,input,
      indexed?local:undefined);
    return ()=>{
      if(boundSpace!==sharedSpace(w,role)||!current()||!valid()||!w.permissions(role).read||!currentFiles(evidence)||this.confirmed(role,evidence,true).length!==selected.length)
        return fail(403,'memory_stale');
      midterm?.verify();
    };
  }
  modelRows(role:string,originals:Bucket[],checks?:SnapshotEvidence){
    return this.confirmed(role,originals,true,true,checks).filter(row=>!this.writer.filteredDomain(row));
  }
  private readTrace(role:string,attempt:string){
    const w=this.writer;
    if(!w.account)return;
    const row=w.db.prepare('SELECT data FROM memory_recall_diagnostics WHERE role_id=? AND attempt=? AND space=?')
      .get(role,attempt,spaceId(w,role));
    if(row)return turnTrace.safeParse(JSON.parse(String(row.data))).data;
  }
  recordSkippedRecall(role:string,turn:string,attempt:string,message:string,reason:'privacy'|'skipped'){
    const w=this.writer;
    if(!w.account)return;
    const {read,value}=w.permissions(role);
    if(!read||!value.retrieve||!('automaticRecall' in value&&value.automaticRecall))return;
    this.recordToolRead(role,turn,attempt,message,[],0,traceTurn(value.vectorPolicy??'smart',reason));
  }
  recordToolRead(role:string,turn:string,attempt:string,message:string,rows:Bucket[],tokens:number,trace?:TurnTrace,tools?:ToolTrace){
    const w=this.writer;
    w.repo.transaction(()=>{
      const log=w.db.prepare('SELECT injected FROM memory_recall_logs WHERE role_id=? AND turn=? AND attempt=? AND message=?')
        .get(role,turn,attempt,message);
      if(!log){
        if(w.account&&(rows.length||trace)){
          w.db.prepare('INSERT INTO memory_recall_logs VALUES(?,?,?,?,?,?,?)')
            .run(role,attempt,turn,message,Date.now(),JSON.stringify(this.logItems(role,rows)),tokens);
          if(trace)w.db.prepare('INSERT INTO memory_recall_diagnostics VALUES(?,?,?,?)')
            .run(role,attempt,spaceId(w,role),JSON.stringify(trace));
          else this.recallRefs.set(JSON.stringify([role,turn,attempt]),{toolOnly:true});
          if(this.recallRefs.size>512)this.recallRefs.delete(this.recallRefs.keys().next().value!);
        }
        return;
      }
      const existing=JSON.parse(String(log.injected)) as {id:string}[];
      const prior=w.account?accountReferences(existing,spaceId(w,role)):existing;
      if(w.account&&prior.length!==existing.length)
        return fail(409,'memory_stale');
      const combined=new Map([...prior,...this.logItems(role,rows)].map(item=>[item.id,item]));
      const detail=this.readTrace(role,attempt);
      if(detail&&(tools||combined.size>prior.length)){
        if(tools){
          detail.diagnostics.toolCalls+=tools.toolCalls;
          detail.diagnostics.toolElapsedMs+=tools.toolElapsedMs;
          detail.diagnostics.toolLimited+=tools.toolLimited;
        }
        const added=combined.size-prior.length;
        detail.diagnostics.tools+=added;
        for(let i=0;i<added;i++)detail.contributions.push({tool:true});
        w.db.prepare('UPDATE memory_recall_diagnostics SET data=? WHERE role_id=? AND attempt=?')
          .run(JSON.stringify(detail),role,attempt);
      }
      const diagnostics=this.recallRefs.get(JSON.stringify([role,turn,attempt]))?.diagnostics;
      if(diagnostics)diagnostics.tools+=combined.size-prior.length;
      w.db.prepare('UPDATE memory_recall_logs SET injected=?, tokens=tokens+? WHERE role_id=? AND turn=? AND attempt=?')
        .run(JSON.stringify([...combined.values()]),tokens,role,turn,attempt);
    });
  }
  async conceptNetwork(ob:OBAdapter,ids:string[]){
    const allowed=new Set(ids);
    const graph=await native(ob,{action:'network',ids},conceptGraph);
    if(graph.nodes.some(node=>node.buckets.some(id=>!allowed.has(id))))return fail(503,'memory_native_unavailable');
    return graph;
  }
  async breathScores(ob:OBAdapter,ids:string[],args:{query:string;valence?:number;arousal?:number}){
    const allowed=new Set(ids);
    const result=await native(ob,{action:'breath',ids,query:args.query,valence:args.valence,arousal:args.arousal},simulation);
    if(result.results.some(row=>!allowed.has(row.id)))return fail(503,'memory_native_unavailable');
    return result;
  }
  // This runs under the same per-role OB lease as the initial list and the readback.
  private async changeLegacy(role:string,ob:OBAdapter,before:Bucket[],bucket:Bucket,
      op:z.infer<typeof ownerChanges[number]>,check:()=>void){
    const w=this.writer,{id}=bucket;
    const approval=w.importApproval(role);
    const reviewed=approval?.allows(id)??false;
    if(w.clearance(role,bucket)!=='local'||!approval?.ownerVersion?.(bucket,reviewed))return fail(403,'memory_local_only');
    if(before.filter(row=>row.id===id).length!==1)return fail(409,'memory_stale');
    // The page revision detects stale forms. Only a current host grant defines scope.
    const verify=(source=bucket)=>{
      check();
      if(!currentFiles([source]))return fail(409,'memory_stale');
      const version=w.importApproval(role)?.ownerVersion?.(bucket,reviewed);
      if(version&&!version.writable)return fail(503,'memory_review_failed');
      if(!version||version.revision!==op.legacyRevision)return fail(409,'memory_stale');
      return version;
    };
    // Commit the draft separately so a failed grant can never roll back to
    // an old owner digest that happens to match the newly written receipt.
    const saveDraft=(row:Bucket)=>w.repo.transaction(()=>w.recordDecision(role,row,'draft'));
    const saveReview=(row:Bucket|null)=>{
      const version=verify(row??bucket);
      try{version.save(row?w.digest(role,row):null)}catch{return fail(503,'memory_review_failed')}
      if(row)w.repo.transaction(()=>{
        w.recordDecision(role,row,'owner');
        if(!w.reviewed(role,id))return fail(409,'memory_stale');
      });
    };
    verify();
    const snapshot=(rows:Bucket[])=>this.snapshot(role,this.confirmed(role,rows),undefined,true);
    if(op.action==='reauthorize'){
      if(reviewed||!w.permissions(role).read||bucket.hidden||bucket.archived||w.filteredDomain(bucket))
        return fail(403,'memory_local_only');
      this.invalidate(role,false);
      saveDraft(bucket);
      saveReview(bucket);
      return snapshot(before);
    }
    if(op.action!=='edit'){
      if(reviewed||op.value||(op.action==='archive'?!bucket.archived:bucket.archived||!bucket.hidden))
        return fail(403,'memory_local_only');
      this.invalidate(role);
      if(op.action==='archive')await ob.restore(id,verify);
      else await ob.update(id,{dont_surface:0},verify);
      const rows=await ob.list(check);
      const restored=rows.find(row=>row.id===id);
      if(!restored||w.clearance(role,restored)!=='local'||restored.archived||
          restored.hidden!==(op.action==='archive'&&bucket.hidden))return fail(409,'memory_change_unconfirmed');
      verify(restored);
      return snapshot(rows);
    }
    const shown=format(bucket,this.domain(bucket,bucket.domain[0],approval));
    const {title,text,category:kind,date}=op.item;
    if(shown.title===title&&shown.text===text&&shown.category===kind&&shown.date===date)return snapshot(before);
    // The displayed creation date is only a fallback. Never turn it into a new tag on save.
    const tags=shown.date===date?bucket.tags:
      [...bucket.tags.filter(tag=>!tag.startsWith('date:')),...date?['date:'+date]:[]];
    const domain=shown.category===kind?bucket.domain:[domains[kind-1]];
    this.invalidate(role);
    await ob.update(id,{...(shown.title!==title&&{title}),...(shown.text!==text&&{content:text}),
      ...(domain!==bucket.domain&&{domain:domain[0]}),...(tags!==bucket.tags&&{tags:tags.join(',')})},
      reviewed?verify:()=>saveReview(null));
    const rows=await ob.list();
    const matches=rows.filter(row=>row.id===id),updated=matches[0];
    if(matches.length!==1||w.clearance(role,bucket)!=='local'||updated.title!==title||
       updated.content!==(shown.text===text?text:text.trim())||
       !isDeepStrictEqual(updated.domain,domain)||!isDeepStrictEqual(updated.tags,tags)||
       updated.archived!==bucket.archived||updated.hidden!==bucket.hidden)return fail(409,'memory_change_unconfirmed');
    // A legitimate edit changes the source file. Verify the new bytes before
    // recording the owner's version, even if the host revoked access meanwhile.
    if(!currentFiles([updated]))return fail(409,'memory_stale');
    // Persist the local restriction with the new content before trying to
    // carry forward consent. A missing receipt cannot restore the host grant.
    saveDraft(updated);
    if(reviewed)saveReview(updated);
    check();
    return snapshot(rows);
  }
  private domain(row:Bucket,domain:string,approval:ReturnType<MemoryWriter['importApproval']>){
    // Keep scoped drafts visible to the owner. Model reads still require allows().
    return domain==='ghost_self'&&approval?.account&&(approval.allows(row.id)||approval.ownerVersion?.(row,false))
      ?'character_self':this.writer.domainAlias(domain);
  }
  // Keep original domains until every digest check has finished.
  private confirmed(role:string,rows:Bucket[],forModel=false,original=!forModel,checks?:SnapshotEvidence){
    if(sharedSpace(this.writer,role))rows=rows.filter(row=>row.material?.space);
    const decisionFor=checks?.decision??this.writer.confirmedDecisions(role,rows);
    // A job can produce unrelated memories. Check the evidence for this bucket only.
    // Withdrawal changes the message revision, so match its stable identity across revisions.
    const visible=forModel&&(checks?.current??evidenceGuard(this.writer,role,false,rows));
    const authorized=rows.some(r=>r.material)&&checkMaterials(this.writer,role,rows,!forModel);
    const approval=this.writer.importApproval(role,rows);
    const alias=(row:Bucket,domain:string)=>this.domain(row,domain,approval);
    return rows.filter(row=>{
      if(row.material)return authorized&&authorized.has(row.id);
      if(row.id.startsWith('material-'))return false;
      if(forModel&&(row.hidden||row.archived))return false;
      const decision=decisionFor(row);
      if(decision==='local')return (!forModel||approval?.allows(row.id))&&row.domain.length===1&&category(alias(row,row.domain[0]))>0;
      return decision==='native'&&(!visible||visible(row.id));
    }).map(row=>original||row.material?row:{...row,domain:row.domain.map(d=>alias(row,d))});
  }
  private logItems(role:string,rows:Bucket[]){
    // Never leave a second copy of a document or an imported note in a recall log.
    if(this.writer.account)return accountReferences(rows,spaceId(this.writer,role));
    return this.formatted(role,rows,new Set(rows.map(r=>r.id))).map(row=>row.material?{...row,title:'',text:''}:row);
  }
  private itemSources(role:string,rows:Bucket[]){
    const w=this.writer;
    const scope=receiptScope(w,role);
    // Start with the requested receipts even for a short recall log in a large role.
    const sources=w.db.prepare(`SELECT DISTINCT r.bucket,m.id,m.revision,${w.promotedSourceSql('m')} AS promoted FROM memory_live_receipts r
      ${scope.join}
      CROSS JOIN memory_source_map s ON s.role_id=r.role_id AND s.job=r.job
      JOIN messages m ON m.id=s.message AND m.role_id=s.role_id AND m.revision=s.revision
      WHERE r.role_id=? AND r.bucket IN (SELECT value FROM json_each(?)) AND m.deleted=0
        AND m.replaced_by_attempt IS NULL AND NOT coalesce(json_extract(m.payload,'$.revoked'),0)
        AND s.message IN (SELECT value FROM json_each(r.sources))
      ORDER BY r.bucket,m.id`).all(...scope.args,role,JSON.stringify(rows.map(r=>r.id)));
    return groupSources(sources);
  }
  private formatted(role:string,rows:Bucket[],visible=new Set(this.modelRows(role,rows).map(r=>r.id)),
      sources=this.itemSources(role,rows),approval=this.writer.importApproval(role,rows),checks?:SnapshotEvidence){
    const w=this.writer,read=w.permissions(role).read,ids=JSON.stringify(rows.map(r=>r.id));
    const local=new Set(w.account?[]:w.db.prepare(`SELECT bucket FROM memory_clearance WHERE role_id=? AND decision='local'
      AND bucket IN (SELECT value FROM json_each(?))`).all(role,ids).map(r=>r.bucket));
    const unavailable=read?rows.filter(r=>!r.material&&!r.hidden&&!r.archived&&!visible.has(r.id)&&!local.has(r.id)):[];
    const decision=checks?.decision??(unavailable.length?w.confirmedDecisions(role,unavailable):undefined);
    // Use the same task time as the activity log, never an inferred or client date.
    const scope=receiptScope(w,role);
    const latest=new Map(w.db.prepare(`SELECT r.bucket,MAX(j.created) AS time FROM memory_live_receipts r
      ${scope.join}
      JOIN memory_jobs j ON j.role_id=r.role_id AND j.id=r.job
      WHERE r.role_id=? AND r.bucket IN (SELECT value FROM json_each(?)) AND j.mode='auto' AND j.state='done'
      GROUP BY r.bucket`).all(...scope.args,role,ids).map(r=>[r.bucket,r.time]));
    return rows.map(row=>{
      const time=latest.get(row.id);
      const refs=sources.get(row.id);
      const origin=row.material?.origin??(local.has(row.id)?'legacy':
        refs?.some(r=>r.promoted)?'promoted':refs?'chat':'other');
      const readable=read&&visible.has(row.id);
      const unavailableReason=readable?undefined:!read?'disabled':row.hidden||row.archived?'hidden':
        w.filteredDomain(row)?'filtered':
        !row.material&&origin!=='legacy'&&decision?.(row)==='native'?'evidence':'permission';
      return {...format(row,row.material?row.domain[0]:this.domain(row,row.domain[0],approval)),origin,readable,
        ...(unavailableReason&&{unavailableReason}),...(row.material&&{material:row.material}),
        ...(typeof time==='number'?{autoOrganizedAt:time}:{})};
    });
  }
  private accountRecallPage(role:string,allowed:Bucket[],all:ReturnType<typeof materials>){
    const w=this.writer,space=spaceId(w,role);
    const {read,value}=w.permissions(role);
    const page:{created:number;attempt:string;tokens:number;toolOnly?:true;diagnostics?:RecallDiagnostics;injected:ReturnType<typeof accountReferences>}[]=[];
    if(!read||!value.retrieve)return page;
    const visible=new Map(allowed.map(row=>[row.id,row.material]));
    const documents=new Map(all.filter(m=>m.kind==='document').map(m=>[m.id,m]));
    // Apply the page limit to displayable receipts, not to the first raw rows.
    // A stale reference must not hide a still-authorized item from the same turn.
    const rows=w.db.prepare(`SELECT l.created,l.turn,l.attempt,l.tokens,l.injected FROM memory_recall_logs l
      JOIN messages msg ON msg.role_id=l.role_id AND msg.id=l.message
      WHERE l.role_id=? AND msg.deleted=0 AND msg.replaced_by_attempt IS NULL
        AND NOT coalesce(json_extract(msg.payload,'$.revoked'),0) AND json_valid(l.injected)
      ORDER BY l.created DESC,l.rowid DESC`);
    for(const record of rows.iterate(role)){
      const injected=accountReferences(JSON.parse(String(record.injected)),space).filter(ref=>{
        const doc=documents.get(ref.material.id);
        if(doc){
          documents.delete(doc.id);
          for(const part of materialRows([doc]))if(!w.filteredDomain(part))visible.set(part.id,part.material);
        }
        return isDeepStrictEqual(visible.get(ref.id),ref.material);
      });
      if(!injected.length)continue;
      const {diagnostics,toolOnly}=this.recallRefs.get(JSON.stringify([role,record.turn,record.attempt]))??{};
      page.push({...(toolOnly&&{toolOnly}),...(diagnostics&&{diagnostics:{...diagnostics}}),created:Number(record.created),attempt:String(record.attempt),tokens:Number(record.tokens),injected});
      if(page.length===100)break;
    }
    return page;
  }
  private snapshot(role:string,rows:Bucket[],part?:z.infer<typeof section>|'summary',readOnly=false){
    const w=this.writer;
    if(!readOnly)w.pruneSense();
    const {read,auto,value}=w.permissions(role);
    if(!w.account&&!readOnly&&read&&value.retrieve){
      const unwitnessed=new Set(w.db.prepare(`SELECT bucket FROM memory_clearance WHERE role_id=? AND decision='native'
        EXCEPT SELECT bucket FROM memory_visible_sources WHERE role_id=?`).all(role,role).map(v=>v.bucket));
      const missing=rows.filter(r=>!r.hidden&&!r.archived&&unwitnessed.has(r.id)&&w.clearance(role,r)==='native'&&!w.filteredDomain(r));
      if(missing.length)w.repo.transaction(()=>{for(const row of missing)w.surface(role,row,true)});
    }
    if(!readOnly&&part&&part!=='settings')w.stages.view(role,'validate');
    if(part==='summary'){
      // Owner counts include hidden items and exclude archived records.
      const notes=w.account?undefined:w.db.prepare(`SELECT count(*) AS n FROM memory_materials
        WHERE role_id=? AND kind!='document' AND NOT COALESCE(json_extract(value,'$.archived'),0)
          AND (kind!='imported' OR json_extract(value,'$.authorized')=1)`).get(role);
      let count=Number(notes?.n??0),anchors=0;
      let center;
      if(w.account){
        const all=materials(w,role).filter(m=>m.space&&m.authorized&&!m.archived);
        const entries=all.filter(m=>m.kind!=='document');
        const {space,target,choices}=spaceOptions(w,role);
        const reviews=w.db.prepare(`SELECT count(*) n FROM memory_current_jobs j JOIN memory_space_jobs b
          ON b.role_id=j.role_id AND b.job=j.id WHERE j.role_id=? AND b.space=? AND j.state='review'`).get(role,space);
        center={name:choices.find(c=>c.id===space)?.name,target,documents:all.length-entries.length,reviews:Number(reviews?.n??0)};
        count+=entries.length;

      }
      for(const row of rows){
        if(row.archived)continue;
        count++;
        if(!w.account&&row.anchor)anchors++;
      }
      return {online:true,...w.account&&{replyQueue:true,center},summary:{count,...!w.account&&{anchors}}};
    }
    const activeLibrary=sharedSpace(w,role);
    const index=this.forRole(role);
    const common={settings:value,...w.account&&{toolAllowed:this.deviceAllowed?.(role)??true,toolCount:Number(w.db.prepare('SELECT count(*) AS n FROM memory_tool_reviews WHERE role_id=? AND space=?').get(role,spaceId(w,role))?.n??0),roleBehavior:w.permissions(role).roleBehavior},effective:{read,auto},online:true,...w.account&&{replyQueue:true,
      checkInterval:spacePolicy(w,spaceId(w,role)).interval,
      libraryPolicy:activeLibrary?{space:activeLibrary,revision:spacePolicy(w,activeLibrary).revision}:null}};
    const showIndex=read&&(w.account?value.retrieve:!!index.encoder);
    const all=part==='settings'&&!showIndex?[]:materials(w,role);
    const indexInfo=(allowed:Bucket[])=>({
      ...w.account&&showIndex&&{indexModel:spacePolicy(w,spaceId(w,role)).embedding?.model},
      index:index.status(role,showIndex?[...allowed,...value.retrieve?
        this.modelRows(role,materialRows(all.filter(m=>m.kind==='document'))):[]]:[]),
      weights:value.hybrid??(w.account?spaceDefaults:standardWeights),stage:w.stages.view(role)
    });
    if(part==='settings'){
      const indexed=showIndex?this.modelRows(role,[...rows,...materialRows(all,true,false)]):[];
      return {...common,...indexInfo(indexed),...w.account&&{automaticWeights:automaticWeights(w,role)}};
    }
    const approval=w.importApproval(role,rows),meta=catalog(w,role);
    const pendingImports=new Set(all.filter(m=>m.kind==='imported'&&!m.authorized).map(m=>m.id));
    const ownerRows=[...rows,...materialRows(all,true,false)];
    const checks=snapshotEvidence(w,role,ownerRows);
    const allowed=this.modelRows(role,ownerRows,checks);
    const visible=new Set(allowed.map(r=>r.id));
    const sources=this.itemSources(role,ownerRows);
    const stamps=w.account?editStamps(w,role,all,meta):undefined;
    const byMaterial=new Map(all.map(m=>[m.id,m]));
    const items=this.formatted(role,ownerRows,visible,sources,approval,checks).map((row,i)=>{
      const ids=sources.get(row.id)?.map(s=>s.id)??[];
      const localOnly=row.origin==='legacy'&&!approval?.allows(row.id);
      const version=row.origin==='legacy'&&approval?.ownerVersion?.(ownerRows[i],!localOnly);
      const m=byMaterial.get(row.id),plan=m?.manualMerge;
      return {...row,...meta.get(row.id),...w.account&&m&&{editStamp:stamps?.get(row.id),
        ...m.quote&&{chatQuote:true},...m.history&&{fromHistory:true},
        ...read&&value.retrieve&&{topics:[m.title,m.identity?.entity,...m.identity?.aliases??[]].filter(Boolean)},
        canMerge:read&&value.retrieve&&m.kind==='written'&&!m.extracted&&!m.history&&!m.quote&&!m.locked&&!plan&&!ids.length&&visible.has(row.id),
        canUndoMerge:!!(read&&value.retrieve&&plan&&plan.role===role&&!m.archived&&plan.createdStamp===stamps?.get(row.id)&&plan.sources.every(x=>x.stamp===stamps?.get(x.id)))},
        ...(pendingImports.has(row.id)&&{pendingImport:true}),...!w.account&&{localOnly},
        ...(version&&version.writable&&{legacyRevision:version.revision}),
        ...(version&&version.writable&&localOnly&&row.unavailableReason==='permission'&&{canReauthorize:true}),
        ...w.account&&ids.length&&{sourceVersions:sources.get(row.id)?.map(ref=>ref.revision)},
        sourceId:ids.length===1?ids[0]:undefined,sourceIds:ids};
    });
    const documents=all.filter(m=>m.kind==='document').map(m=>part&&part!=='manage'?
      {id:m.id,version:m.version,authorized:m.authorized,...w.account&&read&&value.retrieve&&part==='library'&&m.authorized&&!m.hidden&&!m.archived&&
        {title:m.title,space:m.space,updated:m.updated,...meta.get(m.id)}}:documentInfo(m,meta));
    const library={...common,items,documents,...w.account&&{currentSpace:spaceId(w,role),
      ...part==='library'&&{libraryFolders:spaceView(w,role,all).folders}}};
    const scheduleState=()=>{
      if(!w.account)return {};
      const space=spaceId(w,role),allowed=this.deviceAllowed??(()=>true);
      const {count:spaceQueued,retrying}=w.queueState(role,allowed);
      const due=spaceClock(w,space).due;
      const status=!auto?'paused':!allowed(role)||!w.mayExtract(role)||!w.mayAutoWrite(role)?'permission':
        !w.modelReady('memory-organize')?'model':spaceQueued<5&&!retrying?'collecting':due===undefined?'pending':due>Date.now()?'scheduled':'due';
      return {spaceQueued,spaceSchedule:{status,due,...retrying&&{retrying}}};
    };
    const management=()=>({...w.account&&{...scheduleState(),spaces:{...spaceView(w,role,all),stamp:factStamp(w,role,stamps),provider:this.cloud?.available()??null,embeddingSlot:hash(spaceId(w,role)),independent:this.cloud?.available(true,hash(spaceId(w,role)))??null,configRevision:this.cloud?.revision?.()}},profile:profile(w,role,ownerRows,meta,checks),rebuilds:rebuildView(w,role),transfers:transfers(w,role,all)});
    if(part==='library'||part==='manage'){
      const factIds=read&&value.retrieve?factRows(w,role,ownerRows,true,checks).map(r=>r.id):[];
      return {...library,factIds,...(part==='manage'&&management())};
    }
    const facts=factView(w,role,ownerRows,checks,stamps);
    if(part==='timeline')return {...library,facts};
    const recalls=w.account?this.accountRecallPage(role,allowed,all):
      w.db.prepare('SELECT * FROM memory_recall_logs WHERE role_id=? ORDER BY created DESC LIMIT 100').all(role);
    const projectGraph=reviewGraph(w,role);
    const currentProfile=w.account?spaceProfile(w,role):undefined;
    const reviewSources=w.db.prepare('SELECT message,revision FROM memory_source_map WHERE role_id=? AND job=?');
    const jobs=w.db.prepare(`SELECT j.*, (SELECT space FROM memory_space_jobs b WHERE b.role_id=j.role_id AND b.job=j.id) AS reviewSpace,
      json_extract(j.candidates,'$.extras.semanticUnavailable') AS semanticUnavailable,
      json_extract(j.candidates,'$.extras.batch') AS batch,
      (SELECT count(*) FROM memory_source_map s WHERE s.role_id=j.role_id AND s.job=j.id) n,
      EXISTS(SELECT 1 FROM memory_write_records r WHERE r.role_id=j.role_id AND r.job=j.id) written
      FROM memory_jobs j WHERE role_id=? AND state!='ready'
        ${w.account?'AND j.id IN (SELECT id FROM memory_current_jobs WHERE role_id=j.role_id AND destination=?)':''}
      ORDER BY state='review' DESC,state='failed' DESC,created DESC,j.rowid DESC LIMIT 100`).all(role,...w.account?[spaceId(w,role)]:[]);
    const last=this.latest.get(role);
    const logs=[...w.account?maintenanceLog(w,role):[],...jobs.map(j=>{
      const state=w.jobState(j);

      const draft=state==='review'?JSON.parse(String(j.candidates)):undefined;
      const review=Array.isArray(draft)?draft:draft?.items;
      const graph=draft?.extras?.links?.length||j.reviewSpace&&review?.some((item:{graph?:unknown})=>item.graph);
      const sources=w.account&&review?reviewSources.all(role,j.id):[];
      const stale=w.account&&review&&(!sources.length||sources.some(s=>
        w.source(role,String(s.message),j.mode==='auto'||j.mode==='selected')?.revision!==s.revision));
      const blocked=stale||w.account&&review&&(j.reviewSpace!==currentProfile?.space||j.mode==='selected'&&!read);
      const profileSkipped=!!(currentProfile&&(draft?.extras?.profile?.length||draft?.extras?.profileDraft)&&
        (blocked||!read||!value.retrieve||value.structure===false||!currentProfile.automatic||currentProfile.locked||
          draft.extras.profileDraft&&(!auto||!value.write||!('organizerAgent' in value&&value.organizerAgent))||
          draft.extras.revision!==currentProfile.revision));
      const entries=profileSkipped?[]:draft?.extras?.profile;
      const projection=graph||blocked?projectGraph(blocked?undefined:j.reviewSpace,review,draft.extras?.links??[],entries):
        {review,profileEntries:entries};
      return {job:j.id,time:Number(j.created),count:j.n,...j.mode==='history'?{history:true}:{},...j.mode==='selected'&&{selected:true},type:j.mode==='manual'&&state==='done'?'saved':state,
        ...state==='failed'&&w.account&&{attempts:Number(j.attempts),retryAt:Number(j.retry_at),expiresAt:j.mode==='auto'?Number(j.created)+86400000:undefined},
        reason:state==='failed'?w.failureReason(role,String(j.id)):undefined,
        ...(w.canSplit(j)&&{canSplit:true}),
        ...(j.semanticUnavailable&&{semanticUnavailable:true}),
        ...w.account&&j.batch&&{batch:JSON.parse(String(j.batch))},
        ...profileSkipped&&{profileSkipped,...draft?.extras?.profileDraft&&{profileDraftBlocked:true}},...draft?.extras?.profileDraft&&!profileSkipped&&!projection.review.some((item:{unavailable?:boolean})=>item.unavailable)&&{
          profileDraft:draft.extras.profileDraft,profileRevision:draft.extras.revision,profileBefore:currentProfile?.markdown},...projection};
    }),
      ...recalls.map(r=>({time:Number(r.created),type:'recall',tokens:r.tokens,...(r.toolOnly?{toolOnly:true}:{}),...(r.diagnostics?{diagnostics:r.diagnostics}:{}),reason:last&&last.attempt===r.attempt?last.reason:undefined,injected:w.account?r.injected:JSON.parse(String(r.injected))}))].sort((a,b)=>b.time-a.time);
    const queued=w.account?w.candidatesFor(role,true).length:0;
    const pending=Number(w.pending(role,true)[0]?.total);
    if(part==='organizer')return {...common,items:items.filter(i=>!i.material?.space||i.readable&&!i.hidden&&!i.archived),
      logs,facts,pending,queued,
      ...w.account&&{organizerSpace:spaceId(w,role),...scheduleState()},
      selectable:w.account&&auto&&read?w.candidatesFor(role).map(({id,revision,text})=>({id,revision,preview:Array.from(text).slice(0,100).join('')})):[]};
    return {...library,...indexInfo(allowed),...management(),logs,facts,pending,...w.account&&{
      queued,organizerSpace:spaceId(w,role)}};
  }
  private async savedResult(role:string,job:string,check:()=>string){
    const w=this.writer;
    const receipt=w.db.prepare("SELECT 1 FROM memory_jobs WHERE role_id=? AND id=? AND state='done'").get(role,job);
    if(!receipt)return fail(409,'memory_change_unconfirmed');
    // The write committed. Never send a role snapshot to a stale page.
    try{
      check();
      const view=await w.run(role,job,async ob=>{
        check();
        return this.snapshot(role,ob?this.confirmed(role,await ob.list()):[]);
      });
      check();
      return view;
    }catch{return {job,state:'done'}}
  }
  private pinTask(owner:string,{ref,operation}:z.infer<typeof taskReference>,active:()=>boolean):TaskBinding{
    const {role,expires}=this.session(owner,ref);
    if(!active())return fail(403,'memory_forbidden');
    const w=this.writer;
    const registry=w.db.prepare(w.account?'SELECT space FROM memory_runtime_registry WHERE role_id=?':'SELECT space FROM memory_runtime_registry WHERE role_id=? AND archived=0');
    const selected=resolveBinding(w,role);
    const changing=operation.action==='spaceBind'||operation.action==='spaceSelect';
    const activeSpace=()=>changing?w.db.prepare('SELECT id FROM memory_spaces WHERE active=1').get()?.id:undefined;
    let expectedActive=activeSpace();
    let space=registry.get(role)?.space;
    const message=operation.action==='save'?w.source(role,parse(key,operation.message)):undefined;
    if(operation.action==='save'&&!message)return fail(403,'memory_source_invalid');
    return {
      source:message&&{id:message.id,revision:message.revision},
      current:(identity,reference)=>{
        if(identity!==owner||reference.binding!==ref.binding||reference.channel!==ref.channel||
          !active()||expires<=Date.now()||registry.get(role)?.space!==space||
          !isDeepStrictEqual(resolveBinding(w,role),selected)||activeSpace()!==expectedActive||
          space===undefined&&!w.unregistered(role))return fail(403,'memory_forbidden');
        return role;
      },
      initialized:()=>{space=registry.get(role)?.space;},
      // Only this request can advance its pin, to the exact requested destination.
      transition:op=>{
        if(op.action==='spaceSelect')expectedActive=op.id;
        else selected.target=op.target;
        selected.space=selected.target==='private'?'private:'+role:
          selected.target==='follow'?String(expectedActive):selected.target;
      }
    };
  }
  async handle(owner:string,ref:Ref,request:z.infer<typeof operation>,signal?:AbortSignal,task?:TaskBinding){
    const current=()=>task?task.current(owner,ref):this.current(owner,ref);
    const role=current();
    const w=this.writer;
    if(w.account&&(['pin','anchor','forget','breath','inbox','letters','sendLetter','letterLock','letter','network',
      'edit','reauthorize','backup','archiveRole','run'].includes(request.action)||'legacyRevision' in request))return fail(403,'memory_forbidden');
    if(!w.account&&(request.action==='spaceGraph'||request.action==='spaceQueue'))return fail(403,'memory_forbidden');
    if(w.account&&(request.action==='archive'||request.action==='archiveBatch')&&
      (!w.active(role)||request.space!==spaceId(w,role)||(request.action==='archiveBatch'?
        request.versions?.length!==request.ids.length:!Number.isSafeInteger(request.version))))return fail(409,'memory_stale');
    if(request.action==='settings'&&w.account){
      if('idle' in request.value||'interval' in request.value)return fail(403,'memory_forbidden');
    }
    const op:typeof request=request.action==='settings'&&isDeepStrictEqual(w.permissions(role).value,request.value)
      ?{action:'view'}:request;
    if(!w.account){
      if(op.action==='settings')parse(settings,op.value);
      if(op.action==='rankPreview'){
        parse(weightsSchema,op.weights);
        if(op.threshold!==undefined)return fail(400,'invalid_request');
      }
    }
    const readSignal=cancellableReads.has(op.action)?signal:undefined;
    const retrieval=op.action==='spaceGraph'||op.action==='search'||op.action==='network'||op.action==='breath';
    const check=()=>{
      readSignal?.throwIfAborted();
      current();
      if(retrieval&&!w.permissions(role).value.retrieve)fail(403,'memory_search_disabled');
      return role;
    };
    if(op.action==='checkEvidence'){
      check();
      if(!w.account||!w.active(role))return {valid:false};
      const {read,value}=w.permissions(role);
      if(!read||!value.retrieve)return {valid:false};
      if(op.kind==='phase'){
        const state=w.stages.view(role);
        return {valid:state?.active?.id===op.id||state?.pending?.id===op.id};
      }
      if(op.space!==spaceId(w,role))return {valid:false};
      const pool=materials(w,role,[op.id]),m=pool[0];
      if(!m||m.archived||!m.authorized||m.version!==op.version)return {valid:false};
      if(op.kind==='document')return {valid:m.kind==='document'};
      if(m.kind==='document'||op.stamp!==editStamps(w,role,pool).get(op.id))return {valid:false};
      return {valid:this.modelRows(role,materialRows(pool)).some(r=>r.id===op.id)};
    }
    if(op.action==='stageOriginals'){
      check();
      if(!w.account||!w.active(role))return fail(403,'memory_forbidden');
      return w.stages.originals(role,op.stage);
    }
    if(op.action==='turn'){
      const lookup=w.db.prepare(`SELECT l.injected,l.turn,l.attempt,l.message FROM messages m JOIN memory_recall_logs l
        ON l.role_id=m.role_id AND l.attempt=m.attempt_id AND l.turn=m.turn_id
        WHERE m.role_id=? AND m.id=? AND m.author='char' AND m.source_ordinal IS NULL
        AND m.deleted=0 AND m.replaced_by_attempt IS NULL AND NOT COALESCE(json_extract(m.payload,'$.revoked'),0)`);
      const log=lookup.get(role,op.message);
      if(!log)return {recorded:false,items:[]};
      const unavailable={recorded:true,items:[],reason:'untraceable'};
      if(!w.permissions(role).read)return {...unavailable,reason:'disabled'};
      const refs=this.recallRefs.get(JSON.stringify([role,log.turn,log.attempt]));
      const entries=JSON.parse(String(log.injected));
      const saved=(w.account?accountReferences(entries,spaceId(w,role)):entries) as {id:string;title:string;text:string;material?:Bucket['material']}[];
      // A historical receipt identifies a selection, not today's read permission.
      const wanted=saved.filter(item=>!item.material&&item.text);
      const rows=!w.account&&wanted.length?await w.manager.run(role,randomUUID(),async ob=>{
        if(!w.manager.indexed)return ob.list(check);
        const fresh=(await ob.indexed(check)).rows;
        // Explicit tool reads can include records withheld from automatic
        // surfacing. Only resolve the original IDs on an authorized receipt.
        if(wanted.some(item=>!fresh.some(row=>row.id===item.id)))return ob.reviewSnapshot(check);
        return fresh;
      }):[] as Bucket[];
      check();
      const {read,value}=w.permissions(role),source=w.source(role,String(log.message));
      if(!read||!source||!isDeepStrictEqual(log,lookup.get(role,op.message)))return unavailable;
      const visible=this.modelRows(role,rows.filter(row=>wanted.some(item=>item.id===row.id)&&currentFiles([row])));
      // Logs keep only material identities. Resolve the exact delivered version
      // and passage, never the latest content under an old receipt.
      const ids=saved.flatMap(item=>item.material?[item.material.id]:[]);
      let passages=ids.length&&value.retrieve?materialRows(materials(w,role,ids)):[];
      const trace=w.account&&value.retrieve?this.readTrace(role,String(log.attempt)):undefined;
      if(w.account&&(trace||'automaticRecall' in value&&value.automaticRecall))
        passages=currentMemories(w,role,passages);
      const sources:{origin:string;version:number;extracted?:boolean}[]=[];

      const contributions:TurnTrace['contributions']=[];
      const items=saved.flatMap((item,index)=>{
        const row=item.material?passages.find(r=>r.id===item.id&&isDeepStrictEqual(r.material,item.material)&&!w.filteredDomain(r)):
          visible.find(r=>r.id===item.id&&r.title===item.title&&r.content===item.text);
        if(w.account&&row?.material){
          const {origin,version,extracted}=row.material;
          sources.push({origin,version,...extracted&&{extracted}});
          if(trace)contributions.push(trace.contributions[index]??{});
        }
        return row?[{title:row.title,text:row.content}]:[];
      });
      if(refs?.local?.length)items.push(...inspectLocal(w,role,refs.local));
      if(refs?.history?.length&&value.retrieve&&value.structure!==false){
        const history=rankFacts(w,role,rows,source.text).history;
        for(const {id,digest} of refs.history){
          const row=visible.map(r=>history.get(r.id)).find(r=>r?.id===id&&hash(r.content)===digest);
          if(row)items.push({title:'Previous version',text:row.content});
        }
      }
      if(refs?.dialogue)items.push(...inspectDialogue(w,role,String(log.message),refs.dialogue));
      if(refs?.phase)items.push(...w.stages.inspect(role,String(log.turn),refs.phase));
      const stale=saved.length||refs?.local?.length||refs?.history?.length||refs?.dialogue?.length||refs?.phase;
      // Suppress aggregate counts after an entity becomes inaccessible. Never
      // expose stats for another space or advance a superseded version.
      const complete=trace&&trace.contributions.length===saved.length&&items.length===saved.length;
      return {recorded:true,items,...sources.length&&{sources},...(refs?.diagnostics&&{diagnostics:{...refs.diagnostics}}),
        ...complete&&{diagnostics:trace.diagnostics,contributions},
        ...(!items.length&&{reason:stale?'changed':trace?.reason??refs?.reason??'untraceable'})};
    }
    if(op.action==='save'){
      const source=w.source(role,op.message);
      if(!source||task&&(task.source?.id!==source.id||task.source.revision!==source.revision))
        return fail(403,'memory_source_invalid');
    }
    if((op.action==='spaceQueue'||op.action==='spaceCheck')&&w.account&&this.deviceAllowed&&!this.deviceAllowed(role))
      return fail(403,'memory_forbidden');
    if(op.action==='run'&&(!w.permissions(role).auto||op.selection&&(!w.account||!w.permissions(role).read)))return fail(403,'memory_write_disabled');
    if(op.action==='spaceOptions')return spaceOptions(w,role);
    if(op.action==='spaceClassify'){
      await w.classifySpace(role,op.space,check,signal??new AbortController().signal);
      check();
      if(spaceId(w,role)!==op.space)return fail(409,'memory_stale');
      for(const member of members(w,op.space))this.invalidate(String(member.id),false);
      return this.snapshot(role,[]);
    }
    if(belongsTo(op,panelActions))return this.panel.handle(this,owner,ref,role,op,()=>{
      check();
      if(this.deviceAllowed&&!this.deviceAllowed(role))return fail(403,'memory_forbidden');
    },signal);
    if(belongsTo(op,reviewActions))return reviewTools(this,role,op);
    const empty=w.unregistered(role);
    if(empty){
      // Binding a newly imported profile must not create an OB space on a read.
      check();
      if(op.action==='reauthorize'||'legacyRevision' in op&&op.legacyRevision)return fail(404,'memory_missing');
      if('job' in op||op.action==='stageReview')return fail(409,'memory_job_state');
      if(op.action==='readDocument')return fail(409,'memory_stale');
      if(op.action==='view')return this.snapshot(role,[],op.summary?'summary':op.section,true);
      if(op.action==='search')return {items:[]};
      if(op.action==='inbox')return {letters:[]};
      if(op.action==='letters')return {letters:''};
      if(op.action==='spaceGraph')return {space:spaceId(w,role),nodes:[],edges:[]};
      if(op.action==='network')return {mode:'concept',nodes:[],edges:[],...op.includeItems&&{items:[]}};
      if(op.action==='breath')return {threshold:null,total_candidates:0,passed_count:0,results:[],...op.includeItems&&{items:[]}};
      if(op.action!=='rankPreview'&&op.action!=='indexBatch'&&op.action!=='summarize'){
        w.initialize(role);
        task?.initialized();
      }
    }
    const changeSpace=(change:SpaceChange)=>w.repo.transaction(()=>{
      check();
      applySpace(w,role,change);
      task?.transition(change);
      check();
    });
    if(op.action==='spaceBind'&&op.card){
      changeSpace(op);
      this.invalidate(role);
      check();
      return spaceOptions(w,role);
    }
    if(op.action==='settings'){
      w.prepareWrite();
      w.stages.cancel(role);
      const saved={...op.value};
      if(w.account){
        const previous=w.permissions(role).value;
        if(saved.hybrid===undefined&&previous.hybrid)saved.hybrid=previous.hybrid;
        if(saved.vectorPolicy===undefined&&'vectorPolicy' in previous)saved.vectorPolicy=previous.vectorPolicy;
        for(const key of ['recallRole','writeRole','automaticRecall','organizerAgent'] as const)if(saved[key]===undefined&&key in previous)
          saved[key]=(previous as typeof saved)[key];
      }
      if(sharedSpace(w,role)){
        const prior=JSON.parse(String(w.db.prepare('SELECT value FROM memory_settings WHERE role_id=?').get(role)?.value));
        saved.hybrid=prior.hybrid;
        saved.selectionPreferences=prior.selectionPreferences;
      }
      w.repo.transaction(()=>w.db.prepare('UPDATE memory_settings SET value=? WHERE role_id=?').run(JSON.stringify(saved),role));
      this.invalidate(role,true);
    }
    if(op.action==='summarize')await w.stages.generate(role,true,check,signal);
    if(belongsTo(op,groupActions)||((op.action==='previewHistory'||op.action==='startHistory')&&op.roles)){
      return groupHistory(w,role,op,check,r=>this.deviceAllowed?.(r)??true,signal);
    }
    if(belongsTo(op,rebuildActions)&&op.action!=='undoHistory'){
      const result=await rebuild(w,role,op,check,signal);
      check();
      if(result)return result;
    }
    if(op.action==='stageReview')w.stages.decide(role,op.stage,op.approve);
    const saved=async(job:string)=>{
      const result=await this.savedResult(role,job,check);
      // A manual write can settle after the account closes. Keep its durable
      // receipt, but do not release even the job identifier to a revoked task.
      if(task)check();
      return result;
    };
    let claimed:number|undefined;
    if(op.action==='spaceQueue'){
      if(op.space!==spaceId(w,role))return fail(409,'memory_stale');
      w.queueSelected(role,op.selection);
    }else if(op.action==='spaceCheck'){
      if(!w.account||op.space!==spaceId(w,role))return fail(409,'memory_stale');
      const space=spaceId(w,role);
      const allowed=(member:string)=>{
        check();
        return spaceId(w,role)===space&&(this.deviceAllowed?.(member)??true);
      };
      claimed=await w.checkSpace(role,false,allowed,signal)??0;
      check();
    }else if(op.action==='run'||op.action==='save'){
      const job=w.enqueue(role,op.action==='save'?op.message:undefined);
      if(job&&await w.execute(role,job,false,check,signal)==='renewed')this.forRole(role).invalidate(role);
      if(job&&op.action==='save')return saved(job);
    }
    if(w.account&&'job' in op)w.requireJob(role,op.job);
    if(op.action==='splitFailed')await w.run(role,op.job,async()=>{
      check();
      w.splitFailed(role,op.job);
    });
    if(op.action==='approve'||op.action==='retry'){
      const job=w.db.prepare('SELECT state,mode,created,candidates FROM memory_jobs WHERE role_id=? AND id=?').get(role,op.job);
      if(w.account&&job?.mode==='history'&&op.action==='retry'&&w.db.prepare(`SELECT 1 FROM memory_rebuilds r,json_each(r.plan,'$.steps') s
        WHERE r.role_id=? AND json_extract(r.plan,'$.group') IS NOT NULL AND json_extract(s.value,'$.job')=?`).get(role,op.job))
        return fail(409,'memory_job_state');
      if(!job||w.jobState(job)!==(op.action==='approve'?'review':'failed'))return fail(409,'memory_job_state');
      w.prepareWrite();
      if(op.action==='approve'&&w.account&&job.candidates){
        const extras=JSON.parse(String(job.candidates))?.extras;
        if(extras?.profileDraft){
          const current=spaceProfile(w,role);
          if(op.profileRevision!==extras.revision)return fail(409,'memory_change_unconfirmed');
          if(current.revision!==op.profileRevision||!current.automatic||current.locked)return fail(409,'memory_stale');
        }
      }
      const extraction=job.mode!=='manual'&&job.candidates===null;
      if(await w.execute(role,op.job,op.action==='approve',check,extraction?signal:undefined)==='renewed')this.forRole(role).invalidate(role);
      if(op.action==='retry'&&job.mode==='manual')return saved(op.job);
    }
    if(op.action==='reject')await w.run(role,op.job,async()=>{
      check();
      w.requireJob(role,op.job);
      w.repo.transaction(()=>w.db.prepare("UPDATE memory_jobs SET state='rejected',candidates=CASE WHEN mode='sense' THEN NULL ELSE candidates END WHERE role_id=? AND id=? AND state='review'").run(role,op.job));
    });
    signal?.throwIfAborted();
    check();
    // Read the snapshot under the OB lease, then release it before encoding.
    if(op.action==='spaceGraph'){
      const policy=w.permissions(role);
      if(!policy.read||!policy.value.retrieve||policy.value.structure===false)return fail(403,'memory_search_disabled');
      const rows=this.modelRows(role,materialRows(materials(w,role)));
      const items=new Map(rows.map(r=>[r.material!.id,r]));
      const edges=[...spaceLinks(w,spaceId(w,role)),...externalLinks(w,role,rows)]
        .filter(e=>items.has(e.source)&&items.has(e.target));
      const nodes=[...items].map(([id,r])=>({id,title:r.title,kind:r.material!.origin,version:r.material!.version}));
      return {space:spaceId(w,role),nodes,edges};
    }
    if(op.action==='rankPreview'||op.action==='indexBatch'){
      const library=sharedSpace(w,role);
      const expected=library?{space:library,revision:spacePolicy(w,library).revision}:null;
      if(op.library!==undefined&&!isDeepStrictEqual(op.library,expected))return fail(409,'memory_stale');
      const index=this.forRole(role);
      const revision=this.revision(role);
      const permitted=(batch?:Bucket[])=>{
        signal?.throwIfAborted();
        check();
        if(sharedSpace(w,role)!==library||library&&spacePolicy(w,library).revision!==expected?.revision)
          fail(409,'memory_stale');
        const policy=w.permissions(role);
        if(revision!==this.revision(role)||!policy.read||!policy.value.retrieve)fail(403,'memory_search_disabled');
        if(batch&&(!currentFiles(batch)||this.modelRows(role,batch).length!==batch.length))fail(403,'memory_stale');
      };
      permitted();
      const deadline=AbortSignal.timeout(20000);
      const local=signal?AbortSignal.any([signal,deadline]):deadline;
      if(op.action==='indexBatch'){
        if(!index.encoder)return fail(503,'memory_native_unavailable');
        const rows=empty||w.account?[]:await w.manager.run(role,randomUUID(),async ob=>
          w.manager.indexed?(await ob.indexed(permitted)).rows:ob.list(permitted));
        const pool=this.modelRows(role,[...rows,...materialRows(materials(w,role))]);
        permitted();
        if(op.restart){
          index.invalidate(role);
          if(w.account)w.repo.transaction(()=>w.db.prepare('DELETE FROM memory_vectors WHERE entity IN (SELECT id FROM memory_entities WHERE space=?)')
            .run(spaceId(w,role)));
        }
        try{await index.update(role,pool,local,permitted,64)}
        catch{signal?.throwIfAborted();return fail(503,'memory_native_unavailable')}
        permitted();
        return index.status(role,this.modelRows(role,pool));
      }
      let all:Bucket[]=[];
      const hits=empty||w.account?[]:await w.manager.run(role,randomUUID(),async ob=>{
        if(!w.manager.indexed)return ob.search(op.query,'automatic',permitted,
          w.importApproval(role)?.account,rows=>{all=rows});
        const fresh=await ob.indexed(permitted);
        all=fresh.rows;
        return fresh.index.search(op.query);
      });
      permitted();
      const documents=(w.account||topical(op.query))?materialRows(materials(w,role)):[];
      const requested=w.account||w.permissions(role).value.advancedQueries?privateDocumentRows(op.query,documents):undefined;
      const attachments=requested??documents;
      const facts=w.permissions(role).value.structure!==false&&factQuery(op.query)&&hasFacts(w,role)?rankFacts(w,role,all,op.query):undefined;
      const pool=this.modelRows(role,[...all,...attachments]).filter(r=>!facts?.ambiguous.has(r.id));
      const lexical=this.modelRows(role,[...hits,...(requested??materialMatches(attachments,op.query))]);
      const spaceResult=w.account?await this.spaceResult(role,op.query,permitted,op.weights,op.threshold??spaceThreshold(op.weights),pool,local,requested):undefined;
      const hybrid=!w.account&&op.weights.enabled&&index.encoder&&topical(op.query);
      let unavailable=spaceResult?.unavailable??false,semantic:{id:string;score:number}[]=[];
      if(hybrid&&op.weights.semantic)try{
        const query=await index.query(op.query,local,false,permitted);
        if(query)semantic=await index.search(role,pool,query,local,permitted);
      }catch{unavailable=true}
      permitted();
      const current=this.modelRows(role,pool);
      const allowed=new Map(current.map(r=>[r.id,r]));
      const baseline=lexical.filter(r=>allowed.has(r.id));
      const prior=new Map(baseline.map((r,i)=>[r.id,i+1]));
      const result=spaceResult??this.ranked(role,current,baseline,hybrid&&!unavailable?semantic:undefined,op.query,op.weights,facts);
      const {count,budget}=w.permissions(role).value;
      const context=recallContext(op.query);
      const omitted=new Map<string,'count'|'present'|'budget'|'duplicate'>();
      const candidates=this.candidates(role,this.confirmed(role,result.rows,true),facts,'preview',!!requested?.length);
      new ContextBuilder().addCharacterMemories(context,candidates,budget,count,memoryPromptsV1.recall,omitted);
      const channels:Record<string,number>={lexical:0,semantic:0,tags:0,links:0};
      const ranked=result.diagnostics.map((d,i)=>{
        for(const key of Object.keys(d.parts))channels[key]=(channels[key]??0)+1;
        const row=allowed.get(d.id)!,m=row.material;
        const reason='passed' in d&&!d.passed?'threshold':d.duplicate?'duplicate':omitted.get(d.id)??'selected';
        return {...d,duplicate:reason==='duplicate',title:row.title,selected:reason==='selected',reason,rank:i+1,prior:prior.get(d.id),
          ...(m?.origin==='document'&&{document:{id:m.id,version:m.version,paragraph:m.paragraph}})};
      });
      return {unavailable,index:index.status(role,pool),channels,hits:ranked,...spaceResult&&{debug:spaceResult.debug}};
    }
    let scoredRows:Bucket[]|undefined;
    const response=await w.run(role,randomUUID(),async ob=>{
      check();
      if(belongsTo(op,spaceActions)){
        const rows=ob?await ob.list(check):[];
        check();
        if(op.action==='spacePolicy'&&op.embedding&&op.embedding.provider!==this.cloud?.available(op.embedding.independent,hash(spaceId(w,role)))?.provider)
          return fail(409,'memory_stale');
        if(op.action==='spaceLink'&&op.expected!==undefined&&op.expected!==factStamp(w,role))return fail(409,'memory_stale');
        if(op.action==='spaceLink'&&materials(w,role,[op.source,op.target]).length!==2)return fail(404,'memory_missing');
        if(op.action==='spaceBind'||op.action==='spaceSelect')changeSpace(op);
        else w.repo.transaction(()=>applySpace(w,role,op));
        if(op.action==='spacePolicy'){
          for(const member of members(w,op.space))this.invalidate(String(member.id));
        }else this.invalidate(role);
        return this.snapshot(role,this.confirmed(role,rows));
      }
      if(belongsTo(op,transferActions)||op.action==='undoHistory'||belongsTo(op,factActions)){
        const rows=ob?await ob.list(check):[];
        check();
        if(op.action==='undoHistory')undoRebuild(w,role,op.batch,rows);
        else if(belongsTo(op,factActions))editFacts(w,role,rows,op);
        else{
          const data=transfer(w,role,rows,op);
          if(data)return data;
        }
        this.invalidate(role);
        return this.snapshot(role,this.confirmed(role,rows));
      }
      if(belongsTo(op,catalogActions)&&op.action!=='archiveBatch'){
        const rows=ob?this.confirmed(role,await ob.list(check)):[];
        check();
        const data=applyCatalog(w,role,rows,op,domains,versions=>invalidateReviews(w,role,versions));
        if(op.action==='readDocument')return data;
        this.invalidate(role,!['writeNote','attachDocument','label','lockProfile'].includes(op.action));
        if(w.account&&this.index.encoder&&['writeNote','reviseNote','mergeNotes','undoMerge','attachDocument','replaceDocument','documentAccess'].includes(op.action)){
          const {read,value}=w.permissions(role);
          if(read&&value.retrieve)this.warmVectors(role,this.modelRows(role,[...rows,...materialRows(materials(w,role))]));
        }
        return this.snapshot(role,rows);
      }
      if(op.action==='archiveBatch'){
        const rows=ob?this.confirmed(role,await ob.list(check)):[];
        check();
        const notes=materials(w,role).filter(m=>m.kind!=='document'&&m.authorized&&op.ids.includes(m.id));
        if(w.account){
          const byId=new Map(notes.map(m=>[m.id,m]));
          if(op.space!==spaceId(w,role)||op.versions?.length!==op.ids.length||new Set(op.ids).size!==op.ids.length||
            op.ids.some((id,i)=>byId.get(id)?.version!==op.versions![i]||byId.get(id)?.space!==op.space))
            return fail(409,'memory_stale');
        }
        const native=rows.filter(row=>op.ids.includes(row.id)&&w.clearance(role,row)==='native');
        if(notes.length+native.length!==op.ids.length)return fail(404,'memory_missing');
        this.invalidate(role);
        if(ob)for(const row of native){
          if(row.archived===op.archived)continue;
          check();
          if(op.archived){
            w.repo.transaction(()=>w.surface(role,row,false));
            w.stages.invalidateRecord(role,row.id);
            await ob.archive(row.id);
          }else await ob.restore(row.id);
        }
        const after=ob?this.confirmed(role,await ob.list(check)):[];
        check();
        if(native.some(row=>!after.some(r=>r.id===row.id&&r.archived===op.archived)))return fail(409,'memory_change_unconfirmed');
        w.repo.transaction(()=>{for(const m of notes)if(m.archived!==op.archived)
          saveMaterial(w,role,{...m,archived:op.archived,updated:Date.now(),version:m.version+1})});
        return this.snapshot(role,after);
      }
      if(!ob){
        if(op.action==='archive'){
          const m=materials(w,role,[op.id])[0];
          if(!m?.space||m.kind!=='written'||!m.authorized||'legacyRevision' in op||
            op.space!==m.space||op.version!==m.version)return fail(409,'memory_stale');
          w.repo.transaction(()=>saveMaterial(w,role,{...m,archived:op.value,updated:Date.now(),version:m.version+1}));
          this.invalidate(role);
          return this.snapshot(role,[]);
        }
        if(op.action==='view')return this.snapshot(role,[],op.summary?'summary':op.section,true);
        if(op.action==='search')return {items:this.formatted(role,await this.searchSpace(role,op.query,check))};
        if(['settings','spaceQueue','spaceCheck','approve','reject','retry','splitFailed','stageReview','summarize','startHistory','resumeHistory'].includes(op.action))
          return {...this.snapshot(role,[]),...claimed!==undefined&&{claimed}};
        return fail(409,'memory_legacy_unavailable');
      }
      if(op.action==='backup'||op.action==='archiveRole')await ob.backup();
      if(op.action==='search'){
        let snapshot:Bucket[]|undefined;
        const found=await ob.search(op.query,'owner',check,false,rows=>{snapshot=rows});
        check();
        const meta=catalog(w,role);
        const query=op.query.toLowerCase();
        const labelledIds=new Set<string>();
        for(const [id,{folder,tags}] of meta){
          if([folder,...tags].some(s=>s.toLowerCase().includes(query)))labelledIds.add(id);
        }
        if(labelledIds.size&&!snapshot){
          snapshot=await ob.list(check,true);
          check();
        }
        const matches=labelledIds.size?snapshot!.filter(row=>labelledIds.has(row.id)):[];
        const hits=this.confirmed(role,[...new Map([...found,...matches].map(row=>[row.id,row])).values()]);
        const docs=materialRows(materials(w,role));
        const more=materialMatches(docs,op.query);
        const labelled=tagged(docs,meta).filter(r=>r.tags.some(t=>t.toLowerCase().includes(query)));
        return {items:this.formatted(role,[...new Map([...hits,...more,...labelled].map(row=>[row.id,row])).values()])};
      }
      if(op.action==='network'||op.action==='breath'){
        const rows=this.confirmed(role,await ob.list(check),true,true);
        const ids=rows.map(row=>row.id);
        check();
        const result=op.action==='network'?await this.conceptNetwork(ob,ids):await this.breathScores(ob,ids,op);
        scoredRows=rows;
        return op.includeItems?{...result,items:rows.map(({id,title})=>({id,title}))}:result;
      }
      // Legacy browser requests also act as the human, never as the MCP reader.
      if(op.action==='inbox'||op.action==='letters'){
        const inbox=await native(ob,{action:'letters'},mailbox);
        if(op.action==='inbox')return inbox;
        const query=op.query.trim().toLowerCase();
        const letters=inbox.letters.filter(row=>!row.locked)
          .map(row=>[row.title,row.author,row.date,row.content].filter(Boolean).join('\n'))
          .filter(text=>text.toLowerCase().includes(query)).slice(0,10).join('\n\n');
        return {letters};
      }
      if(op.action==='sendLetter')return native(ob,{...op,action:'letter'},written,true);
      if(op.action==='letterLock'){
        this.invalidate(role);
        const receipt=await native(ob,op,written,true);
        if(receipt.id!==op.id)return fail(409,'memory_change_unconfirmed');
        return receipt;
      }
      if(op.action==='letter')await native(ob,{action:'letter',title:op.title,text:op.text,writer:'',lockType:'none'},written,true);
      let edited:Bucket|undefined;
      if('id' in op||op.action==='edit'){
        const id=op.action==='edit'?op.item.id:op.id;
        const before=await ob.list(check);
        const bucket=before.find(row=>row.id===id);
        if(!bucket||!this.confirmed(role,[bucket]).length)return fail(404,'memory_missing');
        const local=w.clearance(role,bucket)==='local';
        if(op.action==='reauthorize'||'legacyRevision' in op&&op.legacyRevision||
            op.action==='edit'&&local&&w.importApproval(role)?.account)
          return this.changeLegacy(role,ob,before,bucket,op,check);
        if(local&&!w.reviewed(role,id))return fail(403,'memory_local_only');
        check();
        if(op.action==='archive'&&bucket.archived!==op.value||op.action==='forget'&&bucket.hidden!==op.value){
          if(op.value){w.repo.transaction(()=>w.surface(role,bucket,false));w.stages.invalidateRecord(role,id);}
          // Continuations and wake replies may still hold snapshots of the old contents.
          this.invalidate(role);
          if(op.action==='forget')await ob.update(id,{dont_surface:+op.value},check);
          else if(op.value)await ob.archive(id);
          else await ob.restore(id);
        }
        if(op.action==='anchor'&&bucket.pinned&&op.value||op.action==='pin'&&bucket.anchor&&op.value)return fail(409,'memory_flag_conflict');
        if(op.action==='anchor'){
          if(op.value&&!bucket.anchor&&before.filter(row=>!row.archived&&row.anchor).length>=24)
            return fail(409,'memory_anchor_limit');
          check();
          await ob.anchor(id,op.value);
        }
        if(op.action==='pin')await ob.update(id,{pinned:+op.value,importance:op.value?10:6});
        if(op.action==='edit'){
          this.invalidate(role);
          edited=bucket;
          const tags=bucket.tags.filter(tag=>!tag.startsWith('date:'));
          if(op.item.date)tags.push('date:'+op.item.date);
          await ob.update(id,{title:op.item.title,content:op.item.text,domain:domains[op.item.category-1],tags:tags.join(',')});
        }
      }
      if(op.action==='archiveRole'){
        check();
        w.stages.cancel(role);
        w.repo.transaction(()=>w.db.prepare('UPDATE memory_runtime_registry SET archived=1 WHERE role_id=?').run(role));
        for(const [key,s] of this.sessions)if(s.role===role)this.sessions.delete(key);
        return {};
      }
      const rows=await ob.list(op.action==='view'?check:undefined);
      if(op.action==='view'){
        check();
        return this.snapshot(role,this.confirmed(role,rows),op.summary?'summary':op.section,w.account);
      }
      if(op.action==='edit'&&edited){
        const original=edited;
        const updated=rows.find(row=>row.id===original.id);
        const decision=w.clearance(role,original);
        if(!updated||updated.content!==op.item.text.trim()||updated.title!==op.item.title||category(updated.domain[0])!==op.item.category||
           (decision!=='native'&&decision!=='local'))return fail(409,'memory_change_unconfirmed');
        w.repo.transaction(()=>{
          if(decision==='native')saveVersion(w,role,original,updated,'user');
          w.recordDecision(role,updated,decision);
        });
      }
      if('id' in op){
        const row=rows.find(r=>r.id===op.id);
        if(!row||(op.action==='archive'?row.archived:op.action==='pin'?row.pinned:op.action==='forget'?row.hidden:row.anchor)!==op.value)
          return fail(409,'memory_change_unconfirmed');
      }
      return this.snapshot(role,this.confirmed(role,rows));
    });
    if(op.action!=='archiveRole')check();
    // Even without titles, graph labels and scores depend on the original sources.
    if(scoredRows&&this.confirmed(role,scoredRows,true,true).length!==scoredRows.length)return fail(409,'memory_stale');
    return response;
  }
  pageCursor(){
    return Number(this.writer.db.prepare('SELECT coalesce(max(rowid),0) n FROM messages').get()!.n);
  }
  register(app:FastifyInstance,access:LocalAccess,device?:{ready:(req:FastifyRequest)=>boolean;allowed:(role:string)=>boolean;
    live?:(req:FastifyRequest)=>boolean;registerScan?:(scan:()=>Set<string>)=>void;dispatch?:(token:string)=>Set<string>|undefined;organize?:()=>boolean}){
    const scheduler=new MemoryScheduler(this.writer);
    const shutdown=new AbortController();
    const taskFor=(req:FastifyRequest)=>device?(req.raw as TaskRequest)?.[acceptedTask]:undefined;
    const accepted=new WeakMap<FastifyRequest,TaskBinding>();
    // The account gateway waits for a model slot in preHandler. Validate and
    // retain only the original binding before another page can replace it.
    const preValidation=async(req:FastifyRequest)=>{
      const active=taskFor(req);
      if(active)accepted.set(req,this.pinTask(access.authorize(req),parse(taskReference,req.body),active));
    };
    app.addHook('onResponse',async(req,reply)=>{
      if(reply.statusCode<300&&req.method==='PUT'&&['/api/v1/business/page','/api/v1/business/roles'].includes(req.routeOptions.url??'')){
        try{this.writer.initialize()}catch{app.log.warn('Memory initialization deferred')}
      }
    });
    let timer:NodeJS.Timeout|undefined;
    const untilClose=(reply:FastifyReply)=>{
      const stop=new AbortController();
      reply.raw.once('close',()=>stop.abort());
      return stop.signal;
    };
    if(device){
      this.deviceAllowed=role=>!shutdown.signal.aborted&&device.allowed(role);
      const stop=shutdown;
      if(this.writer.account){
        device.registerScan?.(()=>stop.signal.aborted?new Set():this.writer.dueSpaces(device.allowed));
        app.addHook('preClose',async()=>{stop.abort()});
      }
      app.post('/api/v1/b2/account-organize',async(req,reply)=>{
        access.authorize(req);
        const task=taskFor(req);
        const ready=()=>!stop.signal.aborted&&!reply.raw.destroyed&&(!task||task())&&device.ready(req);
        const allowed=(role:string)=>device.allowed(role)&&ready();
        const signal=AbortSignal.any([untilClose(reply),stop.signal]);
        if(this.writer.account&&req.body&&typeof req.body==='object'&&'dispatch' in req.body){
          const {dispatch}=parse(z.strictObject({dispatch:z.uuid()}),req.body);
          const current=()=>ready()&&(device.organize?.()??true)&&this.writer.modelReady('memory-organize');
          const spaces=current()?device.dispatch?.(dispatch):undefined;
          if(spaces)await scheduler.dispatch(spaces,role=>device.allowed(role)&&current(),signal);
        }else{
          const page=this.writer.account||req.body!==undefined?
            parse(z.strictObject({openedAt:z.int().positive(),after:z.int().nonnegative()}),req.body):undefined;
          if(ready())await scheduler.tick(allowed,signal,page);
        }
        return {ok:true};
      });
    }else if(!this.writer.account){
      const tick=()=>{try{scheduler.tick()}catch{app.log.warn('Memory scheduler unavailable')}};
      tick();
      timer=setInterval(tick,15000).unref();
    }
    app.addHook('onClose',async()=>{
      clearInterval(timer);
      for(const entry of this.cloudIndexes.values())entry.index.close();
      this.index.close();
      await this.writer.shutdown();
    });
    const credentialRoute=(role:string,reply:FastifyReply)=>{
      if(!this.writer.account||!this.writer.active(role))return;
      const space=spaceId(this.writer,role),access=this.writer.permissions(role);
      const config=access.read&&access.value.retrieve&&spacePolicy(this.writer,space).embedding;
      reply.header('X-SP-Embedding-Slot',config?config.independent?hash(space):'reuse':'off');
    };
    app.post('/api/v1/business/memory/bind',(req,reply)=>{
      const session=access.authorizedSession(req);
      const input=parse(z.strictObject({role:key,channel:z.uuid(),order:z.int().positive()}),req.body);
      const ref=this.bind(session.id,input.channel,input.role,session.expiresAt,input.order);
      credentialRoute(input.role,reply);
      return ref;
    });
    app.post('/api/v1/business/memory/action',{bodyLimit:128*1024,preValidation},async(req,reply)=>{
      const owner=access.authorize(req);
      const input=parse(z.strictObject({ref:reference,operation}),req.body);
      if(input.operation.action==='view'&&input.operation.summary)reply.header('X-SP-Memory-Sections','1');
      const {action}=input.operation;
      const cancel=cancellableReads.has(action)||['rankPreview','indexBatch','run','spaceCheck','spaceClassify','retry','summarize','startHistory','resumeHistory','continueHistory','toolRun'].includes(action);
      if(cancel&&reply.raw.destroyed)return;
      const queue=this.writer.account&&device&&
        action==='spaceCheck';
      const binding=accepted.get(req);
      if(queue){
        const live=()=>!shutdown.signal.aborted&&!reply.raw.destroyed&&(device.live?.(req)??true)&&
          (device.organize?.()??true);
        const current=binding??this.pinTask(owner,input,live);
        return this.handle(owner,input.ref,input.operation,AbortSignal.any([untilClose(reply),shutdown.signal]),{
          ...current,current:(id,ref)=>{
            if(!live())return fail(403,'memory_forbidden');
            return current.current(id,ref);
          }
        });
      }
      const result=await this.handle(owner,input.ref,input.operation,cancel?untilClose(reply):undefined,binding);
      if(this.writer.account&&['view','spaceBind','spaceSelect','spacePolicy','settings'].includes(action))
        credentialRoute(this.current(owner,input.ref),reply);
      return result;
    });
    app.post('/api/v1/business/memory/transfer',{bodyLimit:4*1024*1024+4096,preValidation},async req=>{
      const owner=access.authorize(req);
      const input=parse(z.strictObject({ref:reference,operation:transferRequest}),req.body);
      return this.handle(owner,input.ref,input.operation,undefined,accepted.get(req));
    });
  }
}

import {folderPath} from './folder-path.ts';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import type {MemoryWriter} from './jobs.ts';
import type {Bucket} from './ob.ts';
import {spaceDefaults} from './space-search.ts';
import {spaceWeightsSchema} from './hybrid.ts';

const scope=z.string().min(1).max(512);
const policySchema=z.strictObject({
  interval:z.int().min(1).max(1440),rules:z.string().max(800),weights:spaceWeightsSchema,
  embedding:z.strictObject({model:z.string().trim().min(1).max(160),dimensions:z.int().min(1).max(4096),provider:scope,independent:z.literal(true).optional()}).nullable().optional()
});
export function spacePolicy(w:MemoryWriter,space:string){
  const row=w.db.prepare('SELECT revision,value FROM memory_space_policy WHERE space=?').get(space);
  const value=policySchema.parse({weights:spaceDefaults,...(row?JSON.parse(String(row.value)):{interval:5,rules:''})});
  return {...value,revision:Number(row?.revision??0)};
}
// Stored weights, including a zero, are authoritative. Only automatic chat
// gets a semantic default. Manual ranking and organizer behavior do not change.
function savedWeights(w:MemoryWriter,space:string){
  return !!w.db.prepare("SELECT 1 FROM memory_space_policy WHERE space=? AND json_type(value,'$.weights')='object'").get(space);
}
export function automaticWeights(w:MemoryWriter,role:string){
  const shared=sharedSpace(w,role);
  const weights=shared&&!savedWeights(w,shared)?undefined:w.permissions(role).value.hybrid;
  return weights??{...spaceDefaults,semantic:10};
}
// Both the role lookup and its inverse use the same effective binding.
// No binding row means the role owns a private space, even before its first write.
const resolvedBindings=`SELECT r.role_id,
  CASE WHEN b.role_id IS NULL THEN 'private:'||r.role_id ELSE s.id END AS space,
  CASE WHEN b.role_id IS NULL THEN 'private' ELSE coalesce(b.fixed,'follow') END AS target
  FROM roles r LEFT JOIN memory_bindings b ON b.role_id=r.role_id
  LEFT JOIN memory_spaces s ON b.role_id IS NOT NULL AND s.role_id IS NULL
    AND (s.id=b.fixed OR (b.fixed IS NULL AND s.active=1))`;
export function members(w:MemoryWriter,space:string){
  return w.db.prepare(`WITH roles AS (SELECT role_id FROM memory_runtime_registry),
    resolved AS (${resolvedBindings})
    SELECT r.role_id AS id,json_extract(p.payload,'$.name') AS name FROM resolved r
    JOIN profiles p ON p.id=r.role_id AND p.kind='char' WHERE r.space=? ORDER BY r.role_id`).all(space);
}
const management={id:z.uuid(),revision:z.int().nonnegative()};
export const spaceActions=[
  z.strictObject({action:z.literal('spaceRename'),...management,name:z.string().trim().min(1).max(80)}),
  z.strictObject({action:z.literal('spaceRetire'),...management,confirm:z.literal(true)}),
  z.strictObject({action:z.literal('spaceRestore'),...management,confirm:z.literal(true)}),
  z.strictObject({action:z.literal('spaceFolder'),space:scope,path:z.string().max(256),
    destination:z.string().max(256).optional(),remove:z.boolean().optional()}),
  z.strictObject({action:z.literal('privateInterval'),space:scope,revision:z.int().nonnegative(),interval:z.int().min(1).max(1440)}),
  policySchema.partial().extend({action:z.literal('spacePolicy'),space:scope,revision:z.int().nonnegative()}),
  z.strictObject({action:z.literal('spaceCreate'),name:z.string().trim().min(1).max(80)}),
  z.strictObject({action:z.literal('spaceSelect'),id:z.uuid(),expectedActive:z.uuid().optional()}),
  z.strictObject({action:z.literal('spaceBind'),expected:scope.optional(),expectedActive:z.uuid().optional(),card:z.literal(true).optional(),target:z.union([z.literal('private'),z.literal('follow'),z.uuid()])}),
  z.strictObject({action:z.literal('spaceProfile'),space:scope,revision:z.int().nonnegative(),
    markdown:z.string().max(12000),automatic:z.boolean(),locked:z.boolean()}),
  z.strictObject({action:z.literal('spaceLink'),expected:z.string().length(64).optional(),space:scope,source:scope,target:scope,remove:z.boolean(),reverse:z.boolean().optional(),type:z.string().trim().min(1).max(60).optional(),
    weight:z.number().min(0).max(1).optional(),description:z.string().max(500).optional()})
] as const;

// Resolve on the server, including on every read after an async operation.
// A private namespace cannot be selected through the public binding API.
export function resolveBinding(w:MemoryWriter,role:string){
  const row=w.db.prepare(`WITH roles(role_id) AS (VALUES (?)) ${resolvedBindings}`).get(role);
  if(!row?.space)return fail(409,'memory_stale');
  return {space:String(row.space),target:String(row.target)};
}
export function spaceId(w:MemoryWriter,role:string){return resolveBinding(w,role).space}
export function spaceOwner(id:string,role:string){return id.startsWith('private:')?role:null}
export function spaceProfile(w:MemoryWriter,role:string){
  return readProfile(w,spaceId(w,role));
}
function readProfile(w:MemoryWriter,space:string){
  const row=w.db.prepare('SELECT * FROM memory_spaces WHERE id=?').get(space);
  return {space,revision:Number(row?.revision??0),markdown:String(row?.markdown??''),
    automatic:!!row?.automatic,locked:!!row?.locked};
}
export function spaceOptions(w:MemoryWriter,role:string){
  if(!w.account)return fail(403,'memory_forbidden');
  const {space,target}=resolveBinding(w,role);
  const all=w.db.prepare(`SELECT s.id,s.name,s.active,a.revision,a.retired FROM memory_spaces s
    LEFT JOIN memory_space_admin a ON a.space=s.id WHERE s.role_id IS NULL ORDER BY s.rowid`).all();
  const retired=all.filter(c=>c.retired).map(c=>({id:String(c.id),name:String(c.name),revision:Number(c.revision)}));
  const shared=all.filter(c=>!c.retired).map((c,i)=>({id:String(c.id),name:String(c.name),active:!!c.active,
    target:String(c.id),revision:Number(c.revision??0),isDefault:i===0}));
  const own={id:'private:'+role,name:'',active:false,target:'private'};
  const active=shared.find(c=>c.active);
  const bindings=[own,...(active?[{...active,target:'follow'}]:[]),...shared];
  return {space,target,choices:[...shared,own],bindings,retired};
}
export function sharedSpace(w:MemoryWriter,role:string){
  if(!w.account)return;
  const space=spaceId(w,role);
  return space.startsWith('private:')?undefined:space;
}
export function spaceLinks(w:MemoryWriter,space:string){
  return w.db.prepare(`SELECT r.source,r.target,coalesce(e.type,'related') AS type,
    coalesce(e.weight,1) AS weight,coalesce(e.description,'') AS description FROM memory_relations r
    JOIN memory_entities a ON a.id=r.source JOIN memory_entities b ON b.id=r.target AND b.space=a.space
    LEFT JOIN memory_space_edges e USING(source,target) WHERE a.space=?`).all(space) as
    {source:string;target:string;type:string;weight:number;description:string}[];
}
// One clock per effective space.
export function spaceClock(w:MemoryWriter,space:string){
  const owner=space.startsWith('private:')?space.slice(8):'';
  const row=w.db.prepare('SELECT due FROM memory_space_clock WHERE space=? AND role_id=?').get(space,owner);
  const due=row?.due;
  return {due:due==null?undefined:Number(due),advance:(now:number)=>{
    w.db.prepare('INSERT OR REPLACE INTO memory_space_clock VALUES(?,?,?)')
      .run(space,owner,now+spacePolicy(w,space).interval*60000);
  }};
}
export function spaceView(w:MemoryWriter,role:string,visible?:{id:string;authorized:boolean;hidden?:boolean;archived:boolean}[]){
  const ids=new Set(visible?.filter(m=>m.authorized&&!m.hidden&&!m.archived).map(m=>m.id));
  const options=spaceOptions(w,role);
  const {space,target}=options;
  const schedule=spacePolicy(w,space);
  const {due}=spaceClock(w,space);
  const folders=w.db.prepare("SELECT path FROM memory_folders WHERE space=? UNION SELECT folder FROM memory_entities WHERE space=? AND (role_id IS NULL OR role_id=?) AND folder<>'' ORDER BY 1")
    .all(space,space,role).map(r=>String(r.path));
  return {...options,folders,...readProfile(w,space),links:spaceLinks(w,space).filter(e=>ids.has(e.source)&&ids.has(e.target)),members:members(w,space),due,
    schedule:{interval:schedule.interval,revision:schedule.revision,embedding:schedule.embedding},...target!=='private'&&{policy:schedule}};
}
export function applySpace(w:MemoryWriter,role:string,op:z.infer<typeof spaceActions[number]>){
  if(!w.account)return fail(403,'memory_forbidden');
  const db=w.db;
  if(op.action==='spaceRename'||op.action==='spaceRetire'||op.action==='spaceRestore'){
    const {choices,retired}=spaceOptions(w,role);
    const item=op.action==='spaceRestore'?retired.find(c=>c.id===op.id):choices.find(c=>c.id===op.id);
    if(!item||!('revision' in item)||item.revision!==op.revision)return fail(409,'memory_stale');
    if(op.action==='spaceRetire'){
      if(!('isDefault' in item)||item.isDefault||!('active' in item)||item.active||choices.length<=2||
        db.prepare('SELECT 1 FROM memory_bindings WHERE fixed=?').get(op.id)||w.hasQueuedSpace(op.id)||
        db.prepare(`SELECT 1 FROM memory_source_map m JOIN memory_current_jobs j ON j.role_id=m.role_id AND j.id=m.job
          JOIN memory_space_sources s ON s.role_id=m.role_id AND s.message=m.message
          JOIN messages t ON t.role_id=m.role_id AND t.id=m.message AND t.revision=m.revision
          WHERE s.space=? AND j.mode IN ('auto','selected') AND j.state IN ('pending','failed') AND j.candidates IS NULL
          AND t.deleted=0 AND t.replaced_by_attempt IS NULL AND NOT coalesce(json_extract(t.payload,'$.revoked'),0)
          AND (j.state='pending' OR (j.attempts<3 AND j.created>=?))`).get(op.id,Date.now()-86400000)||
        db.prepare(`SELECT 1 FROM memory_rebuilds r,json_each(r.plan,'$.steps') s
          JOIN memory_current_jobs j ON j.role_id=r.role_id AND j.id=json_extract(s.value,'$.job')
          WHERE json_extract(r.plan,'$.space')=? AND j.state IN ('ready','pending','failed','review')`).get(op.id)||
        db.prepare(`SELECT 1 FROM memory_space_jobs b JOIN memory_current_jobs j ON b.job=j.id AND b.role_id=j.role_id
          WHERE b.space=? AND j.state IN ('ready','running','pending','failed','review','processing')`).get(op.id)||
        db.prepare("SELECT 1 FROM memory_space_transfers WHERE space=? AND json_extract(manifest,'$.state')='review'").get(op.id)||
        db.prepare('SELECT 1 FROM memory_tool_reviews WHERE space=?').get(op.id))return fail(409,'memory_stale');
    }
    if(op.action==='spaceRename')db.prepare('UPDATE memory_spaces SET name=? WHERE id=?').run(op.name,op.id);
    db.prepare('INSERT OR REPLACE INTO memory_space_admin(space,revision,retired) VALUES(?,?,?)')
      .run(op.id,op.revision+1,Number(op.action==='spaceRetire'));
    return;
  }
  if(op.action==='spaceCreate'){
    db.prepare(`INSERT INTO memory_spaces(id,name,active) SELECT ?,?,NOT EXISTS(SELECT 1 FROM memory_spaces WHERE active=1)`)
      .run(randomUUID(),op.name);
    return;
  }
  if(op.action==='spaceBind'||op.action==='spaceSelect'){
    const options=spaceOptions(w,role);
    const active=options.choices.find(c=>c.active);
    if(op.expectedActive!==undefined&&active?.id!==op.expectedActive)return fail(409,'memory_stale');
    if(op.action==='spaceBind'){
      if(op.expected!==undefined&&options.target!==op.expected)return fail(409,'memory_stale');
      const binding=options.bindings.find(c=>c.target===op.target);
      if(!binding&&options.retired.some(c=>c.id===op.target))return fail(409,'memory_stale');
      if(!binding)return fail(404,'memory_missing');
      if(binding.target==='private')db.prepare('DELETE FROM memory_bindings WHERE role_id=?').run(role);
      else db.prepare('INSERT OR REPLACE INTO memory_bindings VALUES(?,?)').run(role,binding.target==='follow'?null:binding.id);
    }else{
      const target=op.id;
      if(!options.choices.some(c=>c.id===target&&c.target!=='private'))return fail(404,'memory_missing');
      db.prepare('UPDATE memory_spaces SET active=0 WHERE active=1').run();
      db.prepare('UPDATE memory_spaces SET active=1 WHERE id=?').run(target);
    }
    return;
  }
  const current=spaceProfile(w,role);
  if(op.space!==current.space)return fail(409,'memory_stale');
  const owner=spaceOwner(op.space,role);
  if(op.action==='spaceFolder'){
    const path=folderPath(op.path);
    const insert=db.prepare('INSERT OR IGNORE INTO memory_folders VALUES(?,?,?)');
    if(!op.remove&&op.destination===undefined){
      insert.run(op.space,path,owner);
      return;
    }
    const next=op.remove?'':folderPath(op.destination??'');
    if(next===path||next.startsWith(path+'/'))return fail(409,'memory_stale');
    const inside=(p:string)=>p===path||p.startsWith(path+'/');
    const replacement=(p:string)=>{
      const moved=next?next+p.slice(path.length):p.slice(path.length+1);
      if(moved.length>256)return fail(409,'memory_stale');
      return moved?folderPath(moved):'';
    };
    const folders=spaceView(w,role).folders;
    if(!folders.some(inside)||next&&folders.some(p=>p===next||p.startsWith(next+'/')))return fail(409,'memory_stale');
    for(const old of folders.filter(inside)){
      const moved=replacement(old);
      db.prepare('DELETE FROM memory_folders WHERE space=? AND path=?').run(op.space,old);
      if(moved)insert.run(op.space,moved,owner);
      db.prepare('UPDATE memory_entities SET folder=? WHERE space=? AND folder=? AND (role_id IS NULL OR role_id=?)').run(moved,op.space,old,role);
    }
    return;
  }
  if(op.action==='privateInterval'){
    if(!owner)return fail(409,'memory_stale');
    const {revision,...prior}=spacePolicy(w,op.space);
    if(op.revision!==revision)return fail(409,'memory_stale');
    db.prepare('INSERT OR REPLACE INTO memory_space_policy VALUES(?,?,?,?)')
      .run(op.space,owner,revision+1,JSON.stringify({...prior,interval:op.interval}));
    spaceClock(w,op.space).advance(Date.now());
    return;
  }
  if(op.action==='spacePolicy'){
    const {revision,...prior}=spacePolicy(w,op.space);
    if(op.revision!==revision)return fail(409,'memory_stale');
    const {action,space,revision:expected,...changes}=op;
    const next=policySchema.parse({...prior,...changes});
    // Saving a schedule or an embedding endpoint does not express a ranking choice.
    const stored=changes.weights||savedWeights(w,space)?next:{...next,weights:undefined};
    db.prepare('INSERT OR REPLACE INTO memory_space_policy VALUES(?,?,?,?)')
      .run(space,owner,expected+1,JSON.stringify(stored));
    if(next.interval!==prior.interval)spaceClock(w,space).advance(Date.now());
    return;
  }
  if(op.action==='spaceLink'){
    if(db.prepare('SELECT id FROM memory_entities WHERE space=? AND id IN (?,?)').all(op.space,op.source,op.target).length!==2)
      return fail(404,'memory_missing');
    if(op.reverse){
      if(!op.expected||op.remove||!op.type||op.weight===undefined||op.description===undefined)
        return fail(400,'invalid_request');
      if(db.prepare('SELECT 1 FROM memory_relations WHERE source=? AND target=?').get(op.target,op.source)||
        !db.prepare('DELETE FROM memory_relations WHERE source=? AND target=?').run(op.source,op.target).changes)
        return fail(409,'memory_stale');
    }
    const [from,to]=op.reverse?[op.target,op.source]:[op.source,op.target];
    if(op.remove)db.prepare('DELETE FROM memory_relations WHERE source=? AND target=?').run(op.source,op.target);
    else{
      if(db.prepare(`SELECT id FROM memory_entities WHERE space=? AND id IN (?,?) AND json_extract(value,'$.authorized')=1
        AND NOT json_extract(value,'$.archived') AND NOT coalesce(json_extract(value,'$.hidden'),0)
        AND NOT coalesce(json_extract(value,'$.quote'),0)`).all(op.space,op.source,op.target).length!==2)
        return fail(403,'memory_forbidden');
      db.prepare('INSERT OR IGNORE INTO memory_relations VALUES(?,?,?)').run(from,to,owner);
      if(op.type||op.weight!==undefined||op.description!==undefined)
        db.prepare('INSERT OR REPLACE INTO memory_space_edges VALUES(?,?,?,?,?,?)')
          .run(from,to,owner,op.type??'related',op.weight??1,op.description??'');
    }
    return;
  }
  if(op.revision!==current.revision)return fail(409,'memory_stale');
  db.prepare("INSERT OR IGNORE INTO memory_spaces(id,role_id,name) VALUES(?,?,'')").run(op.space,owner);
  db.prepare('UPDATE memory_spaces SET markdown=?,automatic=?,locked=?,revision=revision+1 WHERE id=?')
    .run(op.markdown,+op.automatic,+op.locked,op.space);
}

export function appendProfile(w:MemoryWriter,role:string,prior:ReturnType<typeof spaceProfile>,facts:string[]){
  if(!prior.automatic||prior.locked||spaceId(w,role)!==prior.space)return 'stale' as const;
  let text=prior.markdown;
  let full=false;
  for(const fact of new Set(facts)){
    const line='- '+fact.trim().replace(/[\r\n]+/g,' ');
    if(!fact.trim()||text.split('\n').includes(line))continue;
    const next=text?text+'\n'+line:line;
    if(next.length<=12000)text=next;
    else full=true;
  }
  if(text===prior.markdown)return full?'full' as const:'unchanged' as const;
  return w.db.prepare('UPDATE memory_spaces SET markdown=?,revision=revision+1 WHERE id=? AND revision=? AND automatic=1 AND locked=0')
    .run(text,prior.space,prior.revision).changes?'appended' as const:'stale' as const;
}

export function vectorStore(w:MemoryWriter){
  const allowed=(role:string,row:Bucket)=>{
    const m=row.material;
    if(!m?.space||m.space!==spaceId(w,role))return;
    if(!w.db.prepare(`SELECT 1 FROM memory_entities WHERE id=? AND space=? AND json_extract(value,'$.version')=?
      AND NOT coalesce(json_extract(value,'$.hidden'),0)
      AND json_extract(value,'$.authorized') AND NOT json_extract(value,'$.archived')`).get(m.id,m.space,m.version))return;
    return m;
  };
  function stored(role:string,row:Bucket):{vector:Float32Array;key:string}|undefined{
    const m=allowed(role,row);
    if(!m)return;
    const record=w.db.prepare('SELECT vector,fingerprint FROM memory_vectors WHERE entity=? AND ordinal=? AND role_id IS ?')
      .get(m.id,m.chunkIndex??-1,spaceOwner(m.space!,role));
    return decode(record as {vector:unknown;fingerprint:unknown}|undefined);
  }
  const encoded=new WeakMap<Float32Array,string>();
  function decode(record:{vector:unknown;fingerprint:unknown}|undefined,prior?:Float32Array){
    if(!record||typeof record.vector!=='string'||record.vector.length>21848)return;
    if(prior&&encoded.get(prior)===record.vector)return {vector:prior,key:String(record.fingerprint)};
    const bytes=Buffer.from(record.vector,'base64');
    if(!bytes.length||bytes.length%4||bytes.length>16384||bytes.toString('base64')!==record.vector)return;
    const vector=new Float32Array(Uint8Array.from(bytes).buffer);
    if(!vector.every(Number.isFinite)||Math.abs(Math.hypot(...vector)-1)>0.001)return;
    encoded.set(vector,record.vector);
    return {vector,key:String(record.fingerprint)};
  }
  return {
    stored,
    // Keep the authorization join and vector read in the same SQLite snapshot.
    // This path never populates missing vectors or submits a passage.
    batch(role:string,rows:Bucket[],index?:Map<string,Float32Array>){
      const space=spaceId(w,role);
      const refs=rows.flatMap((row,i)=>{
        const m=row.material;
        return m?.space===space?[[i,m.id,m.chunkIndex??-1,m.version]]:[];
      });
      const records=new Map<number,NonNullable<ReturnType<typeof decode>>>();
      const query=w.db.prepare(`SELECT j.value ->> 0 AS pos,v.vector,v.fingerprint FROM json_each(?) j
        CROSS JOIN memory_vectors v ON v.entity=(j.value ->> 1) AND v.ordinal=(j.value ->> 2)
        CROSS JOIN memory_entities e ON e.id=v.entity AND e.space=? AND (e.role_id IS NULL OR e.role_id=?)
        WHERE v.role_id IS ? AND json_extract(e.value,'$.version')=(j.value ->> 3)
          AND NOT coalesce(json_extract(e.value,'$.hidden'),0)
          AND json_extract(e.value,'$.authorized') AND NOT json_extract(e.value,'$.archived')`);
      for(const row of query.iterate(JSON.stringify(refs),space,role,spaceOwner(space,role))){
        const record=decode({vector:row.vector,fingerprint:row.fingerprint},index?.get(String(row.fingerprint)));
        if(record)records.set(Number(row.pos),record);
      }
      return records;
    },
    load(role:string,row:Bucket,key:string){
      const record=stored(role,row);
      return record?.key===key?record.vector:undefined;
    },
    save(role:string,row:Bucket,key:string,vector:Float32Array){
      const m=allowed(role,row);
      if(m)w.repo.transaction(()=>w.db.prepare('INSERT OR REPLACE INTO memory_vectors VALUES(?,?,?,?,?)')
        .run(m.id,m.chunkIndex??-1,spaceOwner(m.space!,role),key,Buffer.from(vector.buffer,vector.byteOffset,vector.byteLength).toString('base64')));
    }
  };
}

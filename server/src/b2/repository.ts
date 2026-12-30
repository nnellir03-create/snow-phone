import {DeviceKeys} from '../core/device-keys.ts';
import {VoiceRepository} from '../core/voice-repository.ts';
import {ImageRepository} from '../core/image-repository.ts';
import {LocationService} from '../core/location.ts';
import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {openDatabase} from '../timed-sqlite.ts';
import {z} from 'zod';
import {fail} from '../contracts.ts';

import {protocols} from '../b1/native.ts';
import type {Protocol} from '../b1/native.ts';

export const protocolSchema=z.enum(protocols);
export const parametersSchema=z.strictObject({
  temperature:z.number().min(0).max(2).optional(),topP:z.number().min(0).max(1).optional(),
  frequency:z.number().min(-2).max(2).optional(),presence:z.number().min(-2).max(2).optional(),
  topK:z.number().int().min(1).max(1024).optional(),stop:z.array(z.string().min(1).max(200)).max(4).optional(),
  tokens:z.number().int().min(1).max(128000).optional(),
  contextWindow:z.int().min(1024).max(100000000).nullable().optional()
});
type ConfigInput={label:string;base:string;key?:string;protocol:Protocol;model:string;parameters:z.infer<typeof parametersSchema>};
type ConfigRow={id:string;label:string;base_url:string;api_key:string;protocol:Protocol;model_id:string;
  parameters_json:string;created_at:string;updated_at:string;key_updated_at:string};
type State={active_config_id:string|null;revision:number};
const v1=`
CREATE TABLE approved_llm_upstreams (
  canonical_base_url TEXT PRIMARY KEY, approved_at TEXT NOT NULL, revoked_at TEXT
) STRICT;
CREATE TABLE language_model_configs (
  id TEXT PRIMARY KEY, label TEXT NOT NULL CHECK(length(label)>0),
  base_url TEXT NOT NULL REFERENCES approved_llm_upstreams(canonical_base_url),
  api_key TEXT NOT NULL CHECK(length(api_key)>0),
  protocol TEXT NOT NULL CHECK(protocol='openai-compatible'), model_id TEXT NOT NULL CHECK(length(model_id)>0),
  parameters_json TEXT NOT NULL CHECK(json_valid(parameters_json)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, key_updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE language_model_state (
  id INTEGER PRIMARY KEY CHECK(id=1), active_config_id TEXT REFERENCES language_model_configs(id),
  revision INTEGER NOT NULL CHECK(revision>=0)
) STRICT;
CREATE TRIGGER active_requires_approval BEFORE UPDATE OF active_config_id ON language_model_state
WHEN NEW.active_config_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM language_model_configs c JOIN approved_llm_upstreams a ON a.canonical_base_url=c.base_url
  WHERE c.id=NEW.active_config_id AND a.revoked_at IS NULL
)
BEGIN
  SELECT RAISE(ABORT,'upstream_approval_required');
END;
INSERT INTO language_model_state VALUES(1,NULL,0);
PRAGMA user_version=1;
`;
const v2=v1.slice(v1.indexOf('CREATE TABLE language_model_configs'),v1.indexOf('INSERT INTO language_model_state'))
  .replace("protocol='openai-compatible'","protocol IN ('openai-compatible','gemini-native','anthropic-native')");
const migrateV2=[
  'DROP TRIGGER active_requires_approval;',
  'ALTER TABLE language_model_state RENAME TO old_language_model_state;',
  'ALTER TABLE language_model_configs RENAME TO old_language_model_configs;',v2,
  'INSERT INTO language_model_configs SELECT * FROM old_language_model_configs;',
  'INSERT INTO language_model_state SELECT * FROM old_language_model_state;',
  'DROP TABLE old_language_model_state;',
  'DROP TABLE old_language_model_configs;',
  'PRAGMA user_version=2;'
].join('\n');
const shape=(row:ConfigRow)=>({id:row.id,label:row.label,base:row.base_url,protocol:row.protocol,model:row.model_id,
  parameters:parametersSchema.parse(JSON.parse(row.parameters_json)),createdAt:row.created_at,updatedAt:row.updated_at,hasKey:true});

import {TokenBill} from '../core/token-bill.ts';
export const memoryRoutes=z.strictObject({organize:z.uuid().nullable(),summary:z.uuid().nullable()});
export type MemoryScene='memory-organize'|'memory-summary';

export class ConfigRepository {
  private accountBill?:TokenBill;
  get bill(){return this.accountBill;}
  enableBill(name:(id:string)=>string|undefined){
    return this.accountBill??=new TokenBill(this.db,name);
  }
  private readonly db:DatabaseSync;
  readonly voice:VoiceRepository;
  readonly image:ImageRepository;
  readonly location:LocationService;
  readonly device?:DeviceKeys;
  constructor(filename:string,deviceOnly=false){
    if(deviceOnly)this.device=new DeviceKeys();
    this.db=openDatabase('models',filename);
    try {
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;');
      this.transaction(()=>{
        const {user_version}=this.db.prepare('PRAGMA user_version').get() as {user_version:number};
        if(user_version===0)this.db.exec(v1);
        if(user_version<=1)this.db.exec(migrateV2);
        else if(user_version!==2)throw Error('Unsupported B2 config schema');
        this.db.exec(`CREATE TABLE IF NOT EXISTS memory_model_routes (
          scene TEXT PRIMARY KEY CHECK(scene IN ('organize','summary')),
          config_id TEXT REFERENCES language_model_configs(id) ON DELETE SET NULL
        ) STRICT`);
      });
      this.db.exec('PRAGMA journal_mode=WAL;');
      this.voice=this.transaction(()=>new VoiceRepository(this.db,this.device));
      this.image=this.transaction(()=>new ImageRepository(this.db,this.device));
      this.location=this.transaction(()=>new LocationService(this.db));
    }catch(error){this.db.close();throw error;}
  }
  close(){this.db.close();}
  private transaction<T>(action:()=>T){
    this.db.exec('BEGIN IMMEDIATE');
    try{const result=action();this.db.exec('COMMIT');return result;}
    catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  private state(){
    return this.db.prepare('SELECT active_config_id,revision FROM language_model_state WHERE id=1').get() as State;
  }
  private row(id:string){
    const row=this.db.prepare('SELECT * FROM language_model_configs WHERE id=?').get(id) as ConfigRow|undefined;
    if(!row)return fail(404,'config_not_found');
    return row;
  }
  private change<T>(revision:number,action:()=>T){
    return this.transaction(()=>{
      if(this.state().revision!==revision)return fail(409,'config_changed');
      const result=action();
      this.db.exec('UPDATE language_model_state SET revision=revision+1 WHERE id=1');
      return result;
    });
  }
  read(){
    const state=this.state();
    const rows=this.db.prepare('SELECT * FROM language_model_configs ORDER BY created_at,id').all() as ConfigRow[];
    const routes=this.db.prepare('SELECT scene,config_id FROM memory_model_routes').all();
    return {activeId:state.active_config_id,revision:state.revision,configs:rows.map(shape),
      ...(routes.length?{memoryModels:Object.fromEntries(routes.map(r=>[String(r.scene),r.config_id as string|null]))}:{}),
      approved:this.db.prepare('SELECT canonical_base_url AS base FROM approved_llm_upstreams WHERE revoked_at IS NULL ORDER BY canonical_base_url').all().map(row=>row.base)};
  }
  embeddingProfile(slot:string){
    if(!this.device||!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='embedding_connection'").get())return;
    const row=this.db.prepare('SELECT id,base FROM embedding_connection WHERE slot=?').get(slot);
    if(row)return {id:String(row.id),base:String(row.base),protocol:'openai-compatible' as const};
  }
  embeddingKey(slot:string,base:string,id?:string){
    const row=this.embeddingProfile(slot);
    if(!row||row.id!==id||row.base!==base||!this.isApproved(base))return fail(422,'new_key_required');
    return this.device!.key(row.id,base,row.protocol);
  }
  saveEmbedding(base:string,key:string|undefined,revision:number,validated:boolean,slot:string){
    if(!this.device)return fail(403,'device_required');
    return this.change(revision,()=>{
      if(!validated&&!this.isApproved(base))return fail(422,'upstream_approval_required');
      const old=this.embeddingProfile(slot);
      if(!key)this.embeddingKey(slot,base,old?.id);
      if(key&&base.includes(key))return fail(422,'credential_in_metadata');
      if(validated)this.db.prepare(`INSERT INTO approved_llm_upstreams VALUES(?,?,NULL)
        ON CONFLICT(canonical_base_url) DO UPDATE SET approved_at=excluded.approved_at,revoked_at=NULL`).run(base,new Date().toISOString());
      const id=old?.base===base?old.id:randomUUID();
      this.db.exec('CREATE TABLE IF NOT EXISTS embedding_connection(slot TEXT PRIMARY KEY,id TEXT NOT NULL,base TEXT NOT NULL) STRICT');
      this.db.prepare('INSERT OR REPLACE INTO embedding_connection VALUES(?,?,?)').run(slot,id,base);
      return id;
    });
  }
  hasMemoryRoutes(){return !!this.db.prepare('SELECT 1 FROM memory_model_routes LIMIT 1').get()}
  selectMemoryModels(revision:number,choices:z.infer<typeof memoryRoutes>){
    this.change(revision,()=>{
      for(const scene of ['organize','summary'] as const){
        const id=choices[scene];
        if(!id){
          this.db.prepare('DELETE FROM memory_model_routes WHERE scene=?').run(scene);
          continue;
        }
        if(!this.isApproved(this.row(id).base_url))return fail(422,'upstream_approval_required');
        this.db.prepare('INSERT INTO memory_model_routes VALUES(?,?) ON CONFLICT(scene) DO UPDATE SET config_id=excluded.config_id')
          .run(scene,id);
      }
    });
  }
  snapshot(revision?:number,task?:MemoryScene){
    // Missing route follows the active model. A deleted explicit choice leaves
    // a null target and cannot silently redirect private data to another model.
    const scene=task==='memory-summary'?'summary':task==='memory-organize'?'organize':'';
    const linked=this.db.prepare(`SELECT s.revision, c.* FROM language_model_state s
      LEFT JOIN memory_model_routes r ON r.scene=?
      LEFT JOIN language_model_configs c ON c.id=CASE WHEN r.scene IS NULL THEN s.active_config_id ELSE r.config_id END
      WHERE s.id=1`).get(scene) as ConfigRow&{revision:number};
    if(revision!==undefined&&linked.revision!==revision)return fail(409,'config_changed');
    if(!linked.id)return fail(422,'llm_not_configured');
    if(scene&&!this.isApproved(linked.base_url))return fail(422,'upstream_approval_required');
    return {...shape(linked),revision:linked.revision,key:this.device?.key(linked.id,linked.base_url,linked.protocol)??linked.api_key};
  }
  isApproved(base:string){
    return Boolean(this.db.prepare('SELECT 1 FROM approved_llm_upstreams WHERE canonical_base_url=? AND revoked_at IS NULL').get(base));
  }
  approve(base:string,revision:number){
    this.change(revision,()=>this.db.prepare(`INSERT INTO approved_llm_upstreams VALUES(?,?,NULL)
      ON CONFLICT(canonical_base_url) DO UPDATE SET approved_at=excluded.approved_at,revoked_at=NULL`).run(base,new Date().toISOString()));
  }
  modelListKey(base:string,key:string|undefined,id:string|undefined,revision:number,protocol:Protocol='openai-compatible',validated=false){
    if(this.state().revision!==revision)return fail(409,'config_changed');
    if(!validated&&!this.isApproved(base)){
      return fail(422,'upstream_approval_required');
    }
    if(key)return key;
    const old=id?this.row(id):undefined;
    if(!old||old.base_url!==base||old.protocol!==protocol)return fail(422,'new_key_required');
    return this.device?.key(old.id,old.base_url,old.protocol)??old.api_key;
  }
  updateActiveParameters(revision:number,parameters:z.infer<typeof parametersSchema>){
    this.change(revision,()=>{
      const active=this.snapshot(revision);
      this.db.prepare('UPDATE language_model_configs SET parameters_json=?,updated_at=? WHERE id=?')
        .run(JSON.stringify({...active.parameters,...parameters}),new Date().toISOString(),active.id);
    });
  }
  revoke(base:string,revision:number){
    this.change(revision,()=>{
      this.db.prepare(`UPDATE language_model_state SET active_config_id=NULL WHERE active_config_id IN
        (SELECT id FROM language_model_configs WHERE base_url=?)`).run(base);
      this.db.prepare('UPDATE approved_llm_upstreams SET revoked_at=? WHERE canonical_base_url=?').run(new Date().toISOString(),base);
    });
  }
  save(value:ConfigInput,revision:number,id?:string,validated=false){
    return this.change(revision,()=>{
      if(!validated&&!this.isApproved(value.base))return fail(422,'upstream_approval_required');
      const old=id?this.row(id):undefined;
      if(!value.key&&(!old||old.base_url!==value.base||old.protocol!==value.protocol))return fail(422,'new_key_required');
      const key=value.key??this.device?.key(old!.id,value.base,value.protocol)??old!.api_key;
      const stored=this.device?'device-only':key;
      if([value.base,value.label,value.model].some(field=>field.includes(key)))return fail(422,'credential_in_metadata');
      const now=new Date().toISOString();
      if(validated)this.db.prepare('INSERT INTO approved_llm_upstreams VALUES(?,?,NULL) ON CONFLICT(canonical_base_url) DO UPDATE SET approved_at=excluded.approved_at,revoked_at=NULL').run(value.base,now);
      if(old){
        this.db.prepare(`UPDATE language_model_configs SET label=?,base_url=?,api_key=?,protocol=?,model_id=?,
          parameters_json=?,updated_at=?,key_updated_at=? WHERE id=?`).run(value.label,value.base,stored,value.protocol,value.model,
          JSON.stringify(value.parameters),now,value.key?now:old.key_updated_at,old.id);
        return old.id;
      }
      const next=randomUUID();
      this.db.prepare('INSERT INTO language_model_configs VALUES(?,?,?,?,?,?,?,?,?,?)').run(next,value.label,value.base,stored,
        value.protocol,value.model,JSON.stringify(value.parameters),now,now,now);
      return next;
    });
  }
  activate(id:string,revision:number){
    this.change(revision,()=>{
      const row=this.row(id);
      if(!this.db.prepare('SELECT 1 FROM approved_llm_upstreams WHERE canonical_base_url=? AND revoked_at IS NULL').get(row.base_url)){
        return fail(422,'upstream_approval_required');
      }
      this.db.prepare('UPDATE language_model_state SET active_config_id=? WHERE id=1').run(id);
    });
  }
  remove(id:string,revision:number){
    this.change(revision,()=>{
      this.row(id);
      this.db.prepare('UPDATE language_model_state SET active_config_id=NULL WHERE active_config_id=?').run(id);
      this.db.prepare('DELETE FROM language_model_configs WHERE id=?').run(id);
    });
  }
}

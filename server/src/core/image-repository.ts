import {DeviceKeys} from '../core/device-keys.ts';
import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {fail} from '../contracts.ts';

export const imageParameters=z.strictObject({size:z.string().regex(/^(?:auto|[1-9]\d{1,3}x[1-9]\d{1,3})$/).optional()});
export const imageConfig=z.strictObject({
  revision:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  label:z.string().trim().min(1).max(100),base:z.string().trim().min(1).max(512),
  key:z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/).optional(),
  protocol:z.literal('openai-compatible'),model:z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u),
  parameters:imageParameters.default({})
});
type Input=z.infer<typeof imageConfig>;
type Row=Omit<Input,'revision'|'key'|'parameters'>&{
  id:string;key:string;parameters:string;createdAt:string;updatedAt:string
};
const metadata=({key:_key,parameters,...row}:Row)=>({...row,hasKey:true,parameters:imageParameters.parse(JSON.parse(parameters))});

export class ImageRepository {
  constructor(private readonly db:DatabaseSync,readonly device?:DeviceKeys){
    db.exec(`
      CREATE TABLE IF NOT EXISTS image_configs (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, base TEXT NOT NULL, key TEXT NOT NULL,
        protocol TEXT NOT NULL CHECK(protocol='openai-compatible'), model TEXT NOT NULL,
        parameters TEXT NOT NULL CHECK(json_valid(parameters)), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS image_state (
        id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL,
        activeId TEXT REFERENCES image_configs(id) ON DELETE SET NULL
      ) STRICT;
      INSERT OR IGNORE INTO image_state VALUES(1,0,NULL);
    `);
  }
  private state(){return this.db.prepare('SELECT revision,activeId FROM image_state WHERE id=1').get() as
    {revision:number;activeId:string|null};}
  read(){
    const rows=this.db.prepare('SELECT * FROM image_configs ORDER BY createdAt,id').all() as Row[];
    return {...this.state(),configs:rows.map(metadata)};
  }
  private row(id:string){
    const row=this.db.prepare('SELECT * FROM image_configs WHERE id=?').get(id) as Row|undefined;
    if(!row)return fail(404,'image_config_not_found');
    return row;
  }
  snapshot(){
    const row=this.db.prepare('SELECT c.*,s.revision FROM image_state s JOIN image_configs c ON c.id=s.activeId WHERE s.id=1').get() as
      (Row&{revision:number})|undefined;
    if(!row)return fail(422,'image_not_configured');
    return {...metadata(row),key:this.device?.key(row.id,row.base,row.protocol)??row.key,revision:row.revision};
  }
  draftKey(base:string,key?:string,id?:string){
    if(key)return key;
    const old=id?this.row(id):undefined;
    if(!old||old.base!==base)return fail(422,'new_key_required');
    return this.device?.key(old.id,old.base,old.protocol)??old.key;
  }
  private write(revision:number,action:()=>void){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      if(this.state().revision!==revision)return fail(409,'image_config_changed');
      action();
      this.db.exec('UPDATE image_state SET revision=revision+1 WHERE id=1; COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  save(input:Input,id?:string){
    const next=id??randomUUID();
    this.write(input.revision,()=>{
      const key=this.draftKey(input.base,input.key,id);
      const old=id?this.row(id):undefined;
      if([input.label,input.base,input.model].some(value=>value.includes(key)))return fail(422,'credential_in_metadata');
      const now=new Date().toISOString();
      this.db.prepare(`INSERT INTO image_configs VALUES(?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET label=excluded.label,base=excluded.base,key=excluded.key,
        model=excluded.model,parameters=excluded.parameters,updatedAt=excluded.updatedAt`)
        .run(next,input.label,input.base,this.device?'device-only':key,input.protocol,input.model,JSON.stringify(input.parameters),old?.createdAt??now,now);
    });
    return next;
  }
  activate(id:string,revision:number){
    this.write(revision,()=>{this.row(id);this.db.prepare('UPDATE image_state SET activeId=? WHERE id=1').run(id);});
  }
  remove(id:string,revision:number){
    this.write(revision,()=>{this.row(id);this.db.prepare('DELETE FROM image_configs WHERE id=?').run(id);});
  }
}

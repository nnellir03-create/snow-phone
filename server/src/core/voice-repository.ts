import {randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import {fail} from '../contracts.ts';

export const voiceKind=z.enum(['tts','stt']);
export type VoiceKind=z.infer<typeof voiceKind>;
export const voiceId=z.string().trim().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const voiceSettings=z.strictObject({
  stability:z.number().min(0).max(1).optional(), similarity_boost:z.number().min(0).max(1).optional(),
  style:z.number().min(0).max(1).optional(), speed:z.number().min(0.7).max(1.2).optional(), use_speaker_boost:z.boolean().optional()
});
export const voiceConfig=z.strictObject({
  revision:z.number().int().nonnegative(), label:z.string().trim().min(1).max(100),
  base:z.string().trim().min(1).max(512),key:z.string().min(1).max(4096).regex(/^[\x21-\x7e]+$/).optional(),
  protocol:z.literal('elevenlabs-native'), capability:voiceKind,model:z.string().trim().min(1).max(200),
  voiceId:voiceId.optional(),parameters:voiceSettings.default({})
});
type Input=z.infer<typeof voiceConfig>;
type Row=Omit<Input,'revision'|'key'|'parameters'|'voiceId'>&{
  key:string; id:string; voiceId:string|null; parameters:string; createdAt:string; updatedAt:string
};
const publicRow=({key:_key,parameters,...row}:Row)=>({...row,parameters:voiceSettings.parse(JSON.parse(parameters)),hasKey:true});

export class VoiceRepository{
  constructor(private db:DatabaseSync){
    db.exec(`
      CREATE TABLE IF NOT EXISTS voice_configs (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, base TEXT NOT NULL, key TEXT NOT NULL,
        protocol TEXT NOT NULL CHECK(protocol='elevenlabs-native'),
        capability TEXT NOT NULL CHECK(capability IN ('tts','stt')), model TEXT NOT NULL,
        voiceId TEXT, parameters TEXT NOT NULL CHECK(json_valid(parameters)), createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS voice_state (
        id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL,
        tts TEXT REFERENCES voice_configs(id) ON DELETE SET NULL, stt TEXT REFERENCES voice_configs(id) ON DELETE SET NULL
      ) STRICT;
      INSERT OR IGNORE INTO voice_state VALUES (1,0,NULL,NULL);
    `);
  }
  private state(){return this.db.prepare('SELECT revision,tts,stt FROM voice_state WHERE id=1').get() as
    {revision:number;tts:string|null;stt:string|null};}
  read(){
    const {revision,tts,stt}=this.state();
    const rows=this.db.prepare('SELECT * FROM voice_configs ORDER BY createdAt,id').all() as Row[];
    return {revision,active:{tts,stt},configs:rows.map(publicRow)};
  }
  private row(id:string){
    const row=this.db.prepare('SELECT * FROM voice_configs WHERE id=?').get(id) as Row|undefined;
    if(!row)return fail(404,'voice_config_not_found');
    return row;
  }
  snapshot(kind:VoiceKind){
    const row=this.db.prepare(`SELECT c.*, s.revision FROM voice_state s JOIN voice_configs c ON c.id=s.${kind} WHERE s.id=1`).get() as
      (Row&{revision:number})|undefined;
    if(!row)return fail(422,kind==='tts'?'tts_not_configured':'stt_not_configured');
    return {...publicRow(row),key:row.key,revision:row.revision};
  }
  draftKey(base:string,key?:string,id?:string){
    if(key)return key;
    const old=id?this.row(id):undefined;
    if(!old||old.base!==base)return fail(422,'new_key_required');
    return old.key;
  }
  private write<T>(revision:number,fn:()=>T){
    this.db.exec('BEGIN IMMEDIATE');
    try{
      if(this.state().revision!==revision)return fail(409,'voice_config_changed');
      const result=fn();
      this.db.exec('UPDATE voice_state SET revision=revision+1 WHERE id=1; COMMIT;');
      return result;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  save(input:Input,id?:string){
    return this.write(input.revision,()=>{
      const old=id?this.row(id):undefined;
      const key=this.draftKey(input.base,input.key,id);
      if([input.label,input.base,input.model,input.voiceId??''].some(value=>value.includes(key)))return fail(422,'credential_in_metadata');
      const now=new Date().toISOString(),next=id??randomUUID();
      if(old&&old.capability!==input.capability){
        this.db.prepare(`UPDATE voice_state SET ${old.capability}=NULL WHERE id=1 AND ${old.capability}=?`).run(id!);
      }
      this.db.prepare(`INSERT INTO voice_configs VALUES(?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET label=excluded.label,base=excluded.base,key=excluded.key,
        capability=excluded.capability,model=excluded.model,voiceId=excluded.voiceId,parameters=excluded.parameters,updatedAt=excluded.updatedAt`)
        .run(next,input.label,input.base,key,input.protocol,input.capability,input.model,input.capability==='tts'?input.voiceId??null:null,
          JSON.stringify(input.capability==='tts'?input.parameters:{}),old?.createdAt??now,now);
      return next;
    });
  }
  activate(id:string,revision:number){
    this.write(revision,()=>{
      const {capability}=this.row(id);
      this.db.prepare(`UPDATE voice_state SET ${capability}=? WHERE id=1`).run(id);
    });
  }
  remove(id:string,revision:number){
    this.write(revision,()=>{this.row(id);this.db.prepare('DELETE FROM voice_configs WHERE id=?').run(id);});
  }
}

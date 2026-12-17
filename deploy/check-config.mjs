// Only inspect the private snapshot supplied by start.py. Never open the original here.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {ConfigRepository} from '../server/dist/b2/repository.js';

function requireValid(ok){
  if(!ok)throw Error('Invalid configuration');
}
function inspect(file,fn){
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    return fn(db);
  }finally{db.close()}
}
function schema(db){
  return JSON.stringify(db.prepare(
    'SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name'
  ).all());
}
function validate(file,reference){
  inspect(file,db=>{
    const {user_version:version}=db.prepare('PRAGMA user_version').get();
    requireValid(version===1||version===2);
    requireValid(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok');
    // Build reference identities from the same pinned SP release as the service.
    if(version===1){
      const source=readFileSync(new URL('../server/src/b2/repository.ts',import.meta.url),'utf8');
      const legacy=new DatabaseSync(':memory:');
      try{
        legacy.exec(/const v1=`([\s\S]+?)`;/.exec(source)[1]);
        requireValid(schema(db)===schema(legacy));
      }finally{legacy.close()}
    }else requireValid(schema(db)===reference);
    requireValid(!db.prepare('PRAGMA foreign_key_check').get());
    const tables=version===1?['language_model_state']:['language_model_state','voice_state','image_state'];
    for(const table of tables){
      const rows=db.prepare('SELECT id,revision FROM '+table).all();
      requireValid(rows.length===1&&rows[0].id===1&&Number.isSafeInteger(rows[0].revision)&&rows[0].revision>=0);
    }
    requireValid(!db.prepare(`SELECT 1 FROM language_model_state s
      JOIN language_model_configs c ON c.id=s.active_config_id
      JOIN approved_llm_upstreams a ON a.canonical_base_url=c.base_url
      WHERE a.revoked_at IS NOT NULL`).get());
    if(version===2)requireValid(!db.prepare(`SELECT 1 FROM voice_state s JOIN voice_configs c
      ON (c.id=s.tts AND c.capability!='tts') OR (c.id=s.stt AND c.capability!='stt')`).get());
  });
}
try{
  const file=process.argv[2];
  const reference=file+'.reference';
  new ConfigRepository(reference).close();
  const expected=inspect(reference,schema);
  validate(file,expected);
  // On the disposable copy, require SQLite to see the same commit boundary.
  const tip=Number(process.argv[3]);
  if(tip>0){
    const copy=new DatabaseSync(file);
    try{
      const result=copy.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
      requireValid(!result.busy&&result.log===tip&&result.checkpointed===tip);
    }finally{copy.close()}
  }
  // Rehearse the actual constructor, legacy migration and parsing on the copy only.
  const repo=new ConfigRepository(file);
  try{repo.read();repo.voice.read();repo.image.read()}finally{repo.close()}
  validate(file,expected);
}catch{
  console.error('Configuration snapshot rejected. Preserve the volume for offline recovery.');
  process.exitCode=1;
}

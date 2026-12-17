import {calendar} from '/app/server/dist/core/daily-input.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,generateKeyPairSync,createHash} from 'node:crypto';
import {openAuthority} from '/app/server/dist/business/authority.js';
import {ProfileService} from '/app/server/dist/business/profile-service.js';
import {MemoryWriter} from '/app/server/dist/memory/jobs.js';
import {ConfigRepository} from '/app/server/dist/b2/repository.js';
import {privateLocation} from '/app/server/dist/b2/location.js';
import {wakeSeal} from '/app/server/dist/business/wake-budget.js';
import {replayFrozen} from '/app/server/dist/business/recovery.js';
const env=process.env, phase=process.argv[2],fresh=phase==='seed';
const read=p=>JSON.parse(fs.readFileSync('/ledger/'+p));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const {repo:r,generation}=await openAuthority('/state/business'),db=r.db;
const dir='/state/business/'+generation, file='/snow-phone-business.sqlite3';
const config=new ConfigRepository(privateLocation());
function fixtureZone(sample=Date.now){
 const at=sample();
 const hour=new Date(at).getUTCHours();
 let offset=hour-20;
 if(offset < -14)offset+=24;
 const name='Etc/GMT'+(offset>=0?'+':'')+offset;
 const expected=new Date(at-offset*3600000).toISOString().slice(0,10);
 const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:name,hour:'2-digit',hourCycle:'h23'});
 assert.equal(fmt.format(at),'20');
 assert.deepEqual(calendar(name)(at),{schedule:expected,diary:expected});
 const yesterday=new Date(Date.parse(expected+'T00:00:00Z')-86400000).toISOString().slice(0,10);
 assert.deepEqual(calendar(name)(at-3600000),{schedule:expected,diary:yesterday});
 return name;
}
const query=s=>db.prepare(s).all().map(x=>({...x}));
function save(name,data){
 const path='/ledger/'+name;
 const fd=fs.openSync(path+'.tmp','wx',0o600);
 fs.writeFileSync(fd,JSON.stringify(data));fs.fsyncSync(fd);fs.closeSync(fd);
 fs.renameSync(path+'.tmp',path);
 const d=fs.openSync('/ledger','r');fs.fsyncSync(d);fs.closeSync(d);
}
let old;
if(fresh){
 assert.equal(fs.readdirSync('/ledger').length,0);
 assert.equal(r.watermark().sequence,0);
 const pair=generateKeyPairSync('ed25519');
 fs.writeFileSync('/ledger/key',pair.privateKey.export({format:'pem',type:'pkcs8'}),{flag:'wx',mode:0o600});
 const base='https://wake.example/';
 config.approve(base,0);
 config.activate(config.save({base,key:'mock-only',label:'Mock',model:'mock',protocol:'openai-compatible',parameters:{temperature:0}},1),2);
 const s=new ProfileService(r);
 for(const id of ['user','a','b'])s.save(id==='user'?'user':'char',id,0,{name:id},randomUUID());
 r.transaction(()=>db.prepare("INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,?,'remaining-app')").run(JSON.stringify({behavior0:true,behavior1:true,toggle0:true,interval:1,language:'English'})));
 const w=new MemoryWriter(r,{root:env.SNOW_PHONE_MEMORY_ROOT,python:env.SNOW_PHONE_OB_PYTHON,server:env.SNOW_PHONE_OB_SERVER},{extract(){throw Error()}});
 w.initialize();
 r.transaction(()=>db.prepare("UPDATE memory_settings SET value=? WHERE role_id='a'").run(JSON.stringify({...w.permissions('a').value,organize:true,interval:1,write:true,retry:true,review:false})));
 await w.shutdown();
}else{
 old=read('status');
 assert.equal(old.volume,env.SP_F2_VOLUME);assert.equal(old.image,env.SP_F2_IMAGE);
 assert.equal(old.head.generation,generation);
 assert.equal(old.state,phase==='verify'?'CLEAN':'RUNNING');
 const last=r.watermark();
 if(phase==='verify'){
  assert.deepEqual({...last},old.head);
  assert.equal(wakeSeal(db),old.seal);
  assert.equal(hash(fs.readFileSync(dir+file)),old.fileHash);
  console.log('offline proof matches',last.sequence);
  r.close();config.close();process.exit(0);
 }
 const records=query("SELECT * FROM memory_write_records");
 const jobs=query("SELECT role,kind,state,token FROM daily_runs");
 const runs=query("SELECT role,state,token FROM wake_runs");
 const costs=query("SELECT token,charged,reserved,bytes FROM wake_cost");
 const messages=query('SELECT id,role_id,author,json_extract(payload,\'$.kind\') kind FROM messages');
 const log=read('calls');
 console.log({messages:messages.map(x=>[x.role_id,x.author,x.kind]),jobs:jobs.map(x=>[x.kind,x.state]),runs:runs.map(x=>x.state),costs:costs.map(x=>x.charged),records:records.length,calls:log.map(x=>x.kind)});
 assert.equal(phase,'close');
 assert.equal(read('stop').epoch,old.epoch);
 assert.deepEqual(log.map(c=>c.kind).sort(),['diary','memory','schedule','wake']);
 assert.equal(runs.length,1);assert.equal(runs[0].state,'saved');assert.equal(runs[0].role,'a');
 assert.equal(costs.length,1);assert.equal(costs[0].charged,34816);
 assert.equal(costs[0].reserved,34816);assert.equal(costs[0].token,runs[0].token);
 assert.equal(costs[0].bytes,log.find(c=>c.kind==='wake').bytes);
 assert.equal(jobs.length,2);assert(jobs.every(x=>x.state==='done'&&x.role==='a'));
 for(const j of [...jobs,{...runs[0],kind:'wake'}])assert(log.some(c=>c.kind===j.kind&&c.token===j.token&&c.result));
 assert.equal(records.length,1);assert.equal(records[0].role_id,'a');assert.equal(records[0].job,log.find(x=>x.kind==='memory').token);
 assert.equal(messages.length,2);assert(messages.every(x=>x.role_id==='a'));assert(messages.some(x=>x.kind==='proactive'));
 assert.equal(query('SELECT * FROM library_archive').length,2);
 assert.equal(query("SELECT * FROM memory_source_map WHERE message!='r3-source'").length,0);
 assert.equal(query("SELECT 1 FROM memory_intents i JOIN memory_write_records w USING(role_id,fingerprint) WHERE i.role_id='a'").length,1);
 assert.equal(query("SELECT 1 FROM memory_intents").length,1);
 const hist=new DatabaseSync(dir+'/history.sqlite3',{readOnly:true});
 const tables=new Set();
 for(const row of hist.prepare('SELECT body FROM envelopes WHERE sequence>?').all(old.head.sequence))
  for(const change of JSON.parse(row.body))tables.add(change.entity);
 console.log('delta tables',[...tables].sort().join(','));
 hist.close();
 for(const t of tables)assert(['messages','operations','wake_control','wake_guard','wake_runs','wake_cost','daily_runs','daily_control','role_diaries','role_schedules','library_archive','memory_jobs','memory_source_map','memory_write_records','memory_clearance','memory_runtime_registry','memory_settings','memory_intents'].includes(t),t);
 fs.mkdirSync('/tmp/audit');
 fs.copyFileSync('/ledger/base'+old.round,'/tmp/audit'+file);
 await replayFrozen('/tmp/audit',dir+'/history.sqlite3',dir+'/recovery-media',last);
 const replay=new DatabaseSync('/tmp/audit'+file,{readOnly:true});
 const dump=d=>Object.fromEntries(d.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({name})=>[name,d.prepare('SELECT * FROM "'+name+'"').all().map(JSON.stringify).sort()]));
 assert(hash(dump(replay))===hash(dump(db)),'offline replay mismatch');
 replay.close();
 console.log('ledger, replay, budget and source OK');
}
const head=r.watermark(),seal=wakeSeal(db),round=fresh?1:old.round+1;
config.close();r.close();
fs.copyFileSync(dir+file,'/ledger/base'+round,fs.constants.COPYFILE_EXCL);
const fd=fs.openSync('/ledger/base'+round,'r');fs.fsyncSync(fd);fs.closeSync(fd);
const clean={state:'CLEAN',scope:'test',drained:true,zone:fresh?fixtureZone():old.zone,head,seal,round,previous:fresh?null:hash(old),
 fixture:'r3-a-b',volume:env.SP_F2_VOLUME,image:env.SP_F2_IMAGE,fileHash:hash(fs.readFileSync(dir+file))};
calendar(clean.zone)(Date.now());
save('clean'+round,clean);save('status',clean);
console.log('CLEAN',round,head.sequence,seal);

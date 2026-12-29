import {taskCommand,type AccountTasks} from './account-tasks.ts';
import {NotificationHub} from './notifications.ts';
import type {createPushSender} from './notification-push.ts';
import {SenseHub} from './sense-device.ts';
import type {Transport} from '../upstream.ts';
import {due} from './account-jobs.ts';
import {accountDaily,dailyTask,type DailyScope,type DailyState} from './account-daily.ts';
import {openDatabase} from '../timed-sqlite.ts';
import {randomBytes,randomInt,randomUUID,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';

type Purpose='register'|'reset';
type Options={
  tasks?:AccountTasks;
  memoryPulse?:import('./memory-pulse.ts').MemoryPulse;
  pushSender?:Awaited<ReturnType<typeof createPushSender>>;
  dailyState?:(owner:string,role:string,kind:'schedule'|'diary',day:string,scope:DailyScope)=>Promise<DailyState>;
  file:string;origin:string;deliver:(email:string,purpose:Purpose,code:string)=>Promise<void>};
const email=z.email().max(254).toLowerCase();
const username=z.string().trim().regex(/^[\p{L}\p{N}_-]{3,40}$/u).transform(s=>s.normalize('NFC').toLowerCase());
const password=z.string().nonempty();
const credentials=z.strictObject({username,password});
const reset=z.strictObject({email,password,code:z.string().regex(/^\d{8}$/)});
const signup=reset.extend({username});
const requestCode=z.strictObject({email,purpose:z.enum(['register','reset'])});
const appearance=z.strictObject({font:z.number().int().min(10).max(16).optional(),
  systemFont:z.enum(['xihei','qingke','smiley','sans']).optional(),
  englishFont:z.enum(['roboto','orbitron','robotomono','manrope']).optional(),background:z.enum(['默认白色','暖杏色','浅紫色']).optional(),
  transparency:z.number().int().min(0).max(85).optional(),interfaceMotion:z.boolean().optional(),
  systemLanguage:z.enum(['zh-CN','en']).optional(),accent:z.string().regex(/^#[\da-f]{6}$/i).optional(),
  fontColor:z.string().regex(/^#[\da-f]{6}$/i).optional()});
const changes=z.strictObject({changes:appearance});
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const derive=(value:string,salt:string)=>new Promise<Buffer>((resolve,reject)=>
  scrypt(value,salt,64,{N:131072,r:8,p:1,maxmem:192*1024*1024},(err,key)=>err?reject(err):resolve(key)));
const cookie='__Host-sp-account';
const duration=365*86400;
function session(req:FastifyRequest){
  const matches=req.headers.cookie?.split(/;\s*/).filter(v=>v.startsWith(cookie+'='));
  return matches?.length===1?hash(matches[0].slice(cookie.length+1)):'';
}

export function registerAccounts(app:FastifyInstance,{file,origin,deliver,dailyState,pushSender,tasks,memoryPulse}:Options){
  if(new URL(origin).origin!==origin||!origin.startsWith('https://'))throw Error('Invalid account origin');
  const db=openDatabase('accounts',file);
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS accounts(
      id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,email TEXT UNIQUE NOT NULL,
      salt TEXT NOT NULL, verifier BLOB NOT NULL, settings TEXT NOT NULL DEFAULT '{}'
    ) STRICT;
    CREATE TABLE IF NOT EXISTS devices(
      digest TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES accounts(id),expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS account_replacements(owner TEXT PRIMARY KEY,stamp TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS resumes(owner TEXT PRIMARY KEY, since INTEGER NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS claims(owner TEXT NOT NULL,task TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(owner,task)) STRICT;
    CREATE TABLE IF NOT EXISTS daily_runs(
      owner TEXT NOT NULL,task TEXT NOT NULL,token TEXT NOT NULL,status TEXT NOT NULL,
      attempts INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(owner,task)) STRICT;
    CREATE INDEX IF NOT EXISTS account_devices ON devices(owner,expires);`);
  const notifications=pushSender?new NotificationHub(db,session,pushSender):undefined;
  const daily=accountDaily(db);
  const codes=new Map<string,{value:string;expires:number;attempts:number}>();
  const limits=new Map<string,{until:number;count:number}>();
  function limit(key:string,count:number,period:number){
    const now=Date.now();
    let row=limits.get(key);
    if(!row||row.until<=now){row={until:now+period,count:0};limits.set(key,row)}
    return ++row.count>count;
  }
  const cleanup=setInterval(()=>{
    const now=Date.now();
    for(const [k,v] of codes)if(v.expires<=now)codes.delete(k);
    for(const [k,v] of limits)if(v.until<=now)limits.delete(k);
    db.prepare('DELETE FROM claims WHERE at<?').run(now-86400000);
    db.prepare('DELETE FROM daily_runs WHERE updated<?').run(now-9*86400000);
    db.prepare('DELETE FROM devices WHERE expires<=?').run(now);
  },60000).unref();
  app.addHook('onClose',async()=>{clearInterval(cleanup);db.close()});
  let deriving=0;
  let sense:SenseHub|undefined;
  const active=(id:string)=>!!db.prepare('SELECT 1 FROM devices WHERE owner=? AND expires>?').get(id,Date.now());
  const deviceOwner=db.prepare('SELECT owner FROM devices WHERE digest=? AND expires>?');
  function identify(req:FastifyRequest){
    return deviceOwner.get(session(req),Date.now())?.owner as string|undefined;
  }
  app.post('/api/accounts/:action',{bodyLimit:4096},async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    const error=(status:number)=>reply.code(status).send({ok:false});
    if(req.headers.origin!==origin||req.headers.host!==new URL(origin).host||
      req.headers['sec-fetch-site']==='cross-site'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return error(403);
    const {action}=req.params as {action:string};
    if(action==='code'){
      const input=requestCode.safeParse(req.body);
      if(!input.success)return error(400);
      const {email,purpose}=input.data;
      const key=purpose+':'+email;
      if(limit('mail',100,60000)||limit('mail:'+purpose+':'+email,1,60000))return error(429);
      const exists=db.prepare('SELECT 1 FROM accounts WHERE email=?').get(email);
      if(Boolean(exists)===(purpose==='reset')){
        const value=String(randomInt(100000000)).padStart(8,'0');
        const ticket={value,expires:Date.now()+600000,attempts:0};
        codes.set(key,ticket);
        try{await deliver(email,purpose,value)}catch{
          if(codes.get(key)===ticket)codes.delete(key);
          return error(503);
        }
      }
      return {ok:true};
    }
    if(action==='login'||action==='register'||action==='reset'){
      if(deriving>=2)return error(429);
      if(action==='login'){
        const input=credentials.safeParse(req.body);
        if(!input.success)return error(400);
        const {username,password}=input.data;
        if(limit('login:'+username,10,60000))return error(429);
        const row=db.prepare('SELECT id,salt,verifier FROM accounts WHERE username=?').get(username);
        deriving++;
        try{
          const key=await derive(password,String(row?.salt??randomUUID()));
          if(!row||!timingSafeEqual(key,row.verifier as Uint8Array)||
            !db.prepare('SELECT 1 FROM accounts WHERE id=? AND salt=?').get(row.id,row.salt))return error(401);
          const token=randomBytes(32).toString('base64url');
          const prior=session(req),next=hash(token),now=Date.now();
          let replacedDevice;
          db.exec('BEGIN IMMEDIATE');
          try{
            if(!active(String(row.id)))db.prepare('INSERT OR REPLACE INTO resumes VALUES(?,?)').run(row.id,now);
            db.prepare('INSERT INTO devices VALUES(?,?,?)').run(next,row.id,now+duration*1000);
            if(prior){
              notifications?.renew(String(row.id),prior,next,now);
              sense?.renewSession(String(row.id),prior,next,now);
              replacedDevice=db.prepare('DELETE FROM devices WHERE digest=? RETURNING owner').get(prior);
            }
            db.exec('COMMIT');
          }catch(e){db.exec('ROLLBACK');throw e}
          // The previous device may belong to another account. An abort cannot be rolled back.
          if(replacedDevice)tasks?.clear(String(replacedDevice.owner),prior);
          reply.header('Set-Cookie',cookie+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+duration);
          return {ok:true};
        }finally{deriving--}
      }
      const input=(action==='register'?signup:reset).safeParse(req.body);
      if(!input.success)return error(400);
      const {email,password,code}=input.data;
      const key=action+':'+email,ticket=codes.get(key);
      if(!ticket||ticket.expires<=Date.now())return error(400);
      if(++ticket.attempts>=5)codes.delete(key);
      if(!timingSafeEqual(Buffer.from(code),Buffer.from(ticket.value)))return error(400);
      codes.delete(key);
      deriving++;
      try{
        const salt=randomUUID(),verifier=await derive(password,salt);
        if('username' in input.data){
          const result=db.prepare('INSERT OR IGNORE INTO accounts(id,username,email,salt,verifier) VALUES(?,?,?,?,?)')
            .run(randomUUID(),input.data.username as string,email,salt,verifier);
          if(!result.changes)return error(409);
        }else{
          let changed;
          db.exec('BEGIN IMMEDIATE');
          try{
            changed=db.prepare('UPDATE accounts SET salt=?,verifier=? WHERE email=? RETURNING id').get(salt,verifier,email);
            if(changed)db.prepare('DELETE FROM devices WHERE owner=?').run(changed.id);
            db.exec('COMMIT');
          }catch(e){db.exec('ROLLBACK');throw e}
          if(changed)tasks?.clear(String(changed.id));
        }
        return {ok:true};
      }finally{deriving--}
    }
    const id=identify(req);
    if(!id)return error(401);
    if(req.headers['x-sp-account']!==undefined&&req.headers['x-sp-account']!==id)return error(409);
    if(action==='tasks'&&tasks){
      if(req.headers['x-sp-account']!==id)return error(403);
      const command=taskCommand.safeParse(req.body);
      if(!command.success)return error(400);
      return tasks.control(id,session(req),command.data);
    }
    if(action==='memory-due'&&memoryPulse){
      if(req.headers['x-sp-account']!==id||!z.strictObject({}).safeParse(req.body).success)return error(403);
      if(reply.raw.destroyed)return {};
      const stop=new AbortController();
      reply.raw.once('close',()=>stop.abort());
      const dispatch=await memoryPulse.wait(id,AbortSignal.any([stop.signal,AbortSignal.timeout(25000)]));
      if(identify(req)!==id)return error(401);
      return {dispatch};
    }
    if(action==='sense-page'){
      if(req.headers['x-sp-account']!==id||!z.strictObject({}).safeParse(req.body).success)return error(403);
      const device=sense?.find(id);
      if(!device||reply.raw.destroyed)return {paired:false};
      // Hold no business host or model slot. A disconnected page loses its vote immediately.
      const stop=new AbortController();
      reply.raw.once('close',()=>stop.abort());
      const signal=AbortSignal.any([stop.signal,AbortSignal.timeout(25000)]);
      device.watch(signal,()=>identify(req)===id);
      await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
      return {paired:!stop.signal.aborted&&sense?.peek(id)===device&&identify(req)===id};
    }
    if(action==='daily-retries'){
      const request=z.strictObject({openedAt:z.int().positive().optional()}).safeParse(req.body??{});
      if(!request.success)return error(400);
      const {openedAt}=request.data;
      const tasks=[];
      for(const task of daily.retries(id,openedAt)){
        const {role,kind,day}=task;
        if(!dailyState||await dailyState(id,role,kind,day,{now:Date.now(),mcp:true})==='missing')tasks.push(task);
      }
      if(identify(req)!==id)return error(401);
      return {openedAt,tasks};
    }
    if(action==='claim'){
      const task=dailyTask.safeParse(req.body);
      if(!task.success)return error(400);
      const {role,kind,time,day,zone,token,result,mcp}=task.data;
      if(!day)return {claimed:claim(id,JSON.stringify([kind,role,time]),time)};
      if(!!token!==!!result)return error(400);
      if(zone){try{new Intl.DateTimeFormat('en',{timeZone:zone});}catch{return error(400);}}
      const actual=await dailyState?.(id,role,kind,day,{zone,now:Date.now(),mcp:!!mcp});
      if(identify(req)!==id)return error(401);
      return daily.take(id,{...task.data,day},actual,Date.now());
    }
    if(action==='logout'){
      db.prepare('DELETE FROM devices WHERE digest=?').run(session(req));
      tasks?.clear(id,session(req));
      reply.header('Set-Cookie',cookie+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
      return {ok:true};
    }
    if(action==='save'){
      const parsed=changes.safeParse(req.body);
      if(!parsed.success)return error(400);
      db.prepare('UPDATE accounts SET settings=json_patch(settings,?) WHERE id=?').run(JSON.stringify(parsed.data.changes),id);
    }else if(action!=='state')return error(404);
    const row=db.prepare('SELECT username,settings FROM accounts WHERE id=?').get(id)!;
    return {id,username:row.username,settings:JSON.parse(String(row.settings))};
  });
  function eligible(owner:string,time:number,now:number){
    const since=Number(db.prepare('SELECT since FROM resumes WHERE owner=?').get(owner)?.since??now);
    return active(owner)&&due(time,now,since);
  }
  const skipKey=(task:string)=>JSON.stringify(['idle-skip',task]);
  function idleAvailable(owner:string,task:string,time:number,interval:number){
    const now=Date.now();
    return eligible(owner,time,now)&&!db.prepare(`SELECT 1 FROM claims WHERE owner=?
      AND ((task=? AND at>=?) OR (task=? AND at>?))`).get(owner,task,now-86400000,skipKey(task),now-interval);
  }
  function claim(owner:string,task:string,time:number,interval?:number){
    const now=Date.now();
    if(!eligible(owner,time,now))return false;
    db.prepare('DELETE FROM claims WHERE at<?').run(now-86400000);
    if(interval===undefined)return !!db.prepare('INSERT OR IGNORE INTO claims VALUES(?,?,?)').run(owner,task,now).changes;
    // Keep the original key for in-flight, sent and uncertain attempts. An explicit
    // skip is a cooldown, not a completed delivery. Check it in the same write.
    const skipped=skipKey(task);
    const reserved=db.prepare(`INSERT OR IGNORE INTO claims SELECT ?,?,? WHERE NOT EXISTS
      (SELECT 1 FROM claims WHERE owner=? AND task=? AND at>?)`).run(owner,task,now,owner,skipped,now-interval);
    if(!reserved.changes)return false;
    return {
      release(){db.prepare('DELETE FROM claims WHERE owner=? AND task=? AND at=?').run(owner,task,now)},
      skip(){db.prepare('UPDATE OR REPLACE claims SET task=?,at=? WHERE owner=? AND task=? AND at=?')
        .run(skipped,Date.now(),owner,task,now)}
    };
  }
  function registerSense(transport:Transport,mapKey?:string){
    const hub=new SenseHub(db,session,transport,mapKey);
    hub.register(app,origin);
    sense=hub;
    return hub;
  }
  function replace(owner:string,stamp:string,role?:string){
    db.exec('BEGIN IMMEDIATE');
    try{
      notifications?.replace(owner,role);
      for(const table of ['claims','daily_runs']){
        if(role){
          for(const row of db.prepare('SELECT task FROM '+table+' WHERE owner=?').all(owner)){
            const key=String(row.task);
            if(!key.startsWith('['))continue;
            const task=JSON.parse(key);
            const target=task[0]==='idle-skip'?JSON.parse(task[1])[0]:
              ['diary','schedule'].includes(task[0])?task[1]:task[0];
            if(target===role)db.prepare('DELETE FROM '+table+' WHERE owner=? AND task=?').run(owner,key);
          }
        }
        else db.prepare('DELETE FROM '+table+' WHERE owner=?').run(owner);
      }
      if(!role){
        db.prepare("UPDATE accounts SET settings='{}' WHERE id=?").run(owner);
        db.prepare('DELETE FROM resumes WHERE owner=?').run(owner);
        sense?.revoke(owner);
      }
      db.prepare('INSERT OR REPLACE INTO account_replacements VALUES(?,?)').run(owner,stamp);
      db.exec('COMMIT');
      tasks?.clear(owner);
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
  const replaced=(owner:string)=>db.prepare('SELECT stamp FROM account_replacements WHERE owner=?').get(owner)?.stamp as string|undefined;
  const onlineOwners=()=>db.prepare('SELECT DISTINCT owner FROM devices WHERE expires>?').all(Date.now()).map(row=>String(row.owner));
  return {notifications,active,onlineOwners,identify,session,claim,idleAvailable,registerSense,dailyAvailable:daily.available,dailyDispatch:daily.dispatch,replace,replaced};
}

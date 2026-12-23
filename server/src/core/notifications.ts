import {createHash,randomBytes,randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import {notificationCalendar,notificationChanges,type NotificationEvent} from './notification-events.ts';
import {validatePushSubscription,type createPushSender,type PushSubscriptionData} from './notification-push.ts';

const types=['chat','proactive','call','moments','diary','calendar','plugin'] as const;
const preferences=z.strictObject({
  types:z.array(z.enum(types)).max(types.length).refine(a=>new Set(a).size===a.length),
  sound:z.boolean(),vibrate:z.boolean(),preview:z.boolean(),
  zone:z.string().min(1).max(80).refine(zone=>{
    try{new Intl.DateTimeFormat('en',{timeZone:zone});return true;}catch{return false;}
  }),language:z.enum(['zh-CN','en'])
});
type Prefs=z.infer<typeof preferences>;
const defaults:Prefs={types:['chat','proactive','call'],sound:true,vibrate:true,preview:false,zone:'UTC',language:'zh-CN'};
const command=z.union([
  z.strictObject({action:z.enum(['state','disable','test'])}),
  z.strictObject({action:z.literal('enable'),preferences,subscription:z.unknown()}),
  z.strictObject({action:z.literal('save'),preferences})
]);
const receipt=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const workerRequest=z.union([
  z.strictObject({ticket:receipt}),
  z.strictObject({previous:receipt,subscription:z.unknown()})
]);
type Category=NotificationEvent['type']|'test';
const labels:Record<Category,[string,string]>={
  chat:['收到一条私聊消息','New private message'],
  proactive:['角色发来了新消息','A character reached out'],
  call:['收到语音来电邀请','Incoming voice call'],
  moments:['朋友圈有新互动','New Moments activity'],
  diary:['有新的日记','New diary entry'],
  calendar:['日程提醒','Calendar reminder'],
  plugin:['插件已完成调用','Plugin call completed'],
  test:['测试通知已送达','Test notification received']
};
type Sender=Awaited<ReturnType<typeof createPushSender>>;
type Cursor={generation:string;sequence:number};
type Device=Cursor&{device:string;owner:string;endpointId:string;subscription:string;preferences:string;checked:number;tested:number};
type Delivery={ticket:string;device:string;event:string;lookup:string|null;category:Category;role:string|null;preview:string|null;expires:number;attempts:number};
export type NotificationSource=(owner:string,read:(db:DatabaseSync,head:Cursor)=>void)=>void;
const hash=(s:string)=>createHash('sha256').update(s).digest('base64url');
function subscription(raw:unknown){
  let value:PushSubscriptionData;
  try{value=validatePushSubscription(raw);}catch{return fail(400,'push_invalid');}
  if(value.expirationTime!=null&&value.expirationTime<=Date.now())return fail(410,'push_expired');
  return value;
}

// Device credentials and pending deliveries are intentionally outside exportable account data.
export class NotificationHub {
  private source?:NotificationSource;
  private timer?:NodeJS.Timeout;
  private running?:Promise<void>;
  private stopped=new AbortController();
  private busy=new Set<string>();
  constructor(private db:DatabaseSync,private session:(req:FastifyRequest)=>string,private sender:Sender){
    db.exec(`CREATE TABLE IF NOT EXISTS push_devices(
      device TEXT PRIMARY KEY REFERENCES devices(digest) ON DELETE CASCADE,
      endpointId TEXT UNIQUE, subscription TEXT, preferences TEXT NOT NULL,
      generation TEXT NOT NULL, sequence INTEGER NOT NULL, checked INTEGER NOT NULL,tested INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS push_outbox(
      ticket TEXT PRIMARY KEY,device TEXT NOT NULL REFERENCES push_devices(device) ON DELETE CASCADE ON UPDATE CASCADE,
      event TEXT NOT NULL, category TEXT NOT NULL, role TEXT, preview TEXT, lookup TEXT,
      expires INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due INTEGER, UNIQUE(device,event)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS push_due ON push_outbox(due) WHERE due IS NOT NULL;
    CREATE INDEX IF NOT EXISTS push_expiry ON push_outbox(expires);`);
  }
  private transaction<T>(fn:()=>T){
    this.db.exec('BEGIN IMMEDIATE');
    try{const v=fn();this.db.exec('COMMIT');return v;}
    catch(e){this.db.exec('ROLLBACK');throw e;}
  }
  private get(device:string,now=Date.now()){
    return this.db.prepare('SELECT p.*,d.owner FROM push_devices p JOIN devices d ON p.device=d.digest WHERE p.device=? AND d.expires>? AND p.endpointId IS NOT NULL')
      .get(device,now) as Device|undefined;
  }
  renew(owner:string,prior:string,next:string,now:number){
    if(this.db.prepare('SELECT 1 FROM devices WHERE digest=? AND owner=? AND expires>?').get(prior,owner,now))this.db.prepare('UPDATE push_devices SET device=? WHERE device=?').run(next,prior);
  }
  replace(owner:string,role?:string){
    if(!role)this.db.prepare('DELETE FROM push_devices WHERE device IN (SELECT digest FROM devices WHERE owner=?)').run(owner);
    else this.db.prepare('DELETE FROM push_outbox WHERE role=? AND device IN (SELECT digest FROM devices WHERE owner=?)').run(role,owner);
  }
  private state(device:string){
    const row=this.get(device);
    const saved=row?.preferences??this.db.prepare('SELECT preferences FROM push_devices WHERE device=?').get(device)?.preferences;
    return {publicKey:this.sender.publicKey,enabled:!!row,subscriptionId:row?.endpointId,
      preferences:typeof saved==='string'?JSON.parse(saved) as Prefs:defaults};
  }
  private disable(device:string){
    this.transaction(()=>{
      this.db.prepare('DELETE FROM push_outbox WHERE device=?').run(device);
      this.db.prepare('UPDATE push_devices SET endpointId=NULL,subscription=NULL WHERE device=?').run(device);
    });
  }
  private bind(device:string,value:PushSubscriptionData,prefs:Prefs,head:Cursor,now:number){
    const endpointId=hash(value.endpoint);
    const existing=this.db.prepare('SELECT device FROM push_devices WHERE endpointId=?').get(endpointId);
    if(existing&&existing.device!==device)return fail(409,'push_invalid');
    this.db.prepare(`INSERT INTO push_devices(device,endpointId,subscription,preferences,generation,sequence,checked)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(device) DO UPDATE SET endpointId=excluded.endpointId,
      subscription=excluded.subscription,preferences=excluded.preferences,generation=excluded.generation,
      sequence=excluded.sequence,checked=excluded.checked`)
      .run(device,endpointId,JSON.stringify(value),JSON.stringify(prefs),head.generation,head.sequence,now);
  }
  async manage(req:FastifyRequest,owner:string,head:Cursor){
    const device=this.session(req);
    if(!this.db.prepare('SELECT 1 FROM devices WHERE digest=? AND owner=? AND expires>?').get(device,owner,Date.now()))
      return fail(401,'session_required');
    const parsed=command.safeParse(req.body);
    if(!parsed.success)return fail(400,'push_invalid');
    const input=parsed.data,now=Date.now();
    if(input.action==='state')return this.state(device);
    if(input.action==='disable'){
      this.disable(device);
      return this.state(device);
    }
    const row=this.get(device);
    if(input.action==='enable'){
      const value=subscription(input.subscription);
      this.transaction(()=>{
        this.db.prepare('DELETE FROM push_outbox WHERE device=?').run(device);
        this.bind(device,value,input.preferences,head,now);
      });
      return this.state(device);
    }
    if(!row)return fail(409,'push_missing');
    if(input.action==='save'){
      const prefs=input.preferences;
      this.transaction(()=>{
        this.db.prepare('UPDATE push_devices SET preferences=? WHERE device=?').run(JSON.stringify(prefs),device);
        this.db.prepare("DELETE FROM push_outbox WHERE device=? AND category!='test' AND category NOT IN (SELECT value FROM json_each(?))")
          .run(device,JSON.stringify(prefs.types));
        if(!prefs.preview)this.db.prepare('UPDATE push_outbox SET preview=NULL WHERE device=?').run(device);
      });
      return this.state(device);
    }
    if(row.tested>now-30000)return fail(429,'push_rate_limit');
    this.db.prepare('UPDATE push_devices SET tested=? WHERE device=?').run(now,device);
    const ticket=this.queue(row,{type:'test',key:randomUUID(),at:now},now);
    const status=await this.dispatch(ticket);
    if(status!=='accepted')return fail(status==='expired'?410:503,status==='expired'?'push_expired':'push_unavailable');
    return {...this.state(device),test:'accepted'};
  }
  private queue(row:Device,event:Omit<NotificationEvent,'type'>&{type:Category},now:number,generation?:string){
    const prefs=JSON.parse(row.preferences) as Prefs;
    if(event.type!=='test'&&!prefs.types.includes(event.type))return '';
    const expires=Math.min(event.at,now)+(event.type==='call'?30000:event.type==='test'?120000:3600000);
    if(!Number.isFinite(expires)||expires<=now)return '';
    const ticket=randomBytes(32).toString('base64url');
    // Never copy private conversation, diary or calendar text to the identity store.
    const lookup=generation?JSON.stringify({generation,sequence:event.sequence,at:event.at,zone:prefs.zone,now}):null;
    const preview=prefs.preview?(lookup?'':Array.from((event.preview??'').trim()).slice(0,120).join('')):null;
    const added=this.db.prepare(`INSERT OR IGNORE INTO push_outbox(ticket,device,event,category,role,preview,lookup,expires,due)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(ticket,row.device,hash(event.key),event.type,event.role??null,preview,lookup,expires,now);
    return added.changes?ticket:'';
  }
  plugin(owner:string,role:string,name:string){
    const now=Date.now(),event={type:'plugin' as const,key:randomUUID(),at:now,role,preview:name};
    for(const row of this.devices(now,owner))this.queue(row,event,now);
  }
  private devices(now:number,owner?:string){
    return this.db.prepare(`SELECT p.*,d.owner FROM push_devices p JOIN devices d ON p.device=d.digest
      WHERE p.endpointId IS NOT NULL AND d.expires>?`+(owner?' AND d.owner=?':'')).all(now,...(owner?[owner]:[])) as Device[];
  }
  // Advance a device's cursor only in the transaction that durably queued its deliveries.
  collect(source:NotificationSource,now=Date.now()){
    this.source=source;
    this.db.prepare('DELETE FROM push_outbox WHERE expires<=?').run(now);
    const byOwner=new Map<string,Device[]>();
    for(const row of this.devices(now)){
      const sub=JSON.parse(row.subscription) as PushSubscriptionData;
      if(sub.expirationTime!=null&&sub.expirationTime<=now){
        this.disable(row.device);
        continue;
      }
      if(!byOwner.has(row.owner))byOwner.set(row.owner,[]);
      byOwner.get(row.owner)!.push(row);
    }
    for(const [owner,rows] of byOwner){
      try{
        source(owner,(db,head)=>{
          for(const row of rows){
            const prefs=JSON.parse(row.preferences) as Prefs;
            const after=row.generation===head.generation?row.sequence:0;
            const through=Math.min(head.sequence,after+128);
            const events=through>after?notificationChanges(db,after,through,now):[];
            const calendarDue=Math.floor(row.checked/60000)<Math.floor(now/60000);
            if(calendarDue&&prefs.types.includes('calendar'))
              events.push(...notificationCalendar(db,prefs.zone,Math.max(row.checked,now-900000),now));
            if(!calendarDue&&row.generation===head.generation&&row.sequence===through)continue;
            this.transaction(()=>{
              for(const event of events)this.queue(row,event,now,head.generation);
              this.db.prepare('UPDATE push_devices SET generation=?,sequence=?,checked=? WHERE device=?')
                .run(head.generation,through,calendarDue?now:row.checked,row.device);
            });
          }
        });
      }catch{/* A busy or switching account is retried on the next pass. */}
    }
  }
  private async dispatch(ticket:string){
    if(this.busy.has(ticket)||this.stopped.signal.aborted)return;
    const item=this.db.prepare('SELECT * FROM push_outbox WHERE ticket=? AND due IS NOT NULL AND expires>?').get(ticket,Date.now()) as Delivery|undefined;
    if(!item)return;
    const row=this.get(item.device);
    if(!row)return;
    const current=()=>!this.stopped.signal.aborted&&this.get(item.device)?.endpointId===row.endpointId&&
      !!this.db.prepare('SELECT 1 FROM push_outbox WHERE ticket=? AND expires>? AND due IS NOT NULL').get(ticket,Date.now());
    this.busy.add(ticket);
    try{
      const ttl=Math.max(1,Math.floor((item.expires-Date.now())/1000));
      const status=await this.sender.send(JSON.parse(row.subscription),{ticket},current,
        AbortSignal.any([this.stopped.signal,AbortSignal.timeout(12000)]),ttl).catch(()=>'retry' as const);
      if(!current())return status;
      if(status==='expired')this.disable(row.device);
      else{
        const retry=status==='retry'&&item.category!=='test'&&item.attempts<4;
        const next=retry?Date.now()+Math.min(300000,5000*4**item.attempts):null;
        this.db.prepare('UPDATE push_outbox SET attempts=attempts+1,due=? WHERE ticket=?').run(next,ticket);
      }
      return status;
    }finally{this.busy.delete(ticket);}
  }
  async flush(){
    const rows=this.db.prepare('SELECT ticket FROM push_outbox WHERE due<=? AND expires>? ORDER BY due LIMIT 32').all(Date.now(),Date.now());
    const send=async()=>{while(rows.length&&!this.stopped.signal.aborted)await this.dispatch(String(rows.shift()!.ticket));};
    await Promise.all(Array.from({length:Math.min(4,rows.length)},send));
  }
  private receive(device:string,ticket:string){
    const row=this.get(device);
    if(!row)return;
    const item=this.db.prepare('SELECT * FROM push_outbox WHERE ticket=? AND device=? AND expires>? AND attempts>=0')
      .get(ticket,device,Date.now()) as Delivery|undefined;
    if(!item)return;
    const prefs=JSON.parse(row.preferences) as Prefs;
    if(item.category!=='test'&&!prefs.types.includes(item.category))return;
    this.db.prepare('UPDATE push_outbox SET attempts=-1,due=NULL,preview=NULL WHERE ticket=?').run(ticket);
    let preview=item.preview;
    if(item.lookup){
      const lookup=JSON.parse(item.lookup) as {generation:string;sequence?:number;at:number;zone:string;now:number};
      let fresh:NotificationEvent|undefined;
      // Re-read the saved object at delivery. A revoked, deleted, edited or replaced item is no longer eligible.
      try{
        this.source?.(row.owner,(db,head)=>{
          if(head.generation!==lookup.generation)return;
          const events=lookup.sequence===undefined?
            notificationCalendar(db,lookup.zone,lookup.at-1,lookup.at):
            notificationChanges(db,lookup.sequence-1,lookup.sequence,lookup.now);
          fresh=events.find(event=>hash(event.key)===item.event);
        });
      }catch{return;}
      if(!fresh)return;
      preview=item.preview===null?null:fresh.preview??null;
    }
    const english=prefs.language==='en';
    const label=labels[item.category][english?1:0];
    return {title:'Snow Phone',body:prefs.preview&&preview?label+' · '+preview:label,
      category:item.category,account:row.owner,role:item.role??undefined,sound:prefs.sound,vibrate:prefs.vibrate,tag:hash(ticket)};
  }
  register(app:FastifyInstance,origin:string,source:NotificationSource){
    app.post('/api/accounts/push/receive',{bodyLimit:8192},async(req,reply)=>{
      if(req.headers.host!==new URL(origin).host||req.headers.origin!==origin||req.headers['sec-fetch-site']==='cross-site'||
        req.headers['x-snow-push']!=='1'||!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return reply.code(403).send();
      const input=workerRequest.safeParse(req.body);
      if(!input.success)return reply.code(400).send();
      const device=this.session(req);
      if('ticket' in input.data){
        const data=this.receive(device,input.data.ticket);
        return data??reply.code(204).send();
      }
      const row=this.get(device);
      if(!row||row.endpointId!==input.data.previous)return reply.code(403).send();
      try{
        const value=subscription(input.data.subscription);
        this.bind(device,value,JSON.parse(row.preferences),row,row.checked);
        return {ok:true};
      }catch{return reply.code(400).send();}
    });
    const tick=()=>{
      if(!this.running&&!this.stopped.signal.aborted)this.running=(async()=>{
        this.collect(source);
        await this.flush();
      })().catch(()=>{/* Leave cursors and queued work for retry. */}).finally(()=>{this.running=undefined;});
    };
    this.timer=setInterval(tick,5000).unref();
    app.addHook('onReady',async()=>{tick();});
    app.addHook('preClose',async()=>{
      clearInterval(this.timer);
      this.stopped.abort();
      await this.running;
    });
  }
}

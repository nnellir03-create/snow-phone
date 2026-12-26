import {createHash,randomBytes} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {readBody,type Transport} from '../upstream.ts';
import {SenseJournal,syncInput,type Fix,day} from './sense-store.ts';
import {WeatherService} from './weather.ts';
import {fail} from '../contracts.ts';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const empty=z.strictObject({});
const codeSchema=z.strictObject({code:z.string().regex(/^[0-9A-F]{16}$/)});
const field=z.string().trim().max(80).regex(/^[^<>\p{Cc}\p{Cf}]*$/u).catch('');
const mapReply=z.object({status:z.literal('1'),regeocode:z.object({
  addressComponent:z.object({province:field,city:field,district:field,streetNumber:z.object({street:field}).optional()}),
  pois:z.array(z.object({name:field})).optional()
})});
export const deviceRoute=/^\/api\/sense\/(?:pair|sync|unpair|poll)$/;

class PlaceResolver {
  private previous?:{at:number;cell:string;place:string};
  private next=0;
  constructor(private send:Transport,private key:string|undefined){}
  private async api(path:string,params:Record<string,string>,signal:AbortSignal){
    signal.throwIfAborted();
    const url=new URL('https://restapi.amap.com/v3/'+path);
    url.search=new URLSearchParams({...params,key:this.key!}).toString();
    const res=await this.send(url,{method:'GET',headers:{Accept:'application/json'},signal});
    if(!res.ok){void res.body?.cancel().catch(()=>{});return;}
    return JSON.parse((await readBody(res,128*1024,signal)).toString('utf8'));
  }
  prune(){
    if(this.previous&&Date.now()-this.previous.at>=900000)this.previous=undefined;
  }
  async resolve(fix:Fix,signal:AbortSignal){
    if(fix.resolve===false||fix.home===true)return;
    this.prune();
    const now=Date.now(),cell=fix.latitude.toFixed(3)+','+fix.longitude.toFixed(3);
    if(this.previous?.cell===cell&&now-this.previous.at<900000)return this.previous.place;
    if(!this.key||now<this.next||fix.accuracy>250||now-fix.at>=30*60000)return fix.place;
    this.next=now+30000;
    try{
      const point=fix.longitude.toFixed(6)+','+fix.latitude.toFixed(6);
      const {locations}=z.object({status:z.literal('1'),locations:z.string().regex(/^-?[\d.]+,-?[\d.]+$/)}).parse(
        await this.api('assistant/coordinate/convert',{locations:point,coordsys:'gps'},signal));
      const {regeocode:geo}=mapReply.parse(await this.api('geocode/regeo',{location:locations,radius:'150',extensions:'all'},signal));
      signal.throwIfAborted();
      const {province,city,district,streetNumber}=geo.addressComponent;
      const area=[city||province,district,streetNumber?.street].filter(Boolean).join(' ');
      const names=geo.pois?.map(p=>p.name).filter(Boolean).slice(0,3).join(', ');
      const place=[area,names&&'Nearby: '+names].filter(Boolean).join(' · ').slice(0,180);
      if(place){this.previous={place,cell,at:now};return place}
    }catch{/* Do not log URLs, keys or coordinates. */}
    return fix.place;
  }
}

export class SenseDevice {
  readonly journal=new SenseJournal();
  private pages=new Map<AbortSignal,()=>boolean>();
  private online?:AbortController;
  private hasPage(){
    for(const valid of this.pages.values())if(valid())return true;
    return false;
  }
  watch(signal:AbortSignal,valid:()=>boolean){
    if(signal.aborted)return;
    this.pages.set(signal,valid);
    this.online??=new AbortController();
    signal.addEventListener('abort',()=>{
      this.pages.delete(signal);
      if(!this.hasPage()){this.online?.abort();this.online=undefined;}
    },{once:true});
  }
  close(){
    this.online?.abort();
    this.pages.clear();
    this.journal.close();
  }
  private readonly weather:WeatherService;
  private readonly places:PlaceResolver;
  syncing=false;
  nextSync=0;
  constructor(readonly binding:string,send:Transport,key?:string){
    this.weather=new WeatherService(send);
    this.places=new PlaceResolver(send,key);
  }
  prune(){
    this.journal.prune();
    this.places.prune();
    this.weather.prune();
  }
  async sync(input:z.infer<typeof syncInput>,active:()=>boolean){
    const {fix,liveId}=input;
    const live=liveId?this.journal.liveSignal(liveId):undefined;
    if(liveId&&!live)return fail(409,'sense_request_expired');
    const now=Date.now();
    if(input.samples.some(x=>x.at>now+60000)||fix&&fix.at>now+60000)return fail(400,'future_reading');
    let reading:number|undefined;
    for(const sample of [...input.samples].sort((a,b)=>a.at-b.at)){
      const heart=!!live&&this.journal.request?.kind==='heart'&&sample.source==='ble'&&
        sample.kind==='body'&&sample.data.heartRate!==undefined;
      const at=this.journal.add(sample,heart);
      if(heart&&at!==undefined)reading=at;
    }
    let place:string|undefined,weather;
    if(fix&&fix.at>now-day){
      // A paired phone may keep uploading after the last browser has left.
      // Store its own observation locally, without retaining coordinates for replay.
      const page=live??(this.hasPage()?this.online?.signal:undefined);
      let name=fix.home||fix.resolve===false?undefined:fix.place;
      let conditions;
      if(page&&!page.aborted){
        const signal=AbortSignal.any([page,AbortSignal.timeout(4500)]);
        [name,conditions]=await Promise.all([this.places.resolve(fix,signal),
          now-fix.at<30*60000?this.weather.context({enabled:true,location:{latitude:fix.latitude,longitude:fix.longitude}},signal).catch(()=>undefined):undefined]);
      }
      if(!active())return fail(401,'device_unpaired');
      if(live?.aborted)return {ok:true};
      // Never forward coordinate-like text or a street number from a free-text device label.
      place=name&&!/(?:[-+]?\d{1,3}\.\d+\s*[,， ]\s*[-+]?\d{1,3}\.\d+|\d+\s*(?:号|室|栋|单元)|^\d+\s+\p{L})/u.test(name)?name:undefined;
      if(place||fix.moving!==undefined||fix.home!==undefined){
        const at=this.journal.add({kind:'location',at:fix.at,source:'phone',data:{
          ...(place?{place}:{}),...(fix.home===undefined?{}:{home:fix.home}),
          ...(fix.moving===undefined?{}:{moving:fix.moving}),accuracyMeters:Math.round(fix.accuracy)}});
        if((place||fix.home!==undefined)&&live&&this.journal.request?.kind==='location')reading=at;
      }
      if(conditions){
        const {temperatureC,condition,precipitationProbabilityPercent,retrievedAt}=conditions;
        weather={...(temperatureC==null?{}:{temperatureC}),condition:condition??'Unknown',...(precipitationProbabilityPercent==null?{}:{precipitationProbabilityPercent})};
        this.journal.add({kind:'weather',source:'open-meteo',at:Date.parse(retrievedAt),data:weather});
      }
    }
    if(live)this.journal.complete(liveId,reading);
    return {ok:true,place,weather,request:this.journal.request};
  }
}

// The companion is a write-only client with a separate, revocable credential.
// It cannot authenticate to account, archive, model or browser endpoints.
export class SenseHub {
  private pending=new Map<string,{owner:string;session:string;until:number}>();
  private devices=new Map<string,SenseDevice>();
  private window=0;
  private attempts=0;
  constructor(private db:DatabaseSync,private session:(req:FastifyRequest)=>string,
    private transport:Transport,private mapKey?:string){
    db.exec(`CREATE TABLE IF NOT EXISTS sense_devices(
      owner TEXT PRIMARY KEY REFERENCES accounts(id), session TEXT NOT NULL REFERENCES devices(digest) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE) STRICT`);
  }
  // Rotate the paired browser session inside the login transaction. Unused
  // pairing codes remain tied to the old session and cannot be redeemed.
  renewSession(owner:string,prior:string,next:string,now:number){
    this.db.prepare(`UPDATE sense_devices SET session=? WHERE owner=? AND session=?
      AND EXISTS (SELECT 1 FROM devices WHERE digest=? AND owner=? AND expires>?)`)
      .run(next,owner,prior,prior,owner,now);
  }
  private token(owner:string){
    return this.db.prepare('SELECT token FROM sense_devices b JOIN devices d ON d.digest=b.session AND d.owner=b.owner WHERE b.owner=? AND d.expires>?').get(owner,Date.now())?.token as string|undefined;
  }
  peek(owner:string){
    const current=this.devices.get(owner);
    if(current&&current.binding===this.token(owner))return current;
  }
  find(owner:string){
    const hash=this.token(owner);
    const old=this.devices.get(owner);
    if(old&&old.binding!==hash){old.close();this.devices.delete(owner)}
    if(!hash)return;
    if(!this.devices.has(owner))this.devices.set(owner,new SenseDevice(hash,this.transport,this.mapKey));
    return this.devices.get(owner)!;
  }
  revoke(owner:string){
    for(const [code,p] of this.pending)if(p.owner===owner)this.pending.delete(code);
    this.db.prepare('DELETE FROM sense_devices WHERE owner=?').run(owner);
    this.find(owner);
  }
  manage(owner:string,op:string,req:FastifyRequest){
    const session=this.session(req);
    if(!this.db.prepare('SELECT 1 FROM devices WHERE owner=? AND digest=? AND expires>?').get(owner,session,Date.now()))return fail(403,'account_required');
    if(op==='unpair')this.revoke(owner);
    if(op==='pairing'){
      for(const [code,p] of this.pending)if(p.owner===owner)this.pending.delete(code);
      const code=randomBytes(8).toString('hex').toUpperCase(),until=Date.now()+5*60_000;
      this.pending.set(digest(code),{session,owner,until});
      return {code,until};
    }
    const device=this.find(owner);
    if(op==='summary')return {paired:!!device,...(device?.journal??new SenseJournal()).summary()};
    return {paired:!!device,...device?.journal.status()};
  }
  register(app:FastifyInstance,origin:string){
    const cleanup=setInterval(()=>{
      for(const [code,p] of this.pending)if(p.until<=Date.now())this.pending.delete(code);
      for(const id of this.devices.keys())this.find(id)?.prune();
    },60000).unref();
    app.addHook('onClose',async()=>{clearInterval(cleanup);for(const d of this.devices.values())d.close()});
    app.post('/api/sense/:action',{bodyLimit:32768},async(req,reply)=>{
      const deny=(status:number)=>reply.code(status).send({ok:false});
      if(!deviceRoute.test(req.url)||req.headers.origin!==origin||req.headers.host!==new URL(origin).host||
         req.headers.cookie||req.headers['sec-fetch-site']||!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return deny(403);
      const {action}=req.params as {action:string};
      if(action==='pair'){
        if(Date.now()-this.window>60000){this.window=Date.now();this.attempts=0}
        if(++this.attempts>120)return deny(429);
        const parsed=codeSchema.safeParse(req.body);
        if(!parsed.success)return deny(400);
        const h=digest(parsed.data.code),p=this.pending.get(h);
        if(!p||p.until<=Date.now()||!this.db.prepare('SELECT 1 FROM devices WHERE digest=? AND owner=? AND expires>?').get(p.session,p.owner,Date.now()))return deny(401);
        const token=randomBytes(32).toString('base64url');
        this.pending.delete(h);
        this.db.prepare('INSERT OR REPLACE INTO sense_devices(owner,session,token) VALUES (?,?,?)').run(p.owner,p.session,digest(token));
        this.find(p.owner);
        return {token,ok:true};
      }
      const raw=req.headers['x-sp-sense'];
      if(typeof raw!=='string'||!/^[\w-]{43}$/.test(raw))return deny(401);
      const owner=this.db.prepare('SELECT owner FROM sense_devices WHERE token=?').get(digest(raw))?.owner as string|undefined;
      const device=owner&&this.find(owner);
      if(!device||!owner)return deny(401);
      const active=()=>this.find(owner)===device;
      if(action==='sync'){
        const parsed=syncInput.safeParse(req.body);
        if(!parsed.success)return deny(400);
        if(parsed.data.liveId&&parsed.data.liveId!==device.journal.request?.id)return deny(409);
        if(device.syncing||!parsed.data.liveId&&device.nextSync>Date.now())return deny(429);
        device.nextSync=Date.now()+1000;
        device.syncing=true;
        try{return await device.sync(parsed.data,active)}
        catch{return deny(400)}
        finally{device.syncing=false}
      }
      if(!empty.safeParse(req.body).success)return deny(400);
      if(action==='unpair'){this.revoke(owner);return {ok:true}}
      const abort=new AbortController();
      reply.raw.once('close',()=>abort.abort());
      try{
        const request=await device.journal.poll(abort.signal);
        return active()?{ok:true,request}:deny(401);
      }catch{return deny(409)}
    });
  }
}

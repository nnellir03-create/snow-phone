import {createHash,randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {z} from 'zod';
import type {FastifyInstance} from 'fastify';
import type {LocalAccess} from '../security.ts';
import {fail,parse} from '../contracts.ts';
import {validId} from './conversation-import.ts';
import type {ProfileRepository} from './profile-repository.ts';
import {defaultConfig,defaultRules,defaultTones,configSchema,gameActionSchema,play,resolveDrink,
  publicGame,sober,stage,type AmberConfig,type AmberGame} from './amber-engine.ts';

export interface AmberSnapshot {
  context:unknown;
  canInvite:boolean;
  history?:{role:'user'|'assistant';text:string}[];
  event?:'drink'|'game'|'invite'|'say';
  current():boolean;
  invite():unknown;
  settle(choice:'drink'|'decline'|'accept'|'react',bubbles?:string[]):unknown;
}

export interface AmberModel {
  gameSnapshot?(role:string,sessionId:string,eventId:string,turnId:string,text:string):AmberSnapshot|undefined;
  snapshot(role:string,turnId:string,source:'private'|'proactive',eventId?:string,turnSource?:string,text?:string):AmberSnapshot|undefined;
}

const roleId=z.string().refine(validId);
const action=z.union([
  z.strictObject({type:z.literal('read')}),
  z.strictObject({type:z.literal('say'),text:z.string().max(16000).refine(s=>!!s.trim()),turnId:z.uuid()}),
  z.strictObject({type:z.literal('cancel'),eventId:z.uuid()}),
  z.strictObject({type:z.literal('start')}),z.strictObject({type:z.literal('end')}),
  z.strictObject({type:z.literal('accept'),inviteId:z.uuid()}),
  z.strictObject({type:z.literal('decline'),inviteId:z.uuid()}),
  z.strictObject({type:z.literal('configure'),scope:z.enum(['role','default']),patch:z.record(z.string(),z.unknown())}),
  gameActionSchema
]);
const command=z.strictObject({role:roleId,action,version:z.string().max(64).optional(),operationId:z.uuid().optional()});
type State={game:AmberGame; active?:string; invitation?:string; pending?:string};
type Card={id:string;roleId:string;at:number;sessionId?:string;type:string;title:string;text:string;
  author?:'user'|'char';bar?:string;subtitle?:string;startedAt?:number;drinks?:number;interactions?:number;
  respond?:boolean;settled?:boolean;status?:string;level?:number;turnId?:string;source?:string;origin?:string};
type Session={id:string;started:number;ended:number|null;initial:number;final:number|null;first_ordinal:number;last_ordinal:number|null};
const conflict=()=>fail(409,'amber_stale');
const json=JSON.stringify;
const expiredInvitation=120000;
// The previous reader uses inclusive message ordinals. An empty high range also
// prevents it from pulling private conversations into a new table on rollback.
const independentStart=Number.MAX_SAFE_INTEGER;

export class AmberService implements AmberModel {
  private readonly db:DatabaseSync;
  private readonly repo:ProfileRepository;
  private readonly clock:()=>number;
  constructor(repo:ProfileRepository,clock=Date.now){
    this.repo=repo;
    this.db=repo.enableAmber();
    // Freeze a pre-upgrade open table once. Later private messages are outside its archive.
    repo.transaction(()=>this.db.prepare(`UPDATE amber_sessions SET last_ordinal=(
      SELECT coalesce(max(ordinal),-1) FROM messages WHERE role_id=amber_sessions.role
    ) WHERE ended IS NULL AND first_ordinal>=0 AND last_ordinal IS NULL`).run());
    this.clock=clock;
  }
  private state(role:string){
    const row=this.db.prepare('SELECT version,payload FROM amber_state WHERE role=?').get(role);
    const state:State=row?JSON.parse(String(row.payload)):{game:{level:0,at:this.clock()}};
    return {state,version:Number(row?.version??0)};
  }
  private save(role:string,state:State){
    this.db.prepare(`INSERT INTO amber_state VALUES(?,1,?) ON CONFLICT(role)
      DO UPDATE SET version=version+1,payload=excluded.payload`).run(role,json(state));
  }
  private settings(role:string){
    const read=(id:string)=>{
      const row=this.db.prepare('SELECT * FROM amber_settings WHERE role=?').get(id);
      return {patch:(row?JSON.parse(String(row.payload)):{}) as Partial<AmberConfig>,version:Number(row?.version??0)};
    };
    // Empty role is reserved for this account's shared defaults.
    const base=read(''),local=read(role),defaults={...defaultConfig,...base.patch};
    return {config:{...defaults,...local.patch},defaults,base,local};
  }
  private version(role:string,includeGame=true){
    const {base,local}=this.settings(role);
    return [includeGame?this.state(role).version:0,base.version,local.version].join('.');
  }
  private configure(role:string,scope:'role'|'default',patch:Record<string,unknown>){
    const {base,local}=this.settings(role);
    const next:Record<string,unknown>={...(scope==='role'?local:base).patch};
    for(const [key,value] of Object.entries(patch)){
      if(!Object.hasOwn(defaultConfig,key))return fail(400,'invalid_request');
      if(value===null)delete next[key];
      else next[key]=value;
    }
    const full=parse(configSchema,{...defaultConfig,...next});
    const changed=Object.fromEntries(Object.entries(full).filter(([key])=>Object.hasOwn(next,key)));
    this.db.prepare(`INSERT INTO amber_settings VALUES(?,1,?) ON CONFLICT(role)
      DO UPDATE SET version=version+1,payload=excluded.payload`).run(scope==='role'?role:'',json(changed));
  }
  private card(role:string,id?:string):Card|undefined{
    const row=id&&this.db.prepare('SELECT payload FROM amber_events WHERE role=? AND id=?').get(role,id);
    return row?JSON.parse(String(row.payload)):undefined;
  }
  private put(card:Card){
    this.db.prepare(`INSERT INTO amber_events VALUES(?,?,?,?,?) ON CONFLICT(id)
      DO UPDATE SET session_id=excluded.session_id,payload=excluded.payload WHERE role=excluded.role`)
      .run(card.id,card.roleId,card.sessionId??null,card.at,json(card));
    return card;
  }
  private invitation(role:string,state:State,visible=false){
    const card=this.card(role,state.invitation);
    if(!card||card.status!=='pending')return;
    const row=this.db.prepare(`SELECT id,deleted,turn_id,json_extract(payload,'$.revoked') AS revoked
      FROM messages WHERE role_id=? AND author='char' AND json_extract(payload,'$.amberCard.id')=?`).get(role,card.id);
    // Between generation and confirmed chat persistence suppress concurrent offers, but never allow acceptance.
    if(!row)return !visible&&this.clock()-card.at<expiredInvitation?card:undefined;
    if(row.deleted||row.revoked)return;
    if(card.origin==='proactive')return row.id===card.turnId?card:undefined;
    if(row.turn_id!==card.turnId||!this.db.prepare(`SELECT 1 FROM messages WHERE role_id=? AND id=? AND turn_id=?
        AND author='user' AND deleted=0 AND coalesce(json_extract(payload,'$.revoked'),0)=0`)
      .get(role,card.source!,card.turnId!))return;
    return card;
  }
  private view(role:string,card?:Card){
    const {state}=this.state(role),{config,defaults,local}=this.settings(role);
    const sessions=this.db.prepare('SELECT * FROM amber_sessions WHERE role=? ORDER BY started DESC,rowid DESC').all(role) as Session[];
    const timeline=new Map<string,Card[]>(),invitations:Card[]=[];
    const invite=this.invitation(role,state,true);
    for(const row of this.db.prepare('SELECT payload FROM amber_events WHERE role=? ORDER BY at,rowid').iterate(role)){
      const event:Card=JSON.parse(String(row.payload));
      if(event.type==='invite'){
        if(event.status==='pending'&&event.id!==invite?.id)event.status='withdrawn';
        invitations.push(event);
      }else if(event.sessionId){
        if(!timeline.has(event.sessionId))timeline.set(event.sessionId,[]);
        timeline.get(event.sessionId)!.push(event);
      }
    }
    // Use persisted message order, not user-editable timestamps, to delimit each session.
    const ranges=sessions.filter(s=>s.first_ordinal!==independentStart&&s.last_ordinal!==null).reverse(),ids=new Map<string,string[]>();
    let i=0;
    if(ranges.length)for(const row of this.db.prepare(`SELECT id,ordinal FROM messages WHERE role_id=? AND deleted=0
        AND ordinal>=? ORDER BY ordinal,bubble,id`).iterate(role,ranges[0].first_ordinal)){
      while(i<ranges.length&&ranges[i].last_ordinal!==null&&Number(row.ordinal)>ranges[i].last_ordinal!)i++;
      if(!ranges[i])break;
      if(Number(row.ordinal)<ranges[i].first_ordinal)continue;
      const key=ranges[i].id;
      if(!ids.has(key))ids.set(key,[]);
      ids.get(key)!.push(String(row.id));
    }
    const rows=sessions.map(s=>({id:s.id,startedAt:s.started,endedAt:s.ended,levelStart:s.initial,levelEnd:s.final,
      events:timeline.get(s.id)??[],messageIds:ids.get(s.id)??[]}));
    const active=rows.find(s=>s.id===state.active);
    return {version:this.version(role),config,defaults,overrides:local.patch,game:publicGame(state.game,this.clock()),
      active,events:active?.events??[],history:rows.filter(s=>s.endedAt!==null),invitations,invite,card};
  }
  execute(raw:unknown){
    const {role,version,operationId,action:a}=parse(command,raw);
    return this.repo.transaction(()=>{
      if(!this.repo.get('char',role))return fail(404,'business_role_missing');
      if(a.type==='read')return this.view(role);
      if(!operationId||!version)return fail(400,'invalid_request');
      const digest=createHash('sha256').update(json([role,version,a])).digest('hex');
      const receipt=this.db.prepare('SELECT * FROM amber_operations WHERE id=?').get(operationId);
      if(receipt){
        if(receipt.digest!==digest||receipt.role!==role)return conflict();
        return this.view(role,receipt.card_id?this.card(role,String(receipt.card_id)):undefined);
      }
      if(this.version(role)!==version||this.db.prepare('SELECT 1 FROM amber_events WHERE id=?').get(operationId))return conflict();
      const {state}=this.state(role),now=this.clock(),game=state.game;
      const level=()=>sober(game.level,game.at,now);
      const event=(type:string,title:string,text:string,extra:Partial<Card>={})=>this.put({
        id:operationId,roleId:role,sessionId:state.active,type,title,text,at:now,level:level(),...extra});
      let card:Card|undefined;
      if(a.type==='configure'){
        this.configure(role,a.scope,a.patch);
      }else if(a.type==='accept'||a.type==='decline'||a.type==='start'){
        const invitation=this.invitation(role,state,true);
        if(a.type!=='start'&&(!invitation||invitation.id!==a.inviteId))return conflict();
        if(!state.active&&a.type!=='decline'){
          state.active=randomUUID();
          this.db.prepare('INSERT INTO amber_sessions VALUES(?,?,?,NULL,?,NULL,?,-1)')
            .run(state.active,role,now,level(),independentStart);
          card=event('start','一起喝一杯','今晚的酒局开始了。');
        }
        if(invitation)this.put({...invitation,status:a.type==='decline'?'declined':'accepted',sessionId:state.active});
        delete state.invitation;
        this.save(role,state);
      }else{
        if(!state.active)return conflict();
        if(a.type==='cancel'){
          const order=this.card(role,a.eventId);
          if(state.pending!==a.eventId||!order||order.sessionId!==state.active)return conflict();
          this.put({...order,status:'cancelled',settled:true});
          delete game.pending;
          delete state.pending;
        }else if(a.type==='end'){
          if(state.pending){
            const order=this.card(role,state.pending);
            if(order)this.put({...order,status:'cancelled',settled:true});
            delete game.pending;
            delete state.pending;
          }
          const {bar,subtitle}=this.settings(role).config;
          const summary=this.db.prepare(`SELECT s.started,
            count(*) FILTER (WHERE json_extract(e.payload,'$.type')='drink') AS drinks,
            count(*) FILTER (WHERE json_extract(e.payload,'$.respond')=1) AS interactions
            FROM amber_sessions s LEFT JOIN amber_events e ON e.session_id=s.id AND e.role=s.role
            WHERE s.role=? AND s.id=? GROUP BY s.id`).get(role,state.active)!;
          card=event('end','今晚打烊','查看当晚回顾',{bar,subtitle,startedAt:Number(summary.started),
            drinks:Number(summary.drinks),interactions:Number(summary.interactions)});
          this.db.prepare('UPDATE amber_sessions SET ended=?,final=? WHERE role=? AND id=?')
            .run(now,level(),role,state.active);
          delete state.active;
        }else if(a.type==='say'){
          if(state.pending||this.db.prepare(`SELECT 1 FROM amber_events WHERE role=? AND
            json_extract(payload,'$.turnId')=?`).get(role,a.turnId))return conflict();
          card=event('say','',a.text,{author:'user',turnId:a.turnId,respond:true});
        }else{
          if(state.pending)return conflict();
          const {config}=this.settings(role);
          let result;
          try{result=play(game,config,a,now);}
          catch(e){if(e instanceof Error&&/^amber_/.test(e.message))return fail(409,e.message);throw e;}
          const respond=!['flight','abandon'].includes(a.type);
          card=event(result.type,result.title,result.text,{...result,respond,...(respond?{turnId:randomUUID()}:{})});
          if(a.type==='serve')state.pending=card.id;
        }
        this.save(role,state);
      }
      this.db.prepare('INSERT INTO amber_operations VALUES(?,?,?,?)').run(operationId,role,digest,card?.id??null);
      return this.view(role,card);
    });
  }
  private atmosphere(role:string,state:State,game:boolean){
    const {config}=this.settings(role),level=sober(state.game.level,state.game.at,this.clock());
    const rank=stage(level),toneKey=('tone'+rank) as keyof AmberConfig;
    const tone=config[toneKey]===defaultConfig[toneKey]?defaultTones[rank]:config[toneKey];
    const rules=config.rules===defaultConfig.rules?defaultRules:config.rules;
    return {bar:config.bar,active:!!state.active,level:Number(level.toFixed(2)),stage:rank,
      ...(game||level>=1?{tone}:{}),...(game?{rules}:{})};
  }

  gameSnapshot(role:string,sessionId:string,eventId:string,turnId:string,text:string):AmberSnapshot|undefined{
    const profile=this.repo.get('char',role),{state}=this.state(role);
    if(!profile||!sessionId||state.active!==sessionId)return;
    const card=this.card(role,eventId);
    if(!card||card.sessionId!==sessionId||!card.respond||card.settled||card.turnId!==turnId||card.text!==text||
      (card.type==='serve'&&state.pending!==eventId))return;
    const latest=this.db.prepare(`SELECT id FROM amber_events WHERE role=? AND session_id=?
      AND json_extract(payload,'$.respond')=1 ORDER BY rowid DESC LIMIT 1`).get(role,sessionId);
    if(latest?.id!==eventId)return;
    const version=this.version(role);
    const current=()=>{
      if(this.repo.get('char',role)?.revision!==profile.revision||this.version(role)!==version||
        this.state(role).state.active!==sessionId)return false;
      const saved=this.card(role,eventId);
      return !!saved&&!saved.settled&&saved.sessionId===sessionId&&saved.turnId===turnId;
    };
    const history=this.db.prepare(`SELECT payload FROM amber_events WHERE role=? AND session_id=? AND id<>?
      AND json_extract(payload,'$.type') IN ('say','reply') ORDER BY rowid DESC LIMIT 100`)
      .all(role,sessionId,eventId).reverse().map(row=>{
        const e:Card=JSON.parse(String(row.payload));
        return {role:e.type==='say'?'user' as const:'assistant' as const,text:e.text};
      });
    // Only public results enter the model context. Never serialize the private deck or chat archive.
    const recentEvents=this.db.prepare(`SELECT payload FROM amber_events WHERE role=? AND session_id=? AND id<>?
      AND json_extract(payload,'$.type') NOT IN ('say','reply','invite') ORDER BY rowid DESC LIMIT 6`)
      .all(role,sessionId,eventId).reverse().map(row=>{
        const e=JSON.parse(String(row.payload));
        return {type:e.type,result:e.text,level:e.level,drink:e.drink?.name,task:e.task,player:e.player,character:e.role};
      });
    const context={...this.atmosphere(role,state,true),recentEvents,
      ...(card.type==='say'?{}:{currentEvent:{type:card.type,title:card.title,result:card.text}})};
    return {canInvite:false,context,current,history,
      event:card.type==='serve'?'drink':card.type==='say'?'say':'game',invite:()=>undefined,
      settle:(choice,bubbles)=>this.repo.transaction(()=>{
        if(!current()||!Array.isArray(bubbles)||!bubbles.length||bubbles.length>100||
          bubbles.some(s=>typeof s!=='string'||!s.trim()||s.length>16000))return conflict();
        const fresh=this.state(role).state,at=this.clock();
        let update:Card={...card,settled:true};
        if(card.type==='serve'){
          if(choice!=='drink'&&choice!=='decline')return conflict();
          const result=resolveDrink(fresh.game,choice==='drink',at);
          update={...update,...result,level:sober(fresh.game.level,fresh.game.at,at)};
          delete fresh.pending;
        }else if(choice!=='react')return conflict();
        this.put(update);
        for(const line of bubbles)this.put({id:randomUUID(),roleId:role,sessionId,type:'reply',author:'char',
          source:eventId,turnId,at,title:'',text:line});
        this.save(role,fresh);
        return update;
      })};
  }

  snapshot(role:string,turnId:string,source:'private'|'proactive',eventId?:string,turnSource?:string,text?:string):AmberSnapshot|undefined{
    if(eventId)return;
    // A running chat polls this proof. Read live revisions without materializing
    // the character, both settings payloads and a second copy of game state.
    const proof=this.db.prepare(`SELECT p.revision,
      coalesce((SELECT version FROM amber_settings WHERE role=''),0) AS shared,
      coalesce((SELECT version FROM amber_settings WHERE role=p.id),0) AS local,
      coalesce((SELECT version FROM amber_state WHERE role=p.id),0) AS game
      FROM profiles p WHERE p.kind='char' AND p.id=?`);
    const initial=proof.get(role);
    if(!initial)return;
    const latest=this.db.prepare(`SELECT id,turn_id,payload,source_ordinal FROM messages WHERE role_id=? AND author='user'
      AND deleted=0 ORDER BY ordinal DESC,bubble DESC,id DESC LIMIT 1`);
    const validSource=()=>{
      if(source==='proactive')return true;
      const row=latest.get(role);
      if(!row||row.id!==turnSource||row.turn_id!==turnId||row.source_ordinal!==null)return false;
      const message=JSON.parse(String(row.payload));
      return !message.revoked&&message.text===text&&message.kind!=='amber';
    };
    if(!validSource())return;
    const {state}=this.state(role),active=state.active;
    const offer=this.invitation(role,state);
    // A private reply cannot invite during an open session. Its authority does not depend
    // on each independent game turn, but the same session and settings must still be in force.
    const trackGame=source!=='private'||!active||!!offer;
    const current=()=>{
      const now=proof.get(role);
      if(!now||now.revision!==initial.revision||now.shared!==initial.shared||now.local!==initial.local||
          trackGame&&now.game!==initial.game||!validSource())return false;
      const changed=this.state(role).state;
      return changed.active===active&&this.invitation(role,changed)?.id===offer?.id;
    };
    const canInvite=!active&&!offer;
    return {canInvite,context:this.atmosphere(role,state,false),current,
      invite:()=>this.repo.transaction(()=>{
        if(!canInvite||!current())return;
        const fresh=this.state(role).state;
        fresh.invitation=randomUUID();
        this.save(role,fresh);
        return this.put({id:fresh.invitation,roleId:role,at:this.clock(),type:'invite',title:'一起喝一杯',
          text:'今晚，要一起去吧台坐坐吗？',status:'pending',turnId,origin:source,source:turnSource});
      }),
      settle:()=>conflict()};
  }
}

export function registerAmber(app:FastifyInstance,access:LocalAccess,repo:ProfileRepository){
  const amber=new AmberService(repo);
  app.post('/api/v1/business/amber',{bodyLimit:4*1024*1024},req=>{
    access.authorize(req);
    return amber.execute(req.body);
  });
  return amber;
}

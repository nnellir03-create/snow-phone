import {createHash} from 'node:crypto';
import type {AppChange} from '../core/agent-runtime.ts';

type Delta={entity:string;prior:string|null;after:string|null};
type Cursor={turn?:string;start:number;ready:boolean;pending:Map<AppChange,number>};
const scopes:Record<AppChange,string>={
  calendar:'calendar.read',garden:'garden.read',activity:'character.schedule.read',diary:'character.schedule.read',
  reading:'book.annotate',moments:'moments.publish',notes:'notes.read',music:'music.control',
  shopping:'shopping.order',takeout:'takeout.order'
};
const sources=new Set(['role_app_grants','messages','calendar_events','app_records','role_schedules','role_diaries',
  'reading_states','moments','orders','notes','shared_playlists']);
// JSON-valued columns can already be decoded in older SQLite trigger images.
const decoded=(value:unknown)=>typeof value==='string'?JSON.parse(value):value;
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
export const turnDigest=(role:string,turn:string)=>hash(JSON.stringify([role,turn]));
export const observation=(attempt:string,keys:readonly AppChange[])=>'observed:'+hash(attempt)+':'+keys.join(',');

// Project the account's existing commit stream once, alongside the page cursor.
// Keep only identifiers and sequence numbers. No content, tool arguments or new writes.
export class RoleChanges {
  private roles=new Map<string,Cursor>();
  private revoked=new Map<string,number>();
  private delivered=new Map<string,Map<string,Set<string>>>();
  revokedAt(role:string){return this.revoked.get(role)??0;}
  read(role:string,grants:ReadonlySet<string>,turn?:string){
    const cursor=this.roles.get(role);
    if(!cursor?.ready||turn!==undefined&&cursor.turn!==turn)return [];
    return [...cursor.pending].filter(([key,at])=>(!cursor.turn||at<=cursor.start)&&grants.has(scopes[key])).map(([key])=>key);
  }
  observe(batch:Delta[],sequence:number){
    // An imported archive is a baseline, never a set of fresh app events.
    if(batch.some(change=>change.entity==='imports')){this.roles.clear();this.delivered.clear();return;}
    for(const {entity,prior,after} of batch){
      if(entity==='operations'){
        if(!after?.startsWith('["role:')||!after.includes(':observed:'))continue;
        const [id,digest,result]=decoded(after);
        if(result!=='{"dispatched":true}'||!id.startsWith('role:'+digest+':observed:'))continue;
        const [,,,attempt,keys]=id.split(':');
        if(!attempt||!keys)continue;
        const attempts=this.delivered.get(digest)??new Map();
        attempts.set(attempt,new Set(keys.split(',')));
        this.delivered.set(digest,attempts);
        continue;
      }
      if(!sources.has(entity)||!after&&entity!=='role_app_grants')continue;
      // Recovery images follow the stored (non-generated) columns of each table.
      const row=decoded(after??prior);
      if(!Array.isArray(row))continue;
      if(entity==='role_app_grants'){
        const [role,scope]=row,pending=this.roles.get(role)?.pending;
        if(!after)this.revoked.set(role,sequence);
        if(pending)for(const key of pending.keys())if(scopes[key]===scope)pending.delete(key);
        continue;
      }
      if(entity==='messages'){
        const [,role,,,,,deleted,replaced,,author,turn,attempt,imported]=row;
        if(deleted||replaced||imported!==null||!turn)continue;
        const previous=prior&&decoded(prior);
        if(previous&&previous[11]===attempt&&previous[10]===turn)continue;
        const cursor=this.roles.get(role);
        if(author==='user'){
          if(cursor?.turn&&this.delivered.size)this.delivered.delete(turnDigest(role,cursor.turn));
          if(cursor){cursor.turn=turn;cursor.start=sequence;}
          else this.roles.set(role,{turn,start:sequence,ready:false,pending:new Map()});
        }else if(author==='char'&&attempt&&cursor&&cursor.turn===turn){
          // Only the saved attempt can acknowledge names it actually received.
          // Newer changes in the same app stay pending for the next turn.
          if(this.delivered.size){
            const digest=turnDigest(role,turn),seen=this.delivered.get(digest)?.get(hash(attempt));
            for(const [key,at] of cursor.pending)if(at<=cursor.start&&seen?.has(key))cursor.pending.delete(key);
            this.delivered.delete(digest);
          }
          cursor.ready=true;
          cursor.turn=undefined;
        }
        continue;
      }
      const role=entity==='reading_states'?row[2]:row[1];
      if(entity==='notes'){
        const note=decoded(row[6]);
        if(note?.authorRole&&['chat','idle'].includes(note.source)&&(!role||role===note.authorRole))
          this.roles.get(note.authorRole)?.pending.set('notes',sequence);
        continue;
      }
      const cursor=this.roles.get(role);
      if(!cursor)continue;
      let key:AppChange|undefined;
      if(entity==='calendar_events'&&row[0]!=='anniversary')key='calendar';
      if(entity==='role_schedules')key='activity';
      if(entity==='role_diaries')key='diary';
      if(entity==='moments')key='moments';
      if(entity==='reading_states')key='reading';
      if(entity==='shared_playlists'&&row[0]==='shared:'+role)key='music';
      if(entity==='app_records'&&row[8]==='couple'&&row[0]===role){
        const next=decoded(row[7]),previous=prior&&decoded(decoded(prior)?.[7]);
        if(next?.acceptedAt&&JSON.stringify(next.garden)!==JSON.stringify(previous?.garden))key='garden';
      }
      if(entity==='orders'){
        const order=decoded(row[6]),domain=row[7];
        if(order?.roleId!==role||order.role&&order.role!==role)continue;
        const sent=order.payment==='character'&&order.recipientId==='user';
        if(domain==='takeout'&&(sent||['self','proxy'].includes(order.payment)))key='takeout';
        if(domain==='shopping'&&(sent||order.recipientId==='char:'+role))key='shopping';
      }
      if(key)cursor.pending.set(key,sequence);
    }
  }
}

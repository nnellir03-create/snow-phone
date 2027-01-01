import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {LocalAccess} from '../security.ts';
import {registerConversationRoutes} from './conversation-routes.ts';
import {chatZone} from './chat-spark.ts';
import {registerLifeRoutes} from './life-routes.ts';
import {registerSocialRoutes} from './social-routes.ts';
import type {BrowserToolBridge} from '../core/browser-tool-bridge.ts';
import type {AppToolPolicy} from '../core/app-tool-policy.ts';
import {registerAppsRoutes} from './apps-routes.ts';
import {registerLibraryRoutes} from './library-routes.ts';
import {fail,parse,turnId} from '../contracts.ts';
import {randomInt,randomUUID} from 'node:crypto';
import {appToolReference,declinesTrail,trailInvitation} from '../core/app-tool-policy.ts';
import {ProfileRepository} from './profile-repository.ts';
import {id,revision,payload} from './route-fields.ts';
import {ProfileService,type ImportScope} from './profile-service.ts';

const write=z.strictObject({expectedRevision:revision,operationId:z.uuid(),
  profile:payload});
const roleWrite=write.extend({id});

export function registerBusinessProfiles(app:FastifyInstance,access:LocalAccess,repo:ProfileRepository,policy:AppToolPolicy,bridge:BrowserToolBridge){
  const prefix='/api/v1/business';
  const service=new ProfileService(repo);
  app.get(prefix+'/chat-sparks',req=>{
    access.authorize(req);
    const {zone}=parse(z.strictObject({zone:chatZone}),req.query);
    return repo.chatSparks(zone);
  });
  app.get(prefix+'/page-updates',req=>{
    access.authorize(req);
    const {since}=parse(z.strictObject({since:z.coerce.number().int().nonnegative()}),req.query);
    return {update:repo.pageUpdatesSince(since)};
  });
  app.get(prefix+'/inspection-page',req=>{
    access.authorize(req);
    return {apps:repo.apps.inspection(),reels:repo.social.reels()};
  });
  app.get(prefix+'/desktop-role',req=>{
    access.authorize(req);
    const {role}=parse(z.strictObject({role:id}),req.query);
    const details=repo.life.read(role,'all',true);
    const messages=repo.conversations.list(role,12,undefined,true);
    return {details,messages,hasCalls:repo.conversations.hasCalls(role)};
  });
  registerConversationRoutes(app,access,repo.conversations);
  registerLifeRoutes(app,access,repo.life);
  if(policy.privateOwner)registerStarTrail(app,access,repo,policy);
  registerSocialRoutes(app,access,repo.social,bridge);
  registerAppsRoutes(app,access,repo.apps);
  if(repo.library)registerLibraryRoutes(app,access,repo.library);
  app.addHook('onClose',async()=>repo.close());
  app.get(prefix+'/profiles',req=>{access.authorize(req);return service.read();});
  function registerImport(scope:ImportScope,limit=48){
    const path=scope==='profiles'?'/import':'/'+scope+'-import';
    app.post(prefix+path,{bodyLimit:limit*1024*1024},req=>{
      access.authorize(req);
      return service.import(req.body,()=>access.authorize(req),scope);
    });
  }
  registerImport('profiles');
  registerImport('conversation');
  registerImport('character-life');
  registerImport('social');
  if(repo.library)registerImport('library',64);
  registerImport('apps',64);
  app.put(prefix+'/user',{bodyLimit:8*1024*1024},req=>{
    access.authorize(req);
    const body=parse(write,req.body);
    return service.save('user','user',body.expectedRevision,body.profile,body.operationId);
  });
  app.put(prefix+'/roles',{bodyLimit:8*1024*1024},req=>{
    access.authorize(req);
    const {id,expectedRevision,profile,operationId}=parse(roleWrite,req.body);
    return service.save('char',id,expectedRevision,profile,operationId);
  });
}

// Star Trail is a private, role-bound game. Only authenticated user choices advance a turn.
const common={reference:appToolReference};
const trailVersion={...common,id:z.uuid(),version:z.int().min(0).max(8)};
const trailRequest=z.discriminatedUnion('action',[
  z.strictObject({...common,action:z.literal('read')}),
  z.strictObject({...common,action:z.literal('offer'),turnId,...trailInvitation.shape}),
  z.strictObject({...trailVersion,action:z.enum(['accept','leave'])}),
  z.strictObject({...trailVersion,action:z.literal('move'),lane:z.int().min(0).max(2)})
]);
type Match={
  id:string;version:number;status:'invited'|'playing'|'finished'|'left';
  strategy:z.infer<typeof trailInvitation>['strategy'];lanes:number[][];user:number;char:number;
  moves:{by:'user'|'char';lane:number;points:number}[];
};
export function newTrail(strategy:Match['strategy']):Match{
  return {id:randomUUID(),version:0,status:'invited',strategy,lanes:[],moves:[],user:0,char:0};
}
function deal(){
  return Array.from({length:3},()=>{
    const row=[1,2,3,5];
    for(let i=row.length-1;i>0;i--){
      const j=randomInt(i+1);
      [row[i],row[j]]=[row[j],row[i]];
    }
    return row;
  });
}
// All stars are visible. Bold players take the brightest one. Careful players
// also consider the next two picks, including what they expose to the user.
function best(lanes:number[][],depth:number){
  let score=-Infinity,lane=-1;
  for(let i=0;i<lanes.length;i++){
    if(!lanes[i].length)continue;
    const next=lanes.map((row,index)=>index===i?row.slice(1):row);
    const value=lanes[i][0]-(depth>1?best(next,depth-1).score:0);
    if(value>score){score=value;lane=i;}
  }
  return {score:lane<0?0:score,lane};
}
export function playTrail(prior:Match,action:'accept'|'leave'|'move',lane?:number):Match{
  const game=structuredClone(prior);
  if(action==='accept'&&game.status==='invited'){
    game.lanes=deal();
    game.status='playing';
  }else if(action==='leave'&&(game.status==='invited'||game.status==='playing')){
    game.status='left';
  }else if(action==='move'&&game.status==='playing'&&lane!==undefined&&game.lanes[lane]?.length){
    const pick=(by:'user'|'char',lane:number)=>{
      const points=game.lanes[lane].shift()!;
      game[by]+=points;
      game.moves.push({by,lane,points});
    };
    pick('user',lane);
    pick('char',best(game.lanes,game.strategy==='bold'?1:3).lane);
    if(game.lanes.every(row=>!row.length))game.status='finished';
  }else return fail(409,'game_turn_unavailable');
  game.version++;
  return game;
}

export function registerStarTrail(app:FastifyInstance,access:LocalAccess,repo:ProfileRepository,policy:AppToolPolicy){
  app.post('/api/v1/b2/app-tools/star-trail',{bodyLimit:2048},req=>{
    const owner=access.authorizedSession(req);
    const input=parse(trailRequest,req.body);
    policy.requireAllowed(owner,input.reference,['invite_star_trail']);
    const role=input.reference.roleRef;
    return repo.gameTransaction(role,db=>{
      const read=()=>db.prepare('SELECT turn_id,payload FROM role_game_matches WHERE role=?').get(role);
      const record=read();
      const previous:Match|undefined=record&&JSON.parse(String(record.payload));
      const source=(turn:string)=>db.prepare("SELECT json_extract(payload,'$.text') AS text FROM messages WHERE role_id=? AND turn_id=? AND author='user' AND deleted=0 AND coalesce(json_extract(payload,'$.revoked'),0)=0").get(role,turn);
      // A prepared choice is invisible until the signed reply has been saved.
      const visible=previous&&record&&source(String(record.turn_id))&&db.prepare(
        "SELECT 1 FROM messages WHERE role_id=? AND turn_id=? AND author='char' AND deleted=0 AND coalesce(json_extract(payload,'$.revoked'),0)=0 AND json_extract(payload,'$.gameInvite.id')=?"
      ).get(role,record.turn_id,previous.id);
      if(input.action==='read')return {game:visible?previous:null};
      if(input.action==='offer'){
        const message=source(input.turnId);
        if(typeof message?.text!=='string'||!message.text.trim()||declinesTrail(message.text))return fail(403,'game_offer_unavailable');
        if(previous&&record?.turn_id===input.turnId){
          if(previous.status==='invited'&&previous.strategy===input.strategy)return {game:previous};
          return fail(409,'game_turn_unavailable');
        }
        if(visible&&previous&&(previous.status==='playing'||previous.status==='invited'))return fail(409,'game_already_open');
        if(previous?.status==='left'&&!/玩|游戏|遊戲|摘星|一局|play|game|star trail/i.test(message.text))
          return fail(403,'game_offer_unavailable');
        const offered=newTrail(input.strategy);
        db.prepare('INSERT INTO role_game_matches VALUES(?,?,?) ON CONFLICT(role) DO UPDATE SET turn_id=excluded.turn_id,payload=excluded.payload')
          .run(role,input.turnId,JSON.stringify(offered));
      }else{
        if(!visible||!previous||previous.id!==input.id||previous.version!==input.version)return fail(409,'game_turn_unavailable');
        const next=playTrail(previous,input.action,input.action==='move'?input.lane:undefined);
        db.prepare('UPDATE role_game_matches SET payload=? WHERE role=?').run(JSON.stringify(next),role);
      }
      return {game:JSON.parse(String(read()!.payload)) as Match};
    });
  });
}

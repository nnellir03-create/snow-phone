// Isolated host entry point. Apply the original page's care rules to a versioned snapshot.
import type {GardenTarget} from './garden-write.ts';
type Plant={started:number;careEpoch:number;slot:number;species:string;care:number;health:number;done:string;
  missedLoss?:number;careLog?:unknown[];careSlots?:Record<string,number>;note?:unknown};
type Garden={active:Plant;careHistory?:unknown[];cared?:Record<string,boolean>};
type Archive={roles:{id:string}[];settings:{behavior4:boolean};couples:Record<string,{acceptedAt:number;garden:Garden}>;
  archiveTurns?:Record<string,string[]>};
type Version={raw:string;generation:string};
declare const SnowPhoneLegacyStore:{createStore():{readVersion():Version;requireVersion(v:Version):void;
  withSaveLock<T>(fn:()=>Promise<T>):Promise<T>;commitRaw(raw:string,v:Version):Version};parseState(raw:string):Archive};
declare function growGarden(garden:Garden,now:number):boolean;
declare function gardenNeed(plant:Plant):string;
declare function gardenStart(plant:Plant):number;
declare function tendGarden(garden:Garden,who:string,task:string,at:number,message?:string):void;
declare function archivePermit(command:Command):Promise<boolean>;
type Command={toolName:string;turnId:string;arguments:{task:string;message?:string;generateNote?:boolean};writeDigest:string;
  confirmation:Omit<GardenTarget,'persona'|'language'>&{task:string;at:number};generated?:{note:string}};
export async function gardenAccess({role,turn,command}:{role:string;turn:string;command?:Command}){
  const store=SnowPhoneLegacyStore.createStore();
  const conflict=():never=>{throw Error('tool_state_conflict');};
  const run=async()=>{
    const version=store.readVersion(),state=SnowPhoneLegacyStore.parseState(version.raw);
    if(role!=='synthetic-f3-write'||state.settings?.behavior4!==true||state.roles.filter(r=>r.id===role).length!==1)return conflict();
    const space=state.couples?.[role],garden=space?.garden,plant=garden?.active;
    if(!space?.acceptedAt||!plant||!garden)return conflict();
    // Settle only the pinned slot on a detached snapshot. Never save automatic care.
    const original=command?structuredClone(garden):undefined;
    const settle=(snapshot:Garden)=>{
      const active=snapshot.active,now=Date.now(),age=now-gardenStart(active);
      if(!(age>=0&&age<10800000))return conflict();
      if(!active.done){
        growGarden(snapshot,now);
        if(active.done||active.health<20)return conflict();
      }
    };
    settle(garden);
    const {species,started,careEpoch,slot,health,care,done}=plant;
    const operations=state.archiveTurns?.[role]??[];
    const view={role,acceptedAt:space.acceptedAt,species,started,careEpoch,slot,utcOffsetMinutes:-new Date().getTimezoneOffset(),
      operations,missedLoss:plant.missedLoss??0,health,care,done,slots:plant.careSlots??{},cared:garden.cared??{},
      history:garden.careHistory??plant.careLog??[],careLog:plant.careLog??[],note:plant.note??null};
    if(!command)return view;
    const {at,task}=command.confirmation;
    const start=gardenStart(plant);
    const timely=()=>Date.now()>=start&&Date.now()<start+10800000&&new Date(at).toDateString()===new Date().toDateString();
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(view)));
    if(command.toolName!=='tend_shared_plant'||command.turnId!==turn||operations.includes(turn)||operations.length>=256||
      Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==command.writeDigest||
      done||health<20||care>=8||task!==gardenNeed(plant)||task!==command.arguments.task||
      view.slots[task]===slot||!timely())return conflict();
    tendGarden(garden,'char',task,at,command.arguments.message??command.generated?.note);
    (state.archiveTurns??={})[role]=[...operations,turn];
    store.requireVersion(version);
    if(!await archivePermit(command)||!timely())return conflict();
    settle(original!);
    if(original!.active.health!==health||(original!.active.missedLoss??0)!==view.missedLoss)return conflict();
    const saved=store.commitRaw(JSON.stringify(state),version);
    store.requireVersion(saved);
    return {status:'ok',task,care:plant.care,health:plant.health};
  };
  return command?store.withSaveLock(run):run();
}

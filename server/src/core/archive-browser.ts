// Loaded only by the isolated foreground host. The permit callback is bound to its authenticated bridge session.
import type {ArchiveTarget} from './archive-write.ts';
type Note={id:string;title?:string;body:string;updatedAt:number;deleted?:boolean};
type Archive={roles:{id:string}[];settings:{behavior4:boolean};events?:{id:string}[];notes?:Note[];archiveTurns?:Record<string,string[]>};
type Version={raw:string;generation:string};
declare const SnowPhoneLegacyStore:{createStore():{readVersion():Version;requireVersion(v:Version):void;
  withSaveLock<T>(fn:()=>Promise<T>):Promise<T>;commitRaw(raw:string,v:Version):Version};parseState(raw:string):Archive};
declare function archivePermit(event:Command):Promise<boolean>;
type Command={turnId:string;toolName:string;writeDigest:string;arguments:Record<string,unknown>;confirmation:{next?:number;noteId?:string;updatedAt?:number}};
export async function archiveAccess({target,turn,command}:{target:ArchiveTarget;turn:string;command?:Command}){
  const store=SnowPhoneLegacyStore.createStore(),role=target.role;
  const conflict=():never=>{throw Error('tool_state_conflict');};
  const run=async()=>{
    const version=store.readVersion(),state=SnowPhoneLegacyStore.parseState(version.raw);
    if(role!=='synthetic-f3-write'||state.settings?.behavior4!==true||state.roles.filter(r=>r.id===role).length!==1)return conflict();
    const operations=state.archiveTurns?.[role]??[];
    if(!Array.isArray(operations)||operations.length>256)return conflict();
    const common={role,operations};
    const events=state.events??[],matching=events.filter(e=>e.id===turn);
    if(matching.length>1)return conflict();
    const rows=target.kind==='append'?state.notes?.filter(n=>n.id===target.id):undefined;
    const note=rows?.length===1?rows[0]:undefined;
    if(target.kind==='append'&&(!note||note.deleted||note.id==='legacy-note'))return conflict();
    const view=target.kind==='calendar'?{...common,utcOffsetMinutes:-new Date().getTimezoneOffset(),count:events.length,event:matching[0]??null}:
      { ...common,id:note!.id,updatedAt:note!.updatedAt,title:note!.title??'',body:note!.body};
    if(!command)return view;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(view)));
    if(command.turnId!==turn||operations.includes(turn)||operations.length>=256||
      Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')!==command.writeDigest)return conflict();
    const args=command.arguments;
    let receipt;
    if(target.kind==='calendar'){
      if(command.toolName!=='create_calendar_event'||matching.length||args.utcOffsetMinutes!==target.utcOffsetMinutes||
        !('utcOffsetMinutes' in view)||view.utcOffsetMinutes!==target.utcOffsetMinutes)return conflict();
      const event={id:turn,role,title:args.title,date:args.date,time:args.time,note:'',repeat:'never'};
      state.events=[...events,event];
      receipt={status:'ok',eventId:turn};
    }else{
      const selection=command.confirmation;
      if(command.toolName!=='append_shared_note'||!note||selection.noteId!==note.id||target.updatedAt!==note.updatedAt||
        selection.updatedAt!==note.updatedAt||!selection.next||selection.next<=note.updatedAt)return conflict();
      note.body+='\n'+String(args.text);
      note.updatedAt=selection.next;
      receipt={status:'ok',noteId:note.id,updatedAt:note.updatedAt};
    }
    (state.archiveTurns??={})[role]=[...operations,turn];
    store.requireVersion(version);
    if(!await archivePermit(command))return conflict();
    const saved=store.commitRaw(JSON.stringify(state),version);
    store.requireVersion(saved);
    return receipt;
  };
  return command?store.withSaveLock(run):run();
}

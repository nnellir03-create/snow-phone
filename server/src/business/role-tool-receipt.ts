import type {DatabaseSync} from 'node:sqlite';

type Fields=Record<string,unknown>;
type Garden={
  active?:{species:string;slot:number;health:number;care:number;done:string;careSlots?:Record<string,number>;note?:{text?:string}};
  journal?:Record<string,{count:number}>;lastAgentTurn?:string;agentTurns?:string[];
};

function gardenState(db:DatabaseSync,role:string){
  const row=db.prepare("SELECT revision,payload FROM app_records WHERE domain='couple' AND id=? AND role_id=? AND deleted=0").get(role,role);
  if(!row)return;
  const space=JSON.parse(String(row.payload));
  if(space.acceptedAt)return {revision:Number(row.revision),garden:(space.garden??{}) as Garden};
}

function gardenEffect(before:Garden,after:Garden,turn:string,args:Fields,value:Fields){
  if(before.agentTurns?.includes(turn)||before.lastAgentTurn===turn||after.lastAgentTurn!==turn||
     !after.agentTurns?.includes(turn)||args.task!==value.task)return false;
  const task=String(args.task),prior=before.active,plant=after.active;
  if(task.startsWith('plant_'))return !prior&&plant?.species===task.slice(6)&&plant.care===0;
  if(!prior)return false;
  if(task==='harvest')return !plant&&prior.care>=8&&
    after.journal?.[prior.species]?.count===(before.journal?.[prior.species]?.count??0)+1;
  if(!plant||plant.species!==prior.species||plant.slot!==prior.slot)return false;
  if(task==='leave_note')return !prior.note?.text&&plant.note?.text===args.message;
  if(prior.careSlots?.[task]===prior.slot||plant.careSlots?.[task]!==plant.slot)return false;
  if(task==='prune')return true;
  return !prior.done&&plant.done==='char'&&plant.care===prior.care+1&&plant.care===value.care&&
    plant.health===Math.min(100,prior.health+5)&&plant.health===value.health&&plant.note?.text===args.message;
}

// Pin before sending the operation. A pre-existing match cannot prove this turn committed.
export function roleToolReceipt(db:DatabaseSync,role:string,turn:string,name:string,args:Fields){
  if(name==='create_calendar_event'){
    const latest=Number(db.prepare('SELECT coalesce(max(rowid),0) AS id FROM calendar_events').get()!.id);
    return (value:Fields)=>{
      const row=db.prepare('SELECT payload FROM calendar_events WHERE id=? AND role_id=? AND rowid>? AND deleted=0')
        .get(String(value.eventId),role,latest);
      if(!row)return false;
      const event=JSON.parse(String(row.payload));
      return event.title===args.title&&event.date===args.date&&event.time===args.time&&event.repeat==='never'&&!event.reminder;
    };
  }
  if(name!=='tend_shared_plant'&&name!=='manage_shared_garden')return;
  const before=gardenState(db,role);
  return (value:Fields)=>{
    const after=gardenState(db,role);
    return !!before&&!!after&&after.revision>before.revision&&gardenEffect(before.garden,after.garden,turn,args,value);
  };
}

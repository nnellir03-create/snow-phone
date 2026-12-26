import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {fail} from '../contracts.ts';
import type {LocalWrite} from './local-write.ts';
import type {Generated} from './app-tool-usage.ts';

const stamp=z.int().positive().max(8640000000000000);
const identity={role:z.literal('synthetic-f3-write'),acceptedAt:stamp,
  species:z.enum(['lemon','rose','begonia','monstera','lavender','orchid','fern','jasmine','gardenia']),
  started:stamp,careEpoch:stamp,slot:z.int().nonnegative().max(1000000),utcOffsetMinutes:z.int().min(-720).max(840)};
export const gardenTarget=z.strictObject({...identity,language:z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/),
  persona:z.strictObject({name:z.string().min(1).max(80),personality:z.string().max(1200).optional()})});
export type GardenTarget=z.infer<typeof gardenTarget>;
const tasks=['water','sun','dust','prune'] as const;
const task=z.enum(tasks);
const log=z.array(z.strictObject({who:z.enum(['user','char']),task,at:stamp})).max(512);
const schema=z.strictObject({...identity,missedLoss:z.int().min(0).max(3),operations:z.array(z.uuid()).max(256),health:z.int().min(20).max(100),
  care:z.int().min(0).max(8),done:z.enum(['','char','user']),slots:z.partialRecord(task,z.int().nonnegative()),
  cared:z.partialRecord(task,z.boolean()),history:log,careLog:log,
  note:z.strictObject({at:stamp,task,text:z.string().max(400).optional(),requestedAt:stamp.optional()}).nullable()});

// Independently verify the page's gardenNeed and daily reward calculations.
function random(key:string){
  let hash=2166136261;
  for(const letter of key)hash=Math.imul(hash^letter.charCodeAt(0),16777619);
  return hash>>>0;
}
export function careAfterTask(care:number,task:string,history:readonly {task:string;at:number}[],at:number,day:(time:number)=>string){
  const today=day(at);
  const reward=tasks[random(today)%4]!==task&&history.filter(r=>r.task===task&&day(r.at)===today).length===random(today+task)%2;
  return Math.min(8,care+(reward?2:1));
}
export async function prepareGarden(pilot:LocalWrite,binding:string,turn:string,args:Record<string,unknown>,signal:AbortSignal){
  const deny=()=>fail(403,'app_tool_permission_denied');
  const {language,persona,...pin}=gardenTarget.parse(pilot.garden);
  let digest:string|undefined;
  const read=async()=>{
    signal.throwIfAborted();
    const raw=await pilot.read(pin.role,binding,signal,turn);
    const value=schema.safeParse(raw);
    signal.throwIfAborted();
    if(!value.success||Object.entries(pin).some(([k,v])=>value.data[k as keyof typeof pin]!==v))return deny();
    // Hash the browser serialization before schema parsing changes property order.
    digest??=createHash('sha256').update(JSON.stringify(raw)).digest('hex');
    return value.data;
  };
  const before=await read(),at=Date.now();
  const start=pin.careEpoch+pin.slot*10800000;
  const need=tasks[random(pin.started+'/'+pin.slot)%3]!;
  const day=(time:number)=>new Date(time+pin.utcOffsetMinutes*60000).toISOString().slice(0,10);
  const today=day(at);
  const timely=(now:number)=>now>=start&&now<start+10800000&&day(now)===today;
  const child=args.generateNote===true&&!args.message;
  if(!timely(at)||pin.started>pin.careEpoch||before.done||before.care>=8||before.slots[need]===pin.slot||
    args.task!==need||before.operations.includes(turn)||before.operations.length>=256||
    before.history.length>=512||before.careLog.length>=512||child&&!pilot.generation)return deny();
  const after=structuredClone(before);
  after.done='char';
  after.health=Math.min(100,before.health+5);
  after.care=careAfterTask(before.care,need,before.history,at,day);
  after.slots[need]=pin.slot;
  after.cared[need]=true;
  const entry={who:'char' as const,task:need,at};
  after.history.push(entry);
  after.careLog.push(entry);
  after.operations.push(turn);
  after.note={task:need,at,...(typeof args.message==='string'&&{text:args.message})};
  const receipt={status:'ok',task:need,care:after.care,health:after.health};
  const confirmation={...pin,task:need,at};
  return {confirmation,digest:digest!,
    settings:child?{countries:[],language,garden:{persona,record:{species:pin.species,completedTask:need,health:after.health}}}:undefined,
    attach(result:Generated){
      if(!child||!('note' in result)||after.note?.text)return deny();
      after.note!.text=result.note;
    },
    async verify(){if(!timely(Date.now())||!isDeepStrictEqual(before,await read()))return deny();},
    async verifyEffect(value:unknown){
      if((child&&!after.note?.text)||!isDeepStrictEqual(value,receipt)||!isDeepStrictEqual(after,await read()))
        return fail(409,'tool_result_invalid');
    }
  };
}

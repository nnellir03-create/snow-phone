import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail,parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {SenseAccess} from './sense.ts';
import {repeatedNote} from '../business/note-window.ts';
import {boardPrivacyBoundary} from '../policy/privacy.ts';
import {dueNotes} from './independent-notes.ts';
import {idleSlot} from './account-jobs.ts';
import {wakeService} from './wake-service.ts';
import {invitationMinute,timedEffect} from './agent-runtime.ts';
import {localClock,type DailyKind} from './daily-input.ts';

const at=z.int().positive().max(8640000000000000);
const request=z.strictObject({openedAt:at,zone:z.string().min(1).max(80),
  desktopRole:z.string().min(1).max(256).optional(),lastHabitActivity:at.optional()});
type Kind='desktop-note-evaluate'|'garden-note-evaluate'|DailyKind|'idle'|'sense'|'habit-wake-up'|'desktop-note-plan'|'together-invite-generate';

// A page can ask again after sleep or a missed timer. Listing never claims work.
// Each execution path checks the saved source, grants and clock again at dispatch.
export function registerTimedWork(app:FastifyInstance,access:LocalAccess,repo:ProfileRepository,
  active:(req:FastifyRequest)=>boolean,sense?:SenseAccess){
  app.post('/api/v1/b2/timed-work',{bodyLimit:2048},async req=>{
    access.authorize(req);
    if(!active(req))return fail(401,'session_required');
    const {zone,openedAt,desktopRole,lastHabitActivity}=parse(request,req.body);
    const now=Date.now();
    let clock;
    try{clock=localClock(zone);}catch{return fail(400,'invalid_request');}
    const {day,minute,diary}=clock(now),opening=clock(openedAt);
    const tasks:{kind:Kind;role:string;day:string;habitAt?:number;autonomous?:boolean}[]=[];
    if(openedAt>now)return {now,day,minute,tasks};
    const {roles,plan,couple,interval}=repo.timedSources();
    const wake=wakeService(repo);
    wake?.observePage(now,openedAt);
    const later=day>opening.day;
    const planClock=localClock(wake?.noteZone(zone)??zone),planned=planClock(now),started=planClock(openedAt);
    const crossed=(at:number)=>planned.minute>=at&&(planned.day>started.day||
      started.day===planned.day&&started.minute<at);
    const unsent=(role:string,kind:Kind,source:string|number)=>!timedEffect(repo,role,kind,source).sent().has('send');
    if(desktopRole&&plan?.role===desktopRole&&plan.day===planned.day&&typeof plan.text==='string'&&plan.text.trim()&&
      typeof plan.minute==='number'&&crossed(plan.minute)&&!wake?.senseQuiet()){
      const visitor=repo.gardenVisitor(desktopRole,true);
      const window=repo.life.noteWindow(desktopRole,'desktop',zone,now);
      if(visitor?.allowed&&!visitor.history.some(boardPrivacyBoundary)&&window.available&&!repeatedNote(plan.text,window.recent))
        tasks.push({role:desktopRole,kind:'desktop-note-plan',day:planned.day});
    }
    if(couple&&minute>=invitationMinute&&roles.some(r=>r.role===couple.role&&r.invitationAllowed)){
      const {invitation,role}=couple,kind='together-invite-generate';
      if((invitation?.day!==day||!invitation.done&&!invitation.question&&!invitation.generationAttempted&&!invitation.generationError)
         &&unsent(role,kind,day))tasks.push({role,kind,day});
    }
    for(const {role,contact,idle,sense:granted} of roles){
      if(contact)tasks.push(...dueNotes(repo,role,now));
      if(contact&&role===desktopRole&&now-(lastHabitActivity??openedAt)>=interval){
        const habit=repo.habitCandidate(role,undefined,now,openedAt);
        if(habit&&unsent(role,'habit-wake-up',habit.stamp))tasks.push({kind:'habit-wake-up',role,day,habitAt:habit.stamp});
      }
      if(granted&&wake?.canSense(role,!!idle)!==false&&sense?.due(role,openedAt))tasks.push({kind:'sense',role,day,...(wake?.enabled(role)&&{autonomous:true})});
      const slot=idle&&idleSlot(idle,now,openedAt);
      const autonomous=idle&&wake?.ready(role,now);
      if(autonomous)wake?.offer(role,now);
      if(idle&&(autonomous??(slot!==undefined&&repo.idleAvailable?.(idle.key,slot,interval)!==false)))tasks.push({kind:'idle',role,day,...(autonomous&&{autonomous:true})});
      for(const kind of ['schedule','diary'] as const){
        const target=kind==='diary'?diary:day;
        if((kind==='diary'?diary>opening.diary:later)&&repo.dailyAvailable?.(role,kind,target,day,target)!==false&&
           repo.accountDailyState(role,kind,target,{zone,now,mcp:false})==='missing')tasks.push({role,kind,day:target});
      }
    }
    // A worker already past dispatch can finish after the first foreground check.
    // Reuse the normal heartbeat so an unchanged page need not make another request.
    const hearts=roles.filter(r=>r.contact).map(({role})=>{
      const heart=wake?.heart(role),natural=wake?.enabled(role)??false;
      return heart&&repo.conversations.sentSince(role,heart.at)?{role,natural,retiredAt:heart.at}:{role,natural,heart};
    });
    return {now,day,minute,tasks,pageHead:repo.pageHead(),...(wake&&{hearts})};
  });
}

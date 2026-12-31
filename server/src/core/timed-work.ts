import type {FastifyInstance,FastifyRequest} from 'fastify';
import {z} from 'zod';
import {fail,parse} from '../contracts.ts';
import type {LocalAccess} from '../security.ts';
import type {ProfileRepository} from '../business/profile-repository.ts';
import type {SenseAccess} from './sense.ts';
import {idleSlot} from './account-jobs.ts';
import {wakeService} from './wake-service.ts';
import {invitationMinute,timedEffect} from './agent-runtime.ts';
import {localClock,type DailyKind} from './daily-input.ts';

const at=z.int().positive().max(8640000000000000);
const request=z.strictObject({openedAt:at,zone:z.string().min(1).max(80),
  desktopRole:z.string().min(1).max(256).optional(),lastHabitActivity:at.optional()});
type Kind=DailyKind|'idle'|'sense'|'habit-wake-up'|'desktop-note-plan'|'together-invite-generate';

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
    const {roles,plan,notes,couple,interval}=repo.timedSources();
    const wake=wakeService(repo);
    wake?.observePage(now,openedAt);
    const later=day>opening.day;
    const crossed=(at:number)=>minute>=at&&(later||opening.day===day&&opening.minute<at);
    const unsent=(role:string,kind:Kind,source:string|number)=>!timedEffect(repo,role,kind,source).sent().has('send');
    if(desktopRole&&roles.some(r=>r.role===desktopRole)&&
       !notes.some(({at})=>typeof at==='number'&&at>0&&at<=8640000000000000&&clock(at).day===day)){
      const kind='desktop-note-plan';
      if(plan?.day===day){
        if(plan.ready&&typeof plan.minute==='number'&&crossed(plan.minute)&&roles.some(r=>r.role===plan.role))
          tasks.push({role:String(plan.role),kind,day});
      }
    }
    if(couple&&minute>=invitationMinute&&roles.some(r=>r.role===couple.role&&r.invitationAllowed)){
      const {invitation,role}=couple,kind='together-invite-generate';
      if((invitation?.day!==day||!invitation.done&&!invitation.question&&!invitation.generationAttempted&&!invitation.generationError)
         &&unsent(role,kind,day))tasks.push({role,kind,day});
    }
    for(const {role,contact,idle,sense:granted} of roles){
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
    const hearts=roles.filter(r=>r.contact).map(({role})=>({role,natural:wake?.enabled(role)??false,heart:wake?.heart(role)}));
    return {now,day,minute,tasks,pageHead:repo.pageHead(),...(wake&&{hearts})};
  });
}

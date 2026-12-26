import {createHash} from 'node:crypto';
import {CalendarTrialRepository,calendarRole} from '../dist/core/app-tool-executor.js';
import {ProfileService} from '../dist/business/profile-service.js';
export {calendarRole};
export const range={startDate:'2028-02-01',endDate:'2028-03-02',limit:10};
export function sample(){
  const event=(id,date,title,repeat='never',time='')=>({id,date,title,repeat,time,role:calendarRole,note:'PRIVATE_BODY'});
  return {roles:[{id:calendarRole,name:'Calendar A'},{id:'b',name:'Calendar B'}],messages:[],posts:[],
    settings:{behavior2:true,behavior4:true},date:'2020-02-14',
    events:[
      event('monthly','2027-01-31','Thirty-one','monthly'),
      event('leap','2024-02-29','Leap','yearly','08:00'),
      event('first','2028-02-01','  合成开始  '),event('end','2028-03-02','End','never','23:59'),
      event('same','2028-02-29','Tied','never','08:00'),
      event('anniversary','2028-02-14','PRIVATE_ANNIVERSARY'),
      {...event('foreign','2028-02-01','PRIVATE_ROLE'),role:'b'},
      {...event('global','2028-02-01','PRIVATE_GLOBAL'),role:''},
      event('bad','2028-02-30','PRIVATE_INVALID'),event('next','2028-03-03','After'),
      event('year','2027-12-31','New Year','yearly'),event('past','2027-01-01','One','monthly'),
      ...Array.from({length:12},(_,i)=>event('long'+i,'2029-07-04','日'.repeat(59)+'🌱'+i))
    ]};
}
export async function trial(seed=sample()){
  const repo=new CalendarTrialRepository();
  const payload=JSON.stringify({source:'synthetic',createdAt:'2026-12-17T00:00:00.000Z',raw:JSON.stringify(seed),books:['array',0,[]]});
  await new ProfileService(repo).import({format:'snow-phone-backup',version:1,payload,
    sha256:createHash('sha256').update(payload).digest('hex')},()=>{},'character-life');
  return repo;
}

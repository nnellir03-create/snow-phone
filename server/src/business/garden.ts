import {tasks} from '../app-schemas.ts';
export {tasks,dreamSpecies,dreamPlant} from '../app-schemas.ts';

// Independently verify the page's gardenNeed and daily reward calculations.
export function gardenRandom(key:string){
  let hash=2166136261;
  for(const letter of key)hash=Math.imul(hash^letter.charCodeAt(0),16777619);
  return hash>>>0;
}
export function careAfterTask(care:number,task:string,history:readonly {task:string;at:number}[],at:number,day:(time:number)=>string){
  const today=day(at);
  const reward=tasks[gardenRandom(today)%4]!==task&&history.filter(r=>r.task===task&&day(r.at)===today).length===gardenRandom(today+task)%2;
  return Math.min(8,care+(reward?2:1));
}

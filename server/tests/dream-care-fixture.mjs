import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {gardenVisits} from '../dist/core/dream-garden.js';
export function pendingCare(repo,zone,day){
  const head={generation:randomUUID(),sequence:1,digest:'a'.repeat(64)};
  repo.pageHead=()=>head;
  const service=gardenVisits(repo,{}, {},()=>0);
  const request={role:'a',zone,head};
  const receipt=service.care(request,'session');
  assert.equal(receipt.task,'water');
  assert.equal(receipt.day,day);
  const value=repo.social.read('a','garden').couples[0].payload;
  const garden=value.garden;
  garden.cared={...garden.cared,[receipt.task]:true};
  const days=garden.dream.active.days;
  const today=days.find(row=>row.day===day)??{day};
  if(!days.includes(today))days.push(today);
  today.char={task:receipt.task,at:receipt.at};
  garden.dream.lastVisit=receipt.id;
  return {service,request,receipt,garden,consume:()=>service.consume(receipt.id,'session','a',value)};
}

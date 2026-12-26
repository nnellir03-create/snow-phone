import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {selectPrivateTools} from '../dist/core/tool-selection.js';

const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const observe=Function(html.slice(html.indexOf('const appChangeHistory='),html.indexOf('function stopChatJob('))+';return changedChatApps')();
const begin=html.indexOf('if(!await (delivery?saveState({delivery}):save()))');
const end=html.indexOf("void client.billResult?.(result.requestId,'saved')",begin);
const premature=html.slice(html.indexOf('const observed=!restricted'),begin).split('\n').find(line=>line.includes('observed.commit()'));
const finish=Function('observed','reference','appToolBinding','save',`return (async()=>{
  const delivery=null,previous=[],state={},oldInsights=undefined,char={},oldReaction=undefined,message={},job={},client={},result={};
  const accountMode=true,replies=[{}];
  ${html.slice(html.indexOf('const dailyChanges='),html.indexOf('const dailyZone='))}
  ${premature??''}
  ${html.slice(begin,end)}
  return dailyChange(char).sources.has(replies[0]);
})()`);

test('the account page consumes a change only after the matching reply commits',async()=>{
  const reference={},signal=new AbortController().signal;
  const check=reading=>observe(reference,new Map([['leave_reading_bubble',true]]),reading,signal);
  (await check('page 1')).commit();
  const next=await check('page 2');
  assert.deepEqual(next.changes,['reading']);
  await assert.rejects(finish(next,reference,reference,()=>false),/回复未落盘/);
  await finish(next,reference,{},()=>true);
  assert.deepEqual((await check('page 2')).changes,['reading']);
  assert.equal(await finish(next,reference,reference,()=>true),true);
  assert.deepEqual((await check('page 2')).changes,[]);
});

test('one change per granted app and turn, with no reading event without a position',()=>{
  const granted=[{name:'get_upcoming_events'},{name:'leave_reading_bubble'}];
  const input={current:{text:'Hi'},history:[]};
  const {changes}=selectPrivateTools(granted,input,{changedApps:['calendar','calendar','garden','reading']});
  assert.deepEqual(changes,['calendar']);
});

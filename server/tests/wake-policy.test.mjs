import test from 'node:test';
import assert from 'node:assert/strict';
import {acknowledgeWake,advanceWake,controlWake,finishWake,newWake,planCommand,rhythmCommand,wakeCommand,wakeView} from '../dist/core/wake-policy.js';

const start=Date.UTC(2026,11,27),minute=60_000;
const at=n=>start+n*minute;
const live={active:true,since:start,signals:{},events:[],random:()=>0};
const schedule={action:'schedule',afterMinutes:15,note:'  以后再看  '};
const silent={action:'mode',mode:'silent',minutes:60,reason:'quiet'};
const factor={action:'factor',source:'memory',factor:.5,minutes:20,reason:'less'};
const disable={action:'source',source:'calendar',enabled:false,minutes:5,reason:'pause'};
const restore=state=>JSON.parse(JSON.stringify(state));
const event=(min,kind='calendar',id='event')=>({at:at(min),kind,id});

test('control and appointment tools have disjoint strict contracts and bounded inputs',()=>{
  assert.ok(planCommand.safeParse(schedule).success);
  assert.ok(rhythmCommand.safeParse(silent).success);
  assert.equal(planCommand.safeParse(silent).success,false);
  assert.equal(rhythmCommand.safeParse(schedule).success,false);
  for(const invalid of [{...silent,minutes:0},{...schedule,afterMinutes:-1},{...schedule,note:' '},
    {...factor,source:'sense'},{...factor,factor:2.01},{...disable,source:'self'},
    {...silent,reason:''},{...schedule,role:'a'},{action:'extend',target:'mode',reason:'extend'}])
    assert.equal(wakeCommand.safeParse(invalid).success,false);
});
test('changing a control replaces it, extending changes only its expiry, ending restores the canonical default',()=>{
  const s=newWake(start);
  controlWake(s,silent,start);
  controlWake(s,factor,start);
  controlWake(s,{...factor,factor:1.7,minutes:5},at(1));
  controlWake(s,{action:'extend',target:'memory',minutes:2,reason:'continue'},at(2));
  const view=wakeView(restore(s),at(7));
  assert.deepEqual(view.factors.memory,{value:1.7,expiresAt:at(8),reason:'continue'});
  assert.equal(view.modeExpiresAt,at(60));
  assert.equal(wakeView(s,at(8)).factors.memory,undefined);
  assert.equal(s.factors.memory.value,1.7,'inspection is read-only');
  controlWake(s,{action:'end',target:'mode',reason:'ready'},at(8));
  assert.equal(wakeView(s,at(8)).mode,'normal');
  assert.throws(()=>controlWake(s,{action:'extend',target:'memory',minutes:1,reason:'late'},at(9)));
  assert.equal(s.history.filter(e=>e.kind==='expired').length,1);
});
test('custom profiles retain untouched defaults and survive expiry, reset and invalid changes are explicit',()=>{
  const s=newWake(start),normal={...s.custom};
  const save=profile=>controlWake(s,{action:'custom',profile,reason:'mine'},start);
  save({rate:2});save({quiet:.3});
  controlWake(s,{...silent,mode:'custom'},start);
  const expired=wakeView(restore(s),at(60));
  assert.equal(expired.mode,'normal');
  assert.deepEqual(expired.custom,{...normal,rate:2,quiet:.3});
  assert.throws(()=>save({maxRate:1}));
  assert.throws(()=>save({}));
  assert.equal(s.custom.maxRate,8);
  controlWake(s,{action:'reset',reason:'restart'},at(61));
  assert.deepEqual(s.custom,normal);
});
test('self commitments use absolute time, remain independent of silent and survive restarts and duplicate ticks',()=>{
  const s=newWake(start);
  controlWake(s,silent,start);
  controlWake(s,schedule,start);
  const [item]=wakeView(s,start).pending;
  assert.equal(item.at,at(15));
  assert.equal(advanceWake(s,at(14),live),undefined);
  const active=restore(s);
  assert.deepEqual(advanceWake(active,at(15),live),{...item,kind:'self'});
  assert.equal(advanceWake(restore(active),at(15),live),undefined);
  finishWake(active,item.id,at(15),'skipped');
  finishWake(active,item.id,at(15),'sent');
  assert.equal(active.history.filter(e=>e.kind==='result').length,1);
  assert.deepEqual(active.pending,[]);
});
test('cancellation is specific, unknown IDs fail and pending limits never discard existing appointments',()=>{
  const s=newWake(start);
  for(let i=0;i<32;i++)controlWake(s,schedule,start);
  assert.throws(()=>controlWake(s,schedule,start));
  assert.equal(new Set(s.pending.map(p=>p.id)).size,32);
  const cmd={action:'cancel',id:s.pending[12].id};
  controlWake(s,cmd,start);
  assert.throws(()=>controlWake(s,cmd,start));
  assert.equal(s.pending.length,31);
});
test('missed self appointments never dispatch on recovery and remain visible until the matching delivery succeeds',()=>{
  const s=newWake(start);
  for(const n of [1,5,10])controlWake(s,{...schedule,afterMinutes:n},start);
  assert.equal(advanceWake(s,at(1),{...live,active:false}),undefined);
  assert.equal(advanceWake(s,at(6),{...live,since:at(6)}),undefined);
  assert.equal(advanceWake(s,at(13),live),undefined);
  const items=wakeView(restore(s),at(14)).missed;
  assert.deepEqual(items.map(i=>i.at),[at(1),at(5),at(10)]);
  assert.ok(items.every(i=>i.note===schedule.note));
  acknowledgeWake(s,[items[0].id,items[1].id],at(14));
  acknowledgeWake(s,[items[0].id],at(15));
  assert.deepEqual(wakeView(s,at(15)).missed,[items[2]]);
  assert.equal(s.history.filter(e=>e.kind==='acknowledged').length,1);
});
test('silent does not mute precise sources; disabled sources are suppressed once and do not replay after re-enable',()=>{
  const s=newWake(start);
  controlWake(s,silent,start);
  controlWake(s,disable,start);
  const events=[event(4),event(4,'reminder'),event(4,'sense')];
  assert.equal(advanceWake(s,at(4),{...live,events}).kind,'reminder');
  assert.equal(advanceWake(s,at(4),{...live,events}).kind,'sense');
  assert.equal(advanceWake(s,at(5),{...live,events}),undefined);
  assert.equal(s.history.filter(e=>e.kind==='policy_suppressed').length,1);
  assert.equal(advanceWake(s,at(5),{...live,events:[event(5,'calendar','next')]}).kind,'calendar');
  assert.deepEqual(s.missed,[]);
});
test('external events are not lost when a poll crosses a source policy transition',()=>{
  const s=newWake(start);
  controlWake(s,silent,start);
  controlWake(s,disable,start);
  assert.equal(advanceWake(s,at(5),{...live,events:[event(4)]}),undefined);
  assert.equal(s.history.filter(e=>e.kind==='policy_suppressed').length,1);
  controlWake(s,disable,at(7));
  assert.equal(advanceWake(s,at(7),{...live,events:[event(6,'calendar','earlier')]}).kind,'calendar');
});
test('no natural catch-up or retries, min gap respects low mode and precise events bypass the gap',()=>{
  const s=newWake(start);
  controlWake(s,{...silent,mode:'low',minutes:180},start);
  assert.equal(advanceWake(s,at(30),live),undefined);
  assert.equal(advanceWake(s,at(31),live).kind,'natural');
  assert.equal(advanceWake(s,at(31),live),undefined);
  assert.equal(advanceWake(s,at(32),live),undefined);
  assert.equal(advanceWake(s,at(33),{...live,events:[event(33)]}).kind,'calendar');
  assert.equal(advanceWake(s,at(34),live),undefined);
  assert.equal(advanceWake(s,at(122),live),undefined);
  assert.equal(advanceWake(s,at(123),live).kind,'natural');
});
test('source factors act around neutral, keep owner bounds, and preserve the saved slow and fast trajectories',()=>{
  function sample(value,factorValue,threshold){
    const s=newWake(start);
    controlWake(s,{...factor,factor:factorValue},start);
    const rolls=[0,0,0,0,threshold];
    return advanceWake(s,at(1),{...live,signals:{memory:value},random:()=>rolls.shift()})?.kind;
  }
  assert.equal(sample(.1,0,.02),'natural');
  assert.equal(sample(.1,1,.02),undefined);
  assert.equal(sample(1,2,.03),undefined);
  assert.equal(sample(1.25,2,.035),'natural');
  assert.equal(sample(2,2,.05),undefined);
  const s=newWake(start);
  advanceWake(s,at(1),{...live,random:()=>.2});
  assert.ok(s.slow>0&&s.fast>s.slow);
  const replay=restore(s);
  advanceWake(s,at(2),live);
  advanceWake(replay,at(2),live);
  assert.deepEqual(replay,s);
  assert.equal('slow' in wakeView(s,at(2)),false);
  for(let i=0;i<150;i++)controlWake(s,factor,at(3));
  assert.equal(s.history.length,80);
});
test('a self-reported inclination has its own expiry, clear operation and strict rhythm grant',()=>{
  const s=newWake(start);
  const cmd={action:'inclination',influence:.5,minutes:10,reason:'time for myself'};
  assert.ok(rhythmCommand.safeParse(cmd).success);
  assert.equal(planCommand.safeParse(cmd).success,false);
  for(const influence of [.49,1.51,NaN])assert.equal(wakeCommand.safeParse({...cmd,influence}).success,false);
  controlWake(s,cmd,start);
  controlWake(s,{...factor,source:'mood',factor:1.8},start);
  const restart=restore(s);
  assert.deepEqual(wakeView(restart,at(9)).inclination,{value:.5,expiresAt:at(10),reason:cmd.reason});
  assert.equal(wakeView(restart,at(10)).inclination,undefined);
  advanceWake(restart,at(10),live);
  assert.equal(restart.inclination,undefined);
  assert.equal(restart.history[0].detail,'inclination');
  controlWake(s,{...cmd,influence:1},at(1));
  assert.equal(s.inclination,undefined);
  assert.equal(s.factors.mood.value,1.8);
});
test('only an absent mood signal uses the bounded self-report and a zero factor neutralizes it',()=>{
  function sample(influence,weight,threshold,signals={}){
    const s=newWake(start);
    controlWake(s,{action:'inclination',influence,minutes:5,reason:'preference'},start);
    controlWake(s,{...factor,source:'mood',factor:weight},start);
    const rolls=[0,0,0,0,threshold];
    return advanceWake(s,at(1),{...live,signals,random:()=>rolls.shift()})?.kind;
  }
  assert.equal(sample(1.5,1,.03),'natural');
  assert.equal(sample(1.5,0,.03),undefined);
  assert.equal(sample(1.5,1,.03,{mood:1}),undefined);
  assert.equal(sample(1.5,2,.04),undefined);
  assert.equal(sample(.5,2,.01),'natural');
  assert.equal(sample(.5,1,.02),undefined);
});

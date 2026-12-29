import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {appSource} from './app-source.mjs';
import {chromium} from 'playwright';
import {calendarRole,trial,range,sample} from './calendar-trial.mjs';
import {CalendarTrialRepository} from '../dist/core/app-tool-executor.js';
import {createCore} from '../dist/core/app.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

test('F304C requires a strict foreground calendar host with isolated business data',t=>{
  const repo=new CalendarTrialRepository(),other=new ProfileRepository(':memory:');
  t.after(()=>{repo.close();other.close();});
  const options={syntheticServerCalendar:true,syntheticToolSecurity:{},syntheticCharacterLife:true,
    businessProfiles:repo,syntheticCalendarPilot:true,transport:async()=>{}};
  for(const change of [{businessProfiles:other},{businessProfiles:undefined},{syntheticCharacterLife:false},
    {transport:undefined},{syntheticToolSecurity:undefined},{authority:{repo}},{syntheticCalendarPilot:'get_upcoming_events'},
    {syntheticCalendarPilot:false},{syntheticSocial:true},{syntheticNoteRead:{}}])
    assert.throws(()=>createCore({...options,...change}),/isolated|exclusive/);
  assert.throws(()=>repo.pin(calendarRole),{code:'business_character_life_legacy'});
});

test('F304C rejects stale snapshots and invalid arguments before reading',async t=>{
  const repo=await trial();
  t.after(()=>repo.close());
  assert.throws(()=>repo.pin('b'),{code:'app_tool_permission_denied'});
  const ticket=repo.pin(calendarRole);
  for(const args of [{...range,limit:11},{...range,startDate:'2028-01-31'},{...range,roleRef:'b'},
    {...range,startDate:'2028-02-30'},{...range,startDate:'2028-03-03'}])
    assert.throws(()=>ticket.execute(args),{code:'invalid_tool_arguments'});
  repo.life.fromPage(randomUUID(),[{domain:'calendar',id:'first',role:calendarRole,expectedRevision:1,
    action:'save',payload:{title:'Changed'}}]);
  assert.throws(ticket.verify,{code:'business_revision_conflict'});
  assert.throws(()=>ticket.execute(range),{code:'business_revision_conflict'});
});

test('F304C field equality against original page calendar projection',async t=>{
  const repo=await trial(),browser=await chromium.launch();
  t.after(async()=>{await browser.close();repo.close();});
  const before=repo.life.read(calendarRole,'calendar');
  const rows=before.collections.calendar.map(row=>({...row.payload,id:row.id,role:row.role??''}));
  const ticket=repo.pin(calendarRole);
  const cases=[range,{...range,limit:1},{startDate:'2028-02-29',endDate:'2028-02-29'},
    {startDate:'2028-12-15',endDate:'2029-01-14'},{startDate:'2029-02-01',endDate:'2029-02-28'},
    {startDate:'2029-07-04',endDate:'2029-07-04',limit:10},{startDate:'2020-01-01',endDate:'2020-01-31'},
    {startDate:'2028-03-01',endDate:'2028-03-31'},{startDate:'2028-11-01',endDate:'2028-11-30'}];
  for(const timezoneId of ['Asia/Hong_Kong','UTC','America/New_York']){
    const page=await browser.newPage({timezoneId});
    for(const name of ['catalog','clock','localization','ui','calendar','app-reads']){
      await page.addScriptTag({content:appSource(name)});
    }
    await page.addScriptTag({content:`{
      const {localDay}=createUi({state:{settings:{}}});
      const {calendarMonthEvents}=createCalendar({localDay});
      const {readCalendarForTool}=createAppReads({localDay,calendarMonthEvents});
      globalThis.readRange=(events,id,args)=>readCalendarForTool(events,id,args,new Date(),false);
    }`});
    assert.equal(await page.evaluate(()=>typeof globalThis.readRange),'function');
    for(const args of cases){
      const expected=await page.evaluate(({rows,id,args})=>globalThis.readRange(rows,id,args),{rows,id:calendarRole,args});
      const actual=ticket.execute(args);
      assert.deepEqual(actual,expected);
      assert.doesNotMatch(JSON.stringify(actual),/PRIVATE_/);
      assert.ok(Buffer.byteLength(JSON.stringify(actual.data.events))<=600);
    }
    await page.close();
  }
  assert.deepEqual(ticket.execute(range).data.events.map(e=>e.title),['合成开始','One','Tied','Leap','One','End']);
  assert.equal(ticket.execute(cases[5]).truncated,true);
  assert.deepEqual(ticket.execute(cases[6]),{status:'empty',data:{events:[]},truncated:false});
  assert.deepEqual(repo.life.read(calendarRole,'calendar'),before);
  assert.equal(sample().events.length,rows.length+1);
});

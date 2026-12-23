import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {dailyWindow} from '../dist/core/account-daily.js';
import assert from 'node:assert/strict';
import {openPackages} from '../dist/core/app-mcp.js';
import {packageTool,reservations} from '../dist/core/account-package-tools.js';
import {validateAppToolResult} from '../dist/core/app-tool-policy.js';

test('MCP exposes distinct generation tools and verifies the receipt date without accepting a role override',async()=>{
  const dates=['2026-05-31','2026-05-30'];
  const names=['generate_character_schedule','generate_character_diary'];
  const defs=names.map(name=>packageTool(name));
  assert.deepEqual(defs.map(t=>t?.pack),['activity','diary']);
  const {dailyDefinitions}=await import('../dist/core/daily-tools.js');
  const tools=dailyDefinitions({schedule:[dates[0]],diary:dates});
  assert.ok(tools.every(t=>t.description&&!/[\u3400-\u9fff]/.test(t.description)));
  assert.deepEqual(dailyDefinitions({schedule:[],diary:[]}),[]);
  const active=new Set(),received=[];
  const pack=openPackages(tools,active,async calls=>calls.map(c=>{
    received.push(c);
    return {callId:c.callId,value:{status:'saved',day:c.arguments.day}};
  }));
  const signal=AbortSignal.timeout(1000);
  assert.deepEqual(pack.offer().map(t=>t.name),['use_package']);
  await pack.run([{callId:'open',name:'use_package',arguments:{packages:['activity','diary']}}],signal);
  const offered=pack.offer();
  assert.deepEqual(offered.map(t=>t.name),names);
  for(const [i,tool] of offered.entries()){
    assert.ok(tool.validateArguments({day:dates[i]}));
    assert.ok(!tool.validateArguments({day:dates[i],role:'other'}));
    assert.ok(!tool.validateArguments({day:dates[i],manual:true}));
    assert.ok(!tool.validateArguments({day:'2026-02-30'}));
    assert.ok(!tool.validateArguments({day:'2026-05-20'}));
    assert.ok(!validateAppToolResult(tool.name,{day:dates[i]},{status:'saved',day:dates[1-i]}));
    assert.ok(validateAppToolResult(tool.name,{day:dates[i]},{status:'saved',day:dates[i]}));
    assert.ok(!validateAppToolResult(tool.name,{day:dates[i]},{status:'saved',day:dates[i],text:'private'}));
    assert.ok(reservations(tool.name).length);
  }
  assert.ok(!offered[0].validateArguments({day:dates[1]}));
  await assert.rejects(pack.run([{callId:'wrong',name:names[1],arguments:{role:'not-this-role',day:dates[1]}}],signal));
  assert.equal(received.length,0);
  const receipt=await pack.run([{callId:'write',name:names[1],arguments:{day:dates[1]}}],signal);
  assert.deepEqual(receipt[0].value,{status:'saved',day:dates[1]});
  assert.equal(received.length,1);
});


test('saved role, app and generation permissions plus same-day conversation are checked independently',t=>{
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  repo.db.prepare("INSERT INTO imports(digest,summary,conversation_summary,life_summary,apps_summary) VALUES('mock','{}','{}','{}','{}')").run();
  const grants=repo.appGrants(true);
  const set=(role,on)=>repo.save('char',role,repo.get('char',role)?.revision??0,
    {name:role,permissions:{11:true,12:on}},randomUUID(),randomUUID());
  set('a',true);set('b',true);
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  const now=Date.parse('2026-06-02T11:00:00Z'),zone='UTC';
  const add=(role,id,day,text)=>repo.conversations.saveMessages(role,randomUUID(),{action:'append',messages:[{id,
    profile:{role,author:'user',text,createdAt:Date.parse(day+'T10:00:00Z')}}]});
  add('a','first','2026-05-26','the right conversation');
  add('a','second','2026-05-25','manual only');
  add('a','blank','2026-05-27','  ');
  add('b','other','2026-05-28','only b');
  const choices=()=>repo.accountDailyTargets('a',zone,now);
  const check=day=>repo.accountDailyState('a','diary',day,{zone,now,mcp:true});
  assert.deepEqual(choices(),{schedule:['2026-06-02'],diary:['2026-05-26']});
  assert.equal(check('2026-05-28'),'no_history');
  assert.equal(check('2026-05-27'),'no_history');
  set('a',false);
  assert.equal(check('2026-05-26'),'disabled');
  assert.deepEqual(choices(),{schedule:['2026-06-02'],diary:[]});
  set('a',true);
  grants.remove('a','character.schedule.read');
  assert.deepEqual(choices(),{schedule:[],diary:[]});
  assert.equal(check('2026-05-26'),'disabled');
  assert.equal(repo.accountDailyState('a','diary','2026-05-25',{zone,now,mcp:false}),'missing');
  grants.allow('a','character.schedule.read');
  assert.equal(check('2026-05-26'),'missing');
  repo.life.mutate(randomUUID(),[{domain:'diary',role:'a',id:randomUUID(),expectedRevision:0,action:'save',
    payload:{day:'2026-05-26',text:'original entry',createdAt:now}}]);
  assert.equal(check('2026-05-26'),'saved');
  assert.equal(grants.dailySaved('a','diary','2026-05-26'),true);
  assert.equal(grants.dailySaved('b','diary','2026-05-26'),false);
  assert.deepEqual(choices(),{schedule:['2026-06-02'],diary:[]});
});

test('a local seven-day window spans daylight-saving changes and excludes tomorrow',()=>{
  const now=Date.parse('2026-11-04T23:00:00Z');
  const window=(day,offset,manual=false)=>dailyWindow({day,role:'a',kind:'diary',zone:'America/New_York',
    manual,mcp:!manual,time:Date.parse(day+'T20:00:00'+offset)},now);
  assert.deepEqual(window('2026-10-28','-04:00'),{today:'2026-11-04',regular:'2026-11-03'});
  assert.equal(window('2026-10-27','-04:00'),undefined);
  assert.ok(window('2026-10-27','-04:00',true));
  assert.equal(window('2026-11-05','-05:00',true),undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {runToolTurns} from '../dist/b1/tool-turns.js';

const defs=['read_shared_reading_position','create_signed_note','get_garden_status'].map(name=>({
  name,description:'Synthetic '+name,inputSchema:{type:'object',properties:{}},
  validateArguments:value=>Object.keys(value).length===0
}));
const plan={name:'use_package',args:{packages:['reading','notes']}};
function setup(script,active=new Set(),before=()=>defs.map(d=>d.name)){
  const packets=[],executed=[];
  const transport=async(url,req)=>{
    const step=script[packets.length];
    packets.push(JSON.parse(req.body.toString()));
    const message=step?{role:'assistant',tool_calls:[{type:'function',id:'seq'+packets.length,
      function:{name:step.name,arguments:JSON.stringify(step.args??{})}}]}:{role:'assistant',content:'done'};
    return Response.json({choices:[{message,finish_reason:step?'tool_calls':'stop'}]});
  };
  const run=()=>runToolTurns({url:new URL('https://example.test/v1'),model:'fixture',key:'synthetic',stream:false,
    signal:AbortSignal.timeout(5000),transport},defs,async calls=>calls.map(c=>{
      executed.push(c.name);
      return {callId:c.callId,value:{status:'ok',chapter:7}};
    }),()=>{},{},before,active);
  return {run,packets,executed,active};
}
const names=packet=>(packet.tools??[]).map(t=>t.function.name);
test('Account MCP first shows summaries, expands two packages, reads, then writes with the receipt',async()=>{
  const f=setup([plan,defs[0],defs[1]]);
  assert.equal(await f.run(),'done');
  assert.deepEqual(names(f.packets[0]),['use_package']);
  assert.ok(names(f.packets[1]).includes(defs[0].name));
  assert.ok(names(f.packets[1]).includes(defs[1].name));
  assert.ok(!names(f.packets[1]).includes(defs[2].name));
  assert.match(JSON.stringify(f.packets[2].messages),/"chapter\\?":7/);
  assert.deepEqual(f.executed,defs.slice(0,2).map(t=>t.name));
  const next=setup([],f.active,()=>[defs[0].name]);
  await next.run();
  assert.deepEqual(names(next.packets[0]),[defs[0].name]);
});
test('An inactive or revoked MCP tool never reaches the executor',async()=>{
  for(const f of [setup([defs[0]]),setup([defs[0]],new Set(['reading']),()=>[]),
    setup([{name:'use_package',args:{packages:['unknown']}}])]){
    await assert.rejects(f.run());
    assert.deepEqual(f.executed,[]);
  }
});

import {contact} from '../dist/core/account-jobs.js';
import {ConfigRepository} from '../dist/b2/repository.js';

for(const decision of ['send','skip'])test('Idle MCP call needs a verified send decision — '+decision,async t=>{
  const config=new ConfigRepository(':memory:');
  t.after(()=>config.close());
  const base='https://example.test/v1/';
  config.approve(base,0);
  config.activate(config.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
  const time=Date.now()-120000;
  const candidate={key:'last',time,interval:60000,fingerprint:'stable',context:{history:[{author:'user',text:'Good evening'}]}};
  const repo={contactCandidate:()=>candidate};
  const sent=[];
  const transport=async(url,req)=>{
    assert.ok(req.beforeSend());
    const step=[{name:'use_package',args:{packages:['calls']}},{name:'start_voice_call',args:{}}][sent.length];
    sent.push(JSON.parse(req.body.toString()));
    const message=step?{role:'assistant',tool_calls:[{type:'function',id:'seq'+sent.length,
      function:{name:step.name,arguments:JSON.stringify(step.args)}}]}:
      {role:'assistant',content:JSON.stringify({decision,...(decision==='send'&&{text:'Are you free to talk?'})})};
    return Response.json({choices:[{message,finish_reason:step?'tool_calls':'stop'}]});
  };
  const result=await contact({role:'synthetic',zone:'UTC',voiceCall:true,mcp:true},repo,config,transport,()=>true,()=>true);
  assert.equal(sent.length,3);
  assert.deepEqual(names(sent[0]),['use_package']);
  assert.deepEqual(names(sent[1]),['start_voice_call']);
  assert.ok(!names(sent[2]).includes('start_voice_call'));
  if(decision==='skip')assert.deepEqual(result,{});
  else{
    assert.equal(result.voiceCall,true);
    assert.equal(result.message.text,'Are you free to talk?');
    assert.ok(!Object.hasOwn(result.message,'voiceCall'));
  }
});

import {mock} from './sdk-provider.mjs';
import {privateLibraryTools,privateChatTools} from '../dist/core/tool-selection.js';

test('MCP library discovery respects denials and can cross application topics without trigger words',()=>{
  const all=[...defs,{name:'read_notes'},{name:'append_shared_note'}];
  const selected=text=>{
    const input={current:{text},history:[],app:{readingPosition:{title:'Example'}}};
    return privateLibraryTools(all,privateChatTools(all,input),input,true,true).map(d=>d.name);
  };
  assert.ok(selected('We should pick this up again.').includes('read_notes'));
  assert.ok(selected('I had a thought about my notes.').includes('read_shared_reading_position'));
  assert.ok(!selected('Keep this private.').includes('read_notes'));
  assert.ok(!selected('Do not record this.').includes('create_signed_note'));
});

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' handles two separate package discoveries and two operations, preserving all receipts',async()=>{
    const offered=[],packets=[];
    const steps=[{name:'use_package',args:{packages:['reading']}},defs[0],
      {name:'use_package',args:{packages:['notes']}},defs[1]];
    const transport=async(url,request)=>{
      const packet=JSON.parse(request.body.toString()),i=packets.length,step=steps[i];
      packets.push(packet);
      const tools=protocol==='gemini-native'?packet.tools?.[0]?.functionDeclarations:packet.tools;
      offered.push((tools??[]).map(tool=>tool.function?.name??tool.name));
      const body=mock(protocol,true,!!step,false,{name:step?.name,id:'test'+i,args:step?.args??{},text:'done'});
      return new Response(body,{headers:{'content-type':'text/event-stream'}});
    };
    const result=await runToolTurns({protocol,url:new URL('https://example.test/v1'),model:'fixture',key:'synthetic',stream:true,
      signal:AbortSignal.timeout(5000),transport},defs,async calls=>calls.map(c=>({callId:c.callId,value:{status:'recorded',chapter:'Original text'}})),
      ()=>{},{},()=>defs.map(d=>d.name),new Set());
    assert.equal(result,'done');
    assert.deepEqual(offered[0],['use_package']);
    assert.ok(offered[1].includes(defs[0].name));
    assert.ok(!offered[2].includes(defs[1].name));
    assert.ok(offered[3].includes(defs[1].name));
    assert.ok(!offered[3].includes('use_package'));
    assert.deepEqual(offered[4],[]);
    assert.match(JSON.stringify(packets[4]),/Original text/);
  });
}
test('An opener receipt cannot expose an unavailable tool from the same package',async()=>{
  defs.push({...defs[1],name:'read_notes'});
  try{
    const f=setup([plan],new Set(),()=>defs.slice(0,2).map(d=>d.name));
    await f.run();
    assert.doesNotMatch(JSON.stringify(f.packets[1]),/read_notes/);
  }finally{defs.pop();}
});

import {decideSense} from '../dist/core/sense-decision.js';
test('A foreground observation may open the same voice package, a refusal keeps it closed',async t=>{
  const models=new ConfigRepository(':memory:');
  t.after(()=>models.close());
  const base='https://example.test/v1/';
  models.approve(base,0);
  models.activate(models.save({base,key:'test-synthetic-key',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
  for(const refused of ['', '不要打电话','我拒接来电','请勿给我打电话','不许给我打电话']){
    const packets=[],now=Date.now();
    const repo={senseCandidate:()=>({key:'stable',context:{history:[{author:'user',text:refused||'Hello'}]}})};
    const transport=async(url,req)=>{
      assert.ok(req.beforeSend());
      const index=packets.length;
      packets.push(JSON.parse(req.body.toString()));
      const step=!refused&&[{name:'use_package',args:{packages:['calls']}},{name:'start_voice_call',args:{}}][index];
      return new Response(mock('openai-compatible',false,!!step,false,
        {...step,id:'test'+index,text:'{"decision":"send","text":"Hello"}'}),{headers:{'content-type':'application/json'}});
    };
    const result=await decideSense('a','UTC',[{id:'sample',kind:'activity',reason:'changed',at:now,data:{steps:1}}],
      repo,models,transport,undefined,()=>true,AbortSignal.timeout(6000),undefined,undefined,{mcp:true,voiceCall:true});
    assert.equal(packets.length,refused?1:3);
    assert.equal(result.voiceCall,refused?undefined:true);
    assert.equal(result.message.text,'Hello');
    if(refused)assert.ok(!JSON.stringify(packets[0].tools??[]).includes('calls'));
  }
});

test('Idle calls respect explicit refusals in recent history',async t=>{
  const config=new ConfigRepository(':memory:');
  t.after(()=>config.close());
  const base='https://example.test/v1/';
  config.approve(base,0);
  config.activate(config.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
  for(const text of ['不许给我打电话','请勿给我打电话','我拒接来电']){
    const candidate={key:'idle',time:Date.now()-120000,interval:60000,fingerprint:'stable',
      context:{history:[{author:'user',text},{author:'char',text:'OK'}]}};
    const packets=[];
    const transport=async(url,req)=>{
      assert.ok(req.beforeSend());
      packets.push(JSON.parse(req.body.toString()));
      return new Response(mock('openai-compatible',false,false,false,{text:'{"decision":"send","text":"Hello"}'}));
    };
    const result=await contact({role:'synthetic',zone:'UTC',mcp:true,voiceCall:true},
      {contactCandidate:()=>candidate},config,transport,()=>true,()=>true);
    assert.equal(packets.length,1);
    assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/"calls"|start_voice_call/);
    assert.equal(result.voiceCall,undefined);
  }
});

test('Idle contact cannot invite after a game refusal, including through a legacy reply field',async t=>{
  const config=new ConfigRepository(':memory:');
  t.after(()=>config.close());
  const base='https://example.test/v1/';
  config.approve(base,0);
  config.activate(config.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
  const context={history:[{author:'user',text:'不要邀请我玩酒局'},{author:'char',text:'好'}]};
  const candidate={key:'idle',time:Date.now()-120000,interval:60000,fingerprint:'stable',context};
  const packets=[],invitations=[];
  const transport=async(url,req)=>{
    assert.ok(req.beforeSend());
    packets.push(JSON.parse(req.body.toString()));
    const text=JSON.stringify({decision:'send',text:'Hello',amberAction:'invite'});
    return new Response(mock('openai-compatible',false,false,false,{text}));
  };
  const bar={snapshot:()=>({canInvite:true,current:()=>true,context:{},invite:()=>invitations.push('game')})};
  const result=await contact({role:'synthetic',zone:'UTC',mcp:true},{contactCandidate:()=>candidate},config,
    transport,()=>true,()=>true,undefined,undefined,bar);
  assert.equal(packets.length,1);
  assert.doesNotMatch(JSON.stringify(packets[0].tools??[]),/invite_amber|\bgame\b/);
  assert.deepEqual(invitations,[]);
  assert.ok(!result.message?.amberCard);
});

test('An idle skip discards a proposed signed note before issuing a delivery receipt',async t=>{
  const config=new ConfigRepository(':memory:');
  t.after(()=>config.close());
  const base='https://example.test/v1/';
  config.approve(base,0);
  config.activate(config.save({base,key:'synthetic-only',model:'fixture',parameters:{},protocol:'openai-compatible',label:'local'},1),2);
  const candidate={key:'last',time:Date.now()-120000,interval:60000,fingerprint:'stable',context:{history:[{author:'user',text:'Swimming tomorrow.'}]}};
  const repo={contactCandidate:()=>candidate,outreachAccess:()=>({notes:true}),noteGrant:()=>assert.fail('Never issue a receipt on skip')};
  const sent=[];
  const transport=async(url,req)=>{
    assert.ok(req.beforeSend());
    const step=[{name:'use_package',args:{packages:['notes']}},{name:'create_signed_note',args:{title:'Packing',text:'Swim cap'}}][sent.length];
    sent.push(JSON.parse(req.body.toString()));
    return new Response(mock('openai-compatible',false,!!step,false,{...step,id:'step'+sent.length,text:'{"decision":"skip"}'}));
  };
  const result=await contact({role:'synthetic',zone:'UTC',mcp:true,proactiveActions:true},
    repo,config,transport,()=>true,()=>true,undefined,undefined,undefined,'synthetic-session');
  assert.equal(sent.length,3);
  assert.match(JSON.stringify(sent[2]),/pending_delivery/);
  assert.deepEqual(result,{});
});

for(const mode of ['incomplete','cancelled','grant removed','duplicate id'])test('MCP rejects '+mode+' execution results',async()=>{
  const {openPackages}=await import('../dist/core/app-mcp.js');
  const controller=new AbortController();
  let invoked=false;
  const pkg=openPackages(defs,new Set(['reading','notes']),async calls=>{
    invoked=true;
    if(mode==='cancelled')controller.abort();
    if(mode==='grant removed')pkg.offer([]);
    if(mode==='incomplete')return [];
    return calls.map(({callId})=>({callId,value:{status:'ok'}}));
  });
  pkg.offer();
  const jobs=defs.slice(0,2).map(({name},index)=>({name,callId:mode==='duplicate id'?'a':String(index),arguments:{}}));
  await assert.rejects(pkg.run(jobs,controller.signal));
  assert.equal(invoked,mode!=='duplicate id');
});

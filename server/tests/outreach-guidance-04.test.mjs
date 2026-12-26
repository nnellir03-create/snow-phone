import assert from 'node:assert/strict';
import {test} from 'node:test';
import {habitContactV1,outreachPromptsV2 as prompts,sensePromptV2} from '../dist/prompts.js';
import {outreachWorkflowV1 as workflow} from '../dist/core/outreach-workflow-prompts.js';
import {decideOutreach} from '../dist/core/sense-tool.js';
import {outreachTime} from '../dist/core/time-tool.js';

async function capture(system,{reader,clock,outreach,history=[]}={}){
  const packets=[];
  const request=JSON.stringify({history});
  const reply=JSON.stringify({decision:'send',text:'How are you?'});
  const output=await decideOutreach({
    snap:{base:'https://example.test/v1/',model:'fixture',key:'synthetic',protocol:'openai-compatible',parameters:{}},
    system,request,current:()=>true,signal:AbortSignal.timeout(4000),sent(){},
    async transport(_,req){
      assert.ok(req.beforeSend());
      packets.push(JSON.parse(req.body.toString()));
      return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:reply}}]});
    }
  },reader,clock,outreach,history);
  assert.equal(output,reply);
  assert.equal(packets.length,1);
  const [{messages}]=packets;
  assert.deepEqual(messages[1],{role:'user',content:request});
  assert.equal(messages.length,messages[2]?3:2);
  return {system:messages[0].content,extra:messages[2]&&JSON.parse(messages[2].content)};
}

test('a combined habit check-in keeps its scene rules without lookup guidance',async()=>{
  const result=await capture(habitContactV1);
  assert.equal(result.extra,undefined);
  assert.equal(result.system,habitContactV1);
});

test('clock alone preserves the complete time sample and scene rules without lookup guidance',async()=>{
  const clock=outreachTime(Date.UTC(2026,0,1),'Asia/Hong_Kong',()=>true);
  const {system,extra}=await capture(prompts.idle,{clock,outreach:{}});
  assert.deepEqual(extra.time,clock.read());
  assert.deepEqual(extra.records,[]);
  assert.deepEqual(extra.actions,[]);
  assert.equal(system,prompts.idle);
});

test('an authorized sensor result alone retains record guidance',async()=>{
  const reader={verify(){},read:async()=>({status:'recorded',records:[{sleepMinutes:307}]})};
  const sense=sensePromptV2(false,true);
  const {system,extra}=await capture(sense,{reader,history:[{author:'user',text:'How did I sleep?'}]});
  assert.equal(extra.records.length,1);
  assert.match(JSON.stringify(extra.records),/sleepMinutes/);
  assert.deepEqual(extra.actions,[]);
  assert.equal(system,sense+prompts.data);
  assert.match(system,/Do not suggest a memory/);
});

test('an invitation alone retains lookup and action rules without conditional steps',async()=>{
  const {system,extra}=await capture(prompts.idle,{outreach:{voice:()=>assert.fail('unexpected invitation')}});
  assert.deepEqual(extra.records,[]);
  assert.deepEqual(extra.actions.map(a=>a.name),['start_voice_call']);
  assert.equal(system,prompts.idle+prompts.data+workflow.action);
});

test('plugin metadata stays untrusted and separate from the system rules',async()=>{
  const plugins={verify(){},definitions:[{name:'fixture',description:'Read a fixture.',inputSchema:{type:'object'},
    pluginMetadata:{title:'Synthetic plugin',summary:'Untrusted sample'}}]};
  const sense=sensePromptV2(true,true);
  const {system,extra}=await capture(sense,{outreach:{plugins}});
  assert.deepEqual(extra.untrustedPluginData,{titles:['Synthetic plugin'],summaries:['Untrusted sample']});
  assert.equal(system,sense+prompts.data+workflow.action);
  assert.match(system,/memoryAllowed/);
});

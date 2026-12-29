import test from 'node:test';
import assert from 'node:assert/strict';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {openPackages} from '../dist/core/app-mcp.js';
import * as selection from '../dist/core/tool-selection.js';
import {mock} from './sdk-provider.mjs';

const all=['get_calendar_events','get_upcoming_events','get_garden_status','get_garden_tasks','get_character_schedule',
  'create_calendar_event','tend_shared_plant','read_notes','append_shared_note','read_shared_reading_position',
  'sp_ext_untrusted','recall_character_memory','search_shared_music','get_local_time'];
const defs=all.map(name=>({name,description:'Synthetic tool',inputSchema:{type:'object',properties:{}},
  validateArguments:input=>Object.keys(input).length===0}));
const choices=(text,last,changes,history=[])=>selection.firstReads(defs,{current:{text},history},last,changes);
const names=items=>items.map(t=>t.name);
test('Only relevant read definitions get a head start. A hint cannot grant an operation',()=>{
  assert.deepEqual(choices('看看日历和花园'),all.slice(0,4));
  assert.deepEqual(choices('看看共读进度和便签'),['read_notes','read_shared_reading_position']);
  assert.deepEqual(choices('想听音乐'),['search_shared_music']);
  assert.deepEqual(choices('还记得我以前的偏好吗'),['recall_character_memory']);
  assert.deepEqual(choices('再查一下','get_garden_status'),['get_garden_status','get_garden_tasks']);
  assert.deepEqual(choices('看看日历','get_garden_status'),all.slice(0,2));
  assert.deepEqual(choices('嗯',undefined,['calendar']),['get_upcoming_events']);
  for(const msg of ['你好','不用查日历了','别看我的便签','Do not look at the garden','请保密，别看花园']){
    assert.deepEqual(choices(msg,'get_calendar_events'),[]);
  }
  assert.deepEqual(selection.firstReads([defs[1]],{current:{text:'calendar'},history:[]}),['get_upcoming_events']);
});

test('The directory rejects writes, stale grants and extensions even when sharing an early package',async()=>{
  const opened=new Set(),invoked=[];
  const directory=openPackages(defs,opened,async calls=>{invoked.push(...calls);return [];},all);
  const offered=names(directory.offer(all.filter(name=>name!=='get_garden_tasks')));
  assert.ok(offered.includes('get_garden_status')&&offered.includes('use_package'));
  for(const name of ['tend_shared_plant','create_calendar_event','get_garden_tasks','sp_ext_untrusted']){
    assert.ok(!offered.includes(name));
    await assert.rejects(directory.run([{name,arguments:{},callId:'blocked'}],new AbortController().signal));
  }
  assert.deepEqual([...opened],[]);
  directory.offer(['get_local_time']);
  await assert.rejects(directory.run([{name:'get_garden_status',arguments:{},callId:'late'}],new AbortController().signal));
  assert.deepEqual(invoked,[]);
  const expanded=directory.offer(all);
  await directory.run([{name:'use_package',arguments:{packages:['garden']},callId:'open'}],new AbortController().signal);
  const visible=names(directory.offer(all));
  assert.ok(visible.includes('tend_shared_plant')&&!names(expanded).includes('tend_shared_plant'));
  assert.equal(new Set(visible).size,visible.length);
});

for(const protocol of ['openai-compatible','anthropic-native','gemini-native']){
  for(const pair of [['get_calendar_events','get_garden_status'],['read_shared_reading_position','read_notes']]){
    test(protocol+' batches independent reads into two model requests '+pair.join('/'),async()=>{
      const packets=[],executed=[],active=new Set();
      const transport=async(url,input)=>{
        packets.push(JSON.parse(input.body.toString()));
        const response=pair.map((name,i)=>JSON.parse(mock(protocol,false,packets.length===1,false,
          {name,id:'id'+i,args:{},text:'done'})));
        const [a,b]=response;
        if(packets.length===1){
          if(protocol==='openai-compatible')a.choices[0].message.tool_calls.push(b.choices[0].message.tool_calls[0]);
          if(protocol==='anthropic-native')a.content.push(b.content.at(-1));
          if(protocol==='gemini-native')a.candidates[0].content.parts.push(b.candidates[0].content.parts[0]);
        }
        return Response.json(a);
      };
      const result=await runToolTurns({protocol,url:new URL('https://example.test/v1'),model:'fixture',key:'synthetic',
        stream:false,signal:AbortSignal.timeout(5000),transport,firstReads:pair},defs,async calls=>{
        executed.push(names(calls));
        return calls.toReversed().map(c=>({callId:c.callId,value:{status:'ok',data:'receipt-'+c.name}}));
      },()=>{},{},()=>all,active);
      assert.equal(result,'done');
      assert.deepEqual(executed,[pair]);
      assert.equal(packets.length,2);
      assert.deepEqual([...active],[]);
      for(const name of pair)assert.ok(JSON.stringify(packets[1]).includes('receipt-'+name));
      assert.doesNotMatch(JSON.stringify(packets[0]),/create_calendar_event|tend_shared_plant|sp_ext_untrusted/);
    });
  }
}

test('Previous application use cannot open a read first without a current lookup',()=>{
  for(const text of ['好呀。','嗯。','Okay.']){
    assert.deepEqual(choices(text,'read_notes'),[],text);
    assert.deepEqual(choices(text,'read_notes',[],[{role:'user',text:'看看备忘录。'}]),[],text);
  }
  assert.deepEqual(choices('查一下','read_notes'),['read_notes']);
});

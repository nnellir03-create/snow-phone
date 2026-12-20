import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
const source=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const expose=messages=>{
 const capture=source.slice(source.indexOf('const activityNames='),source.indexOf('function offlineNoteSummary('));
 assert.match(capture,/function collectAutoMedia/);
 const sandbox={messages};
 vm.runInNewContext("const budgetText=(zh,en)=>en,localDay=()=>1,systemLocale=()=>'en',esc=x=>x.replaceAll('<','&lt;'),legacyStore={readState:()=>({messages})};"+capture+
  ';globalThis.summary=()=>autoMediaSummary([{id:"a",name:"A"}])+activitySummary([{id:"a",name:"A"}],[]);',sandbox);
 return sandbox;
};
test('Automatic media readback distinguishes generated, attached, failed, manual and revoked',()=>{
 const m={role:'a',author:'char',createdAt:10,charMedia:{id:'a',kind:'voice',status:'done'},generatedVoice:{base64:'secret-sound'}};
 const s=expose([m,m,{...m,role:'otherRole'},{...m,revoked:true},{...m,author:'user'}, {...m,charMedia:undefined},
  {...m,charMedia:{id:'b',kind:'image',generated:true,status:'failed',description:'sensitive prompt'}},
  {...m,charMedia:{id:'c',kind:'image',status:'done'}}]).summary();
 assert.match(s,/Auto voice.*Selected 1.*Generated 1.*Saved 1/);
 assert.match(s,/Auto image.*Selected 2.*Generated 1.*Saved 0/);
 assert.doesNotMatch(s,/secret-sound|sensitive prompt|otherRole/);
});
test('Activity pairs media with the correct character, turn and attempt, including a later bubble',()=>{
 const receipt={role:'a',author:'char',turnId:'x',attemptId:'active',createdAt:5,
   agentActivity:{time:5,calls:2,actions:[],offered:['select_image_reply']}};
 const media={role:'a',author:'char',turnId:'x',attemptId:'active',createdAt:8,photo:'secret-file',
   charMedia:{kind:'image',id:'one',description:'synthetic-private-description',status:'done'}};
 const summary=messages=>expose(messages).summary().split('data-agent-activity').at(-1);
 const actual=summary([receipt,media]);
 assert.match(actual,/Chat · Auto image · Saved/);
 assert.doesNotMatch(actual,/secret-file|synthetic-private-description|Not chosen/);
 for(const other of [{role:'b'},{turnId:'other'},{attemptId:'previous'},{author:'user'},{revoked:true}]){
   assert.doesNotMatch(summary([receipt,{...media,...other}]),/Auto image · Saved/);
 }
 assert.match(summary([receipt,{...media,photo:undefined}]),/Auto image · Unconfirmed/);
});
test('Activity distinguishes failed, pending and cancelled media from a saved note in the same turn',()=>{
 const r={time:1,offered:['select_voice_reply','create_signed_note'],actions:[{tool:'create_signed_note',outcome:'saved'}],note:'receipt'};
 for(const [status,label] of [['failed','Failed'],['pending','Awaiting receipt'],['cancelled','Cancelled']]){
   const row={role:'a',author:'char',turnId:'x',attemptId:'voice',createdAt:1,agentActivity:r,
     charMedia:{id:'one',kind:'voice',status,generated:true}};
   const text=expose([row,row]).summary().split('data-agent-activity').at(-1);
   assert.ok(text.includes('Auto voice · '+label),status);
   assert.equal(text.split('New note · Saved').length-1,1);
   assert.doesNotMatch(text,/Auto voice · Saved|Not chosen/);
 }
});
test('Tool statistics ignore passive reads and strip arguments and unexpected labels',async()=>{
 const env=expose([]),job={message:{role:'a',text:'sensitive chat'}};
 const handlers=new Map([['get_upcoming_events',async()=>({events:[{title:'test-data'}]})],
  ['create_signed_note',async()=>({status:'ok',noteId:'secret'})],['rogue',async()=>({status:'ok'})]]);
 env.watchActions(handlers,job);
 await handlers.get('get_upcoming_events')({},null);
 await handlers.get('create_signed_note')({text:'sensitive draft'},null,{deadline:40});
 const r=env.activityReceipt(job,{offeredActions:['create_signed_note','rogue'],noteTool:'receipt',calls:2});
 assert.equal(r.actions.length,1);
 assert.equal(r.actions[0].outcome,'saved');
 assert.doesNotMatch(JSON.stringify(r),/test-data|rogue|secret|sensitive|draft/);
 const m={role:'a',author:'char',turnId:'t',attemptId:'a',createdAt:10,agentActivity:r};
 env.messages.push(m,m,{...m,role:'otherRole'},{...m,agentActivity:{...r,actions:[{tool:'<bad>',outcome:'evil'}]},attemptId:'other'});
 const summary=env.summary();
 assert.doesNotMatch(summary,/test-data|secret|sensitive|draft|evil|<bad>|otherRole/);
 assert.match(summary,/New note/);
 assert.equal((summary.match(/New note.+?Saved/g)??[]).length,1);
});

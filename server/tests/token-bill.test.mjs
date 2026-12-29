import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {callModel} from '../dist/b1/client.js';
import {runToolTurns} from '../dist/b1/tool-turns.js';
import {TokenBill} from '../dist/core/token-bill.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {createCore} from '../dist/core/app.js';
import {mock} from './sdk-provider.mjs';
import {MemoryExtractor} from '../dist/memory/jobs.js';

const config={label:'Fixture',model:'test-v1',protocol:'openai-compatible',key:'fixture-private-key'};
const reply=(usage)=>Response.json({choices:[{message:{content:'Private output'}}],usage});
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  const bill=new TokenBill(db,id=>id==='a'?'Test role':undefined);
  const task=(extra={},cfg=config)=>bill.task('private-chat',cfg,{role:'a',...extra});
  function request(meter=task(),send=()=>reply()){
    return {meter,url:new URL('https://model.example.test/v1/chat/completions'),model:config.model,key:config.key,
      messages:[{role:'system',content:'UNSAVED SYSTEM'},{role:'user',content:'UNSAVED PRIVATE MESSAGE'}],
      onHeaders(){},onProgress(){},stream:false,signal:AbortSignal.timeout(4000),
      transport:async(url,req)=>{if(req.beforeSend&&!req.beforeSend())throw Error('cancelled');return send(req);}};
  }
  return {db,bill,task,request};
}

test('one task with two provider rounds and one local tool produces exactly two private summaries',async t=>{
  const {task,bill,request,db}=fixture(t);
  const meter=task();let count=0,tools=0;
  const response=await runToolTurns(request(meter,req=>{
    count++;
    if(count===1)return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[
      {id:'t1',type:'function',function:{name:'read_note',arguments:'{}'}}]}}],usage:{prompt_tokens:150,completion_tokens:5,total_tokens:155,
      prompt_tokens_details:{cached_tokens:100}}});
    assert.match(Buffer.from(req.body).toString(),/UNSAVED TOOL VALUE/);
    return reply({prompt_tokens:187,completion_tokens:2,total_tokens:189});
  }),[{name:'read_note',description:'Read the selected note.',inputSchema:{type:'object',properties:{}},validateArguments:()=>true}],
  async calls=>{tools++;return [{callId:calls[0].callId,value:{result:'UNSAVED TOOL VALUE'}}]},()=>{});
  assert.equal(response,'Private output');
  assert.equal(count,2);
  assert.equal(tools,1);
  const rows=bill.list();
  assert.equal(rows.length,2);
  assert.equal(rows[0].task,rows[1].task);
  assert.notEqual(rows[0].id,rows[1].id);
  assert.deepEqual(rows.map(r=>r.round),[2,1]);
  assert.equal(rows[0].role,'Test role');
  assert.equal(rows[1].usage.cacheRead,100);
  assert.equal(rows[1].usage.total,155);
  assert.equal(rows[1].usage.cacheWrite,undefined);
  assert.ok(rows[0].parts.tools>0);
  assert.ok(rows[0].bytes>rows[1].bytes);
  assert.equal(rows[1].tool,true);
  assert.equal(rows[0].tool,true);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM model_requests').all()),/UNSAVED|fixture-private-key|Private output|example.test|read_note|Bearer|cost|price/i);
});

for(const protocol of ['openai-compatible','gemini-native','anthropic-native'])
  test('Tool estimate matches the serialized declaration for '+protocol,async t=>{
    const {request,task,bill}=fixture(t);
    const meter=task({}, {...config,protocol});
    let sent;
    const input=request(meter,req=>{
      sent=JSON.parse(req.body);
      return new Response(mock(protocol,false,false,false,{text:'Hello'}),{headers:{'content-type':'application/json'}});
    });
    await callModel({...input,protocol,nativeFeatures:{tools:[{
      name:'read_item',description:'Read the item selected by the user.',
      inputSchema:{type:'object',properties:{},additionalProperties:false}
    }]}});
    const [row]=bill.list();
    assert.ok(sent.tools.length);
    assert.equal(row.parts.tools,Math.ceil(Buffer.byteLength(JSON.stringify(sent.tools))/3));
    assert.equal(row.bytes,Buffer.byteLength(JSON.stringify(sent)));
    assert.doesNotMatch(JSON.stringify(row),/read_item|selected by the user/);
  });

test('preflight refusals create no rows, confirmed refusals and unknown results stay distinct',async t=>{
  const {bill,request}=fixture(t);
  await assert.rejects(callModel({...request(),transport:async()=>{throw Error('rejected before dispatch')}}));
  assert.deepEqual(bill.list(),[]);
  for(const status of [429,504]){
    await assert.rejects(callModel(request(undefined,()=>new Response('',{status}))));
  }
  await assert.rejects(callModel(request(undefined,()=>{throw Error('UNSAVED NETWORK ERROR')})));
  await callModel(request());
  assert.deepEqual(bill.list().map(r=>r.status),['ok','unknown','unknown','failed']);
  assert.deepEqual(bill.list()[0].usage,{});
  assert.doesNotMatch(JSON.stringify(bill.list()),/UNSAVED/);
});

test('only last 30 dispatches survive, stale completions do not reinsert or touch task data',async t=>{
  const {bill,request,task,db}=fixture(t);
  db.exec("CREATE TABLE daily_runs(k TEXT); INSERT INTO daily_runs VALUES('active'); CREATE TABLE daily_usage(n INTEGER); INSERT INTO daily_usage VALUES(31)");
  const hold=Promise.withResolvers(),started=Promise.withResolvers();
  const first=callModel(request(task(),()=>{started.resolve();return hold.promise}));
  await started.promise;
  assert.equal(bill.list()[0].status,'running');
  const ids=[];
  for(let i=0;i<30;i++){
    const id=randomUUID();ids.push(id);
    await callModel(request(task({id})));
  }
  hold.resolve(reply({prompt_tokens:999}));await first;
  assert.deepEqual(bill.list().map(r=>r.task),ids.reverse());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM model_requests').get().n,30);
  assert.equal(db.prepare('SELECT n FROM daily_usage').get().n,31);
  assert.equal(db.prepare('SELECT k FROM daily_runs').get().k,'active');
  assert.deepEqual(new TokenBill(db,()=> 'Test role').list(),bill.list());
});

test('stream and nonstream counters preserve cache reads, writes, zero and missing values without summing twice',async t=>{
  const {task,bill,request}=fixture(t);
  for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
    for(const stream of [true,false]){
      const usage=protocol==='openai-compatible'?{prompt_tokens:7,completion_tokens:3,total_tokens:10,prompt_tokens_details:{cached_tokens:4}}:
        protocol==='gemini-native'?{promptTokenCount:7,candidatesTokenCount:3,totalTokenCount:10,cachedContentTokenCount:4}:
        {input_tokens:7,output_tokens:3,cache_read_input_tokens:4,cache_creation_input_tokens:0};
      const frames=[];
      const text=mock(protocol,stream,false,false,{text:'UNSAVED'});
      const packets=stream?text.trim().split('\n\n').map(s=>s.slice(6)):[text];
      for(const packet of packets){
        if(packet==='[DONE]'){frames.push(packet);continue;}
        const data=JSON.parse(packet);
        if(data.usageMetadata)data.usageMetadata=usage;
        if(data.usage){
          if(stream&&protocol==='anthropic-native'){
            const {output_tokens,...start}=usage;
            frames.unshift(JSON.stringify({type:'message_start',message:{usage:start}}));
            data.usage={output_tokens};
          }else data.usage=usage;
        }
        frames.push(JSON.stringify(data));
      }
      const send=()=>stream?new Response(frames.map(p=>'data: '+p+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}}):
        Response.json(JSON.parse(frames[0]));
      const meter=task({}, {...config,protocol});
      await callModel({...request(meter,send),protocol,stream});
      const entry=bill.list()[0];
      assert.equal(entry.protocol,protocol);
      assert.deepEqual(entry.usage,protocol==='anthropic-native'?{input:7,output:3,cacheRead:4,cacheWrite:0}:
        {input:7,output:3,total:10,cacheRead:4});
      assert.equal(entry.status,'ok');
    }
  }
  assert.equal(bill.list().length,6);
});

test('persistence acknowledgements change only the final successful request and never consume extra calls',async t=>{
  const {task,bill,request,db}=fixture(t);
  const meter=task();
  await callModel(request(meter));await callModel(request(meter));
  assert.equal(bill.result(meter.id,'save_failed',true),false);
  meter.result('pending');
  assert.equal(bill.result(meter.id,'save_failed',true),true);
  assert.deepEqual(bill.list().map(r=>[r.status,r.outcome]),[['ok','save_failed'],['ok',null]]);
  assert.equal(bill.result(meter.id,'saved',true),true);
  assert.equal(bill.result(meter.id,'save_failed',true),false);
  assert.equal(bill.list().length,2);
  assert.equal(bill.list()[0].outcome,'saved');
  const orphan=task().round();
  await orphan.wrap(async(_url,init)=>{init.beforeSend();return reply();})(new URL('https://fixture.test'),{signal:new AbortController().signal});
  const reopened=new TokenBill(db,()=>undefined);
  assert.equal(reopened.list()[0].status,'unknown');
  assert.equal(reopened.list()[0].role,undefined);
});

test('TTS, STT and image generation are separate requests, catalog reads and image downloads are excluded',async t=>{
  const repository=new ConfigRepository(':memory:');
  const bill=repository.enableBill(id=>id==='a'?'Synthetic A':undefined);
  const port=8765,bootstrap=randomUUID(),origin='http://127.0.0.1:8765',host='127.0.0.1:8765';
  const base='https://provider.example.test/v1/',calls=[];
  const app=createCore({port,bootstrap,repository,approveAddress:async()=>{},transport:async(url,req)=>{
    assert.ok(!req.beforeSend||req.beforeSend());
    calls.push(req.method);
    if(url.hostname==='cdn.example.test')return new Response(Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII=','base64'),{headers:{'content-type':'image/png'}});
    if(url.pathname.endsWith('/models'))return Response.json({data:[{id:'img-test'}]});
    if(url.pathname.endsWith('/images/generations'))return Response.json({
      usage:{input_tokens:4,output_tokens:5,total_tokens:9},data:[{url:'https://cdn.example.test/UNSAVED.png'}]});
    if(url.pathname.endsWith('/speech-to-text'))return Response.json({text:'UNSAVED',usage:{input_tokens:5,output_tokens:0}});
    return new Response(Uint8Array.of(255,251,144,100),{headers:{'Content-Type':'audio/mpeg'}});
  }});
  t.after(()=>app.close());
  const auth=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(auth.statusCode,200);
  const headers={host,origin,cookie:auth.headers['set-cookie'].split(';')[0],'x-snow-csrf':auth.json().csrf,'x-sp-bill-role':'a','x-sp-bill-purpose':'UNSAVED'};
  const post=async(path,payload,extra={})=>{
    const result=await app.inject({method:'POST',url:'/api/v1/b2/'+path,headers:{...headers,...extra},payload});
    assert.equal(result.statusCode,200,result.body);return result.json();
  };
  for(const capability of ['tts','stt']){
    const r=await post('voice/settings',{revision:repository.voice.read().revision,base,capability,label:capability,
      protocol:'elevenlabs-native',key:config.key,model:capability+'-model',voiceId:capability==='tts'?'test-voice':undefined});
    await post('voice/settings/'+r.id+'/activate',{revision:repository.voice.read().revision});
  }
  const picture=await post('image/settings',{base,...config,revision:0,parameters:{}});
  const imageId=picture.configs[0].id;
  await post('image/settings/'+imageId+'/activate',{revision:1});
  await post('image/catalog',{revision:2,base,id:imageId});
  const stale=await app.inject({method:'POST',url:'/api/v1/b2/image/generate',headers,
    payload:{attemptId:randomUUID(),prompt:'UNSAVED',expectedRevision:1}});
  assert.equal(stale.statusCode,409);
  assert.match(stale.body,/image_config_changed/);
  assert.equal(bill.list().length,0);
  await post('voice/tts',{attemptId:randomUUID(),text:'UNSAVED'},{'x-sp-bill-source':'test','x-sp-bill-purpose':'voice-preview'});
  await post('voice/stt',{attemptId:randomUUID(),mime:'audio/webm',audio:Buffer.from([26,69,223,163,1,2]).toString('base64')});
  await post('image/generate',{attemptId:randomUUID(),prompt:'UNSAVED'},{'x-sp-bill-source':'chat','x-sp-bill-purpose':'private-chat-image'});
  const rows=bill.list();
  assert.deepEqual(calls,['GET','POST','POST','POST','GET']);
  assert.deepEqual(rows.map(r=>r.purpose),['private-chat-image',undefined,'voice-preview']);
  assert.deepEqual(rows.map(r=>[r.scene,r.source,r.usage]),[
    ['image-generate','chat',{input:4,output:5,total:9}],['voice-stt','app',{input:5,output:0}],['voice-tts','test',{}]]);
  assert.ok(rows.every(r=>r.status==='ok'&&r.role==='Synthetic A'&&r.bytes>0));
  assert.doesNotMatch(JSON.stringify(rows),/UNSAVED|fixture-private-key|provider\.example|cdn\.example/);
});

test('a ledger write fault never escapes a transport callback or turns a completed reply into a retry',async t=>{
  const {bill,request,task,db}=fixture(t);
  const meter=task(),packet=request(meter);
  const attempt=meter.round();
  db.exec('PRAGMA query_only=ON');
  let sent=false;
  await assert.rejects(attempt.wrap(async(_url,input)=>{
    if(input.beforeSend()===false)throw Error('dispatch refused');
    sent=true;return reply();
  })(packet.url,packet),/dispatch refused/);
  assert.equal(sent,false);
  db.exec('PRAGMA query_only=OFF');
  const next=task();
  const value=await callModel(request(next,()=>{
    db.exec('PRAGMA query_only=ON');
    return reply();
  }));
  assert.equal(value,'Private output');
  assert.doesNotThrow(()=>next.result('pending'));
  db.exec('PRAGMA query_only=OFF');
  assert.equal(bill.list().length,1);
  assert.equal(new TokenBill(db,()=>undefined).list()[0].status,'unknown');
});

test('cancellation at final authorization and cancellation after dispatch have different costs',async t=>{
  const {bill,request,task}=fixture(t);
  const meter=task(),packet=request(meter);
  const attempt=meter.round();
  await assert.rejects(attempt.wrap(async(_url,input)=>{
    if(!input.beforeSend())throw Error('revoked');
    return reply();
  })(packet.url,{...packet,beforeSend:()=>false}),/revoked/);
  assert.deepEqual(bill.list(),[]);
  const controller=new AbortController();
  await assert.rejects(callModel({...request(undefined,()=>{
    controller.abort();throw controller.signal.reason;
  }),signal:controller.signal}));
  assert.deepEqual(bill.list().map(r=>r.status),['unknown']);
});

test('memory organization identifies its role without disclosing the message or the extracted notes',async t=>{
  const {bill}=fixture(t);
  const settings={...config,base:'https://provider.example.test/v1/',parameters:{}};
  const repository={bill,snapshot:()=>settings};
  const extractor=new MemoryExtractor(repository,async(_url,init)=>{
    assert.ok(init.beforeSend());
    return Response.json({choices:[{message:{content:JSON.stringify([{title:'UNSAVED NOTE',content:'UNSAVED',
      domain:'fact',importance:3,sources:['test']}])}}],usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7}});
  });
  const output=await extractor.extract([{id:'test',text:'UNSAVED MEMORY INPUT',revision:1,author:'user'}],
    {role:'a',job:randomUUID(),check:()=>true});
  assert.equal(output.length,1);
  assert.deepEqual(bill.list().map(r=>[r.source,r.scene,r.role,r.usage.total]),[['memory','memory-organize','Test role',7]]);
  assert.doesNotMatch(JSON.stringify(bill.list()),/UNSAVED|fixture-private-key/i);
});

test('only valid account task identifiers can trigger a browser save acknowledgement',async()=>{
  const seen=[];
  const page={location:{protocol:'http:',hostname:'127.0.0.1'},AbortSignal,
    fetch:async(path,init)=>{
      seen.push([path,init.body]);
      return Response.json({csrf:'synthetic',updated:true});
    }};
  vm.runInNewContext(readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8'),page);
  const client=page.SnowPhoneModelClient,task=randomUUID();
  await client.billResult(task,'saved');
  client.accountTools=true;
  for(const value of [undefined,'req-1','legacy',{},''])await client.billResult(value,'saved');
  assert.deepEqual(seen,[]);
  await client.billResult(task,'saved');
  assert.deepEqual(seen,[['/api/v1/b2/session',undefined],['/api/v1/b2/token-bill/result',JSON.stringify({task,outcome:'saved'})]]);
});

test('persistence reports send only fixed reasons and keep an uncertain write distinct from a rejection',async()=>{
  const sent=[],task=randomUUID();
  const page={location:{protocol:'http:',hostname:'127.0.0.1'},AbortSignal,
    fetch:async(path,init)=>{
      if(path.endsWith('/result'))sent.push(JSON.parse(init.body));
      return Response.json({csrf:'synthetic',updated:true});
    }};
  vm.runInNewContext(readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8'),page);
  const client=page.SnowPhoneModelClient;
  client.accountTools=true;
  for(const [error,reason] of [
    [Error('business_revision_conflict'),'conflict'],[Error('garden_target_changed'),'conflict'],
    [Error('garden_permission_changed'),'permission'],[Error('garden_visit_expired'),'timeout'],
    [Error('business_social_record_invalid'),'invalid_data'],[{name:'QuotaExceededError'},'storage'],
    [{name:'AbortError'},'cancelled'],[{name:'TimeoutError',unconfirmed:true},'unconfirmed'],
    ['unconfirmed','unconfirmed'],['PRIVATE NOTE','unknown'],[Error('PRIVATE MESSAGE'),'unknown']
  ]){
    await client.billResult(task,'save_failed',error);
    assert.deepEqual(sent.at(-1),{task,outcome:'save_failed',reason});
  }
  await client.billResult(task,'saved','PRIVATE NOTE');
  assert.deepEqual(sent.at(-1),{task,outcome:'saved'});
  assert.doesNotMatch(JSON.stringify(sent),/PRIVATE/);
});

test('abort during an already dispatched page write cannot claim a definitive failure or replay the write',async()=>{
  const controller=new AbortController(),seen=[],store=new Map();
  const page={location:{protocol:'http:',hostname:'127.0.0.1'},AbortSignal,crypto,TextEncoder,
    localStorage:{getItem:key=>store.get(key),setItem:(key,value)=>store.set(key,value)},
    fetch:async(path,init)=>{
      seen.push(init.method);
      if(path.endsWith('/session'))return Response.json({csrf:'synthetic'});
      controller.abort();
      throw controller.signal.reason;
    }};
  vm.runInNewContext(readFileSync(new URL('../../ai/core-client.js',import.meta.url),'utf8'),page);
  const client=page.SnowPhoneModelClient;
  const batch={generation:randomUUID(),sequence:1,gardenVisit:randomUUID(),changes:[{body:{operationId:randomUUID()}}]};
  await assert.rejects(client.pageTransaction(batch,controller.signal),error=>error.unconfirmed===true);
  assert.deepEqual(seen,['GET','PUT']);
  assert.equal(store.size,1);
});

test('One phase request is separately metered, with no source text, summary or extra model parameters in the bill',async t=>{
  const {bill}=fixture(t);
  const snapshot={...config,base:'https://provider.example.test/v1/',parameters:{contextWindow:8000}};
  const extractor=new MemoryExtractor({bill,snapshot:()=>snapshot},async(_url,init)=>{
    assert.ok(init.beforeSend());
    const body=JSON.parse(init.body);
    assert.match(body.messages[0].content,/^Write a self-contained handoff for the next turn\./);
    assert.match(body.messages[0].content,/Summarize a new phase of one private chat\./);
    assert.doesNotMatch(body.messages[0].content,/私密合成|[\u4e00-\u9fff]/u);
    assert.match(body.messages[1].content,/私密合成/);
    assert.equal(body.contextWindow,undefined);
    return Response.json({choices:[{message:{content:JSON.stringify({sections:[{text:'SYNTHETIC PRIVATE SUMMARY',column:'Mood',sources:['m']}],events:[]})}}],
      usage:{prompt_tokens:31,completion_tokens:8,total_tokens:39}});
  });
  const packet={columns:['Mood'],messages:[{id:'m',author:'user',text:'私密合成'}]};
  const output=await extractor.summarize(packet,{role:'a',job:randomUUID(),check:()=>true,signal:new AbortController().signal});
  assert.equal(output.sections.length,1);
  assert.deepEqual(bill.list().map(r=>[r.source,r.scene,r.role,r.usage.total]),[['memory','memory-summary','Test role',39]]);
  assert.doesNotMatch(JSON.stringify(bill.list()),/私密合成|SYNTHETIC PRIVATE SUMMARY|fixture-private-key/);
});

test('Summary pressure uses the largest actual prompt in a turn without summing tool continuations or guessed counts',async t=>{
  const {task,request}=fixture(t);
  const meter=task();
  await callModel(request(meter,()=>reply({completion_tokens:500})));
  assert.equal(meter.peakInput,undefined);
  for(const n of [15,92,20])await callModel(request(meter,()=>reply({prompt_tokens:n,completion_tokens:17})));
  assert.equal(meter.peakInput,92);
});

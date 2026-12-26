import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {createCore} from '../dist/core/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';

const bootstrap='synthetic_e22_bootstrap_abcdefgh';
const base='https://fixture.invalid/v1/';
const api='/api/v1/business';
const roles=[{id:'char-a',name:'夜'},{id:'char-b',name:'雾'}];
const first={id:'initial',role:roles[0].id,author:'user',createdAt:1,turnId:'original-turn',text:' 私聊原文\n🎵 '};
const archive=(data={})=>{
  const payload=JSON.stringify({source:'synthetic',createdAt:'2026-12-14T00:00:00Z',
    raw:JSON.stringify({roles,user:{name:'合成用户'},messages:[first],...data}),books:['array',0,[]]});
  return {format:'snow-phone-backup',version:1,payload,sha256:createHash('sha256').update(payload).digest('hex')};
};
const fixtures=(port,transport)=>{
  const repository=new ConfigRepository(':memory:');
  if(transport){
    repository.approve(base,0);
    const id=repository.save({base,key:'synthetic_e22_key',label:'Fixture',model:'synthetic-e22',
      protocol:'openai-compatible',parameters:{temperature:0}},1);
    repository.activate(id,2);
  }
  return {port,bootstrap,repository,transport:transport??(()=>assert.fail('Unexpected model request'))};
};
async function harness(t,filename=':memory:'){
  const port=18765,origin='http://127.0.0.1:'+port;
  const businessProfiles=new ProfileRepository(filename);
  const app=createCore({...fixtures(port),businessProfiles});
  t.after(()=>app.close());
  const sameOrigin={origin,host:new URL(origin).host};
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{...sameOrigin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200);
  const headers={...sameOrigin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  return {app,businessProfiles,request:(method,path,payload,override)=>app.inject({method,url:api+path,payload,headers:{...headers,...override}})};
}
const start=(id,profile)=>({id,profile});
const command=(command,operationId=randomUUID(),role=roles[0].id)=>({role,operationId,command});
const history='/messages?role=char-a';
const text=(text,extra={})=>({text,author:'char',...extra});

test('page readback batches 5,100 short messages without losing order or exposing another role',async t=>{
  const {request,businessProfiles}=await harness(t);
  const {db}=businessProfiles;
  db.exec("INSERT INTO imports(digest,summary,conversation_summary) VALUES('batch','{}','{}')");
  for(const {id} of roles)businessProfiles.save('char',id,0,{name:id},randomUUID(),randomUUID());
  const put=db.prepare('INSERT INTO messages(role_id,id,ordinal,author,revision,payload) VALUES(?,?,?,\'char\',1,?)');
  const expected=Array.from({length:5100},(_,i)=>'line-'+i);
  businessProfiles.transaction(()=>{
    expected.forEach((id,i)=>put.run('char-a',id,i,JSON.stringify(text('原文 '+i))));
    put.run('char-b','hidden',0,JSON.stringify(text('private')));
  });
  const read=async after=>{
    const response=await request('GET',history+'&limit=2000'+(after?'&after='+encodeURIComponent(JSON.stringify(after)):''));
    assert.equal(response.statusCode,200);
    return response.json();
  };
  assert.equal((await request('GET',history+'&limit=2000',undefined,{cookie:''})).statusCode,401);
  assert.equal((await request('GET',history+'&limit=2001')).statusCode,400);
  assert.equal((await request('GET',history)).json().items.length,50);
  const rows=[];
  let pages=0,after;
  do{
    const {items,next}=await read(after);
    rows.push(...items.map(row=>row.id));
    after=next;
    assert.ok(++pages<=3);
  }while(after);
  assert.deepEqual(rows,expected);
  db.prepare('UPDATE messages SET payload=? WHERE role_id=? AND ordinal<100').run(JSON.stringify(text('雪'.repeat(6000))),'char-a');
  const heavy=await read();
  assert.ok(heavy.items.length>0&&heavy.items.length<100);
  assert.equal((await read(heavy.next)).items[0].id,expected[heavy.items.length]);
});

test('E2.2 imports exact raw fields, repeated rows, ordered roles, archived turns, and separate call-end messages',async t=>{
  const {request}=await harness(t);
  const duplicate={...first,createdAt:1,text:'',unknown:{preserve:'原文'},photo:'data:image/png;base64,AAAA',
    audioRef:'legacy-audio',shopOrderId:'old-order',transferId:'old-wallet',bubbleParts:['一','二'],aiReaction:'❤️',remembered:true};
  const callEnd={id:'call',role:'char-a',kind:'voiceCall',author:'user',createdAt:10,durationSeconds:3,text:'通话'};
  const turns=[{author:'user',text:'转写原文',createdAt:7,remembered:true},{id:'turn',author:'char',text:'原答复',createdAt:8,audioRef:'legacy'}];
  const call={id:'call',role:'char-a',startedAt:7,endedAt:10,durationSeconds:3,mediaId:'call-media',turns};
  const backup=archive({messages:[first,duplicate,duplicate,{...duplicate,id:undefined},
    {...first,role:'char-b',id:'other'},{...first,id:'orphan',role:'absent'},callEnd],callHistory:[call]});
  assert.equal((await request('POST','/conversation-import',{...backup,payload:backup.payload+' '})).statusCode,400);
  assert.equal((await request('POST','/conversation-import',backup,{cookie:''})).statusCode,401);
  assert.equal((await request('POST','/conversation-import',backup,{origin:'https://untrusted.invalid'})).statusCode,403);
  const profileOnly=await request('POST','/import',backup);
  assert.equal(profileOnly.statusCode,200,profileOnly.body);
  assert.equal((await request('GET',history)).statusCode,409);
  const imported=await request('POST','/conversation-import',backup);
  assert.equal(imported.statusCode,200,imported.body);
  assert.deepEqual(imported.json().conversation.summary,{sourceMessages:7,sourceCalls:1,sourceTurns:2,messages:6,calls:1,
    turns:2,quarantined:1,ambiguousCallLinks:0,remappedMessages:3,remappedCalls:0,remappedTurns:1});
  assert.equal((await request('POST','/conversation-import',backup)).json().conversation.replayed,true);
  assert.equal((await request('POST','/conversation-import',archive())).statusCode,409);
  const rows=[];
  let after=null;
  do{
    const result=await request('GET',history+'&limit=2'+(after?'&after='+encodeURIComponent(JSON.stringify(after)):''));
    assert.equal(result.statusCode,200,result.body);
    rows.push(...result.json().items);
    after=result.json().next;
  }while(after);
  assert.deepEqual(rows.map(item=>item.profile),[first,duplicate,duplicate,JSON.parse(JSON.stringify({...duplicate,id:undefined})),callEnd]);
  assert.equal(new Set(rows.map(row=>row.id)).size,5);
  assert.equal((await request('GET','/message?role=char-b&id=initial')).statusCode,404);
  assert.equal((await request('GET','/messages?role=char-b')).json().items[0].id,'other');
  const stored=(await request('GET','/calls?role=char-a')).json().items[0];
  const {turns:ignored,...callProfile}=call;
  assert.deepEqual(stored.profile,callProfile);
  assert.deepEqual(stored.turns.map(row=>row.profile),turns);
  assert.equal(stored.endMessageId,callEnd.id);
  const fresh=await harness(t);
  await fresh.request('POST','/conversation-import',backup);
  assert.deepEqual((await fresh.request('GET',history)).json().items.map(row=>row.id),rows.map(row=>row.id));
});

test('Regeneration drops superseded music attachments while preserving the replacement and its source',async t=>{
  const {request}=await harness(t);
  assert.equal((await request('POST','/conversation-import',archive())).statusCode,200);
  const source={id:first.id,revision:1};
  const song={title:'Synthetic track',artist:'Artist',originalId:'23'};
  const message=(attemptId,extra={})=>start('music-reply',text('A reply',{turnId:first.turnId,attemptId,...extra}));
  const send=async operation=>{
    const response=await request('PUT','/messages',command({...operation,source}));
    assert.equal(response.statusCode,200,response.body);
    return (await request('GET','/message?role=char-a&id=music-reply')).json().profile;
  };
  const initial=await send({action:'append',messages:[message('one',{listenInvite:song,musicArtwork:'https://p1.music.126.net/example.jpg'})]});
  assert.deepEqual(initial.listenInvite,song);
  const replace=(revision,reply)=>send({action:'regenerate',replaces:[{id:'music-reply',revision}],messages:[reply]});
  const shared=await replace(1,message('two',{musicShare:{song}}));
  assert.equal(shared.musicArtwork,undefined);
  assert.equal(shared.listenInvite,undefined);
  assert.deepEqual(shared.musicShare,{song});
  const quoted=await replace(2,message('three',{musicQuote:{song,text:'Original quote'}}));
  assert.equal(quoted.musicShare,undefined);
  assert.equal(quoted.musicQuote.text,'Original quote');
  const plain=await replace(3,message('four'));
  assert.equal(plain.musicQuote,undefined);
  assert.equal((await request('GET','/message?role=char-a&id=initial')).json().profile.text,first.text);
});

test('E2.2 writes terminal bubbles atomically and protects revisions, regeneration, memory and deletion',async t=>{
  const {request}=await harness(t);
  assert.equal((await request('POST','/conversation-import',archive())).statusCode,200);
  const source={id:first.id,revision:1};
  const group=(attempt,values)=>values.map(([id,value])=>start(id,text(value,{turnId:first.turnId,attemptId:attempt})));
  const append=command({action:'append',source,messages:group('attempt-1',[['one','第一条'],['two','第二条']])});
  assert.equal((await request('PUT','/messages',append,{'x-snow-csrf':'invalid'})).statusCode,403);
  const saved=await request('PUT','/messages',append);
  assert.equal(saved.statusCode,200,saved.body);
  assert.equal((await request('PUT','/messages',append)).json().replayed,true);
  assert.equal((await request('PUT','/messages',{...append,command:{...append.command,messages:group('other',[['x','不同']])}})).statusCode,409);
  const partial=command({action:'regenerate',source,replaces:[{id:'one',revision:1}],
    messages:group('attempt-2',[['one','不应修改']])});
  assert.equal((await request('PUT','/messages',partial)).statusCode,409);
  const regen=command({action:'regenerate',source,replaces:[{id:'one',revision:1},{id:'two',revision:1}],
    messages:group('attempt-2',[['one','更新内容']])});
  const replaced=await request('PUT','/messages',regen);
  assert.equal(replaced.statusCode,200,replaced.body);
  assert.equal(replaced.json().result[0].revision,2);
  assert.equal((await request('GET','/message?role=char-a&id=two')).statusCode,404);
  const target={id:'one',revision:2};
  const results=await Promise.all([
    command({action:'edit',target,patch:{text:'编辑',bubbleParts:['编辑'],unknown:'保留'}}),
    command({action:'remember',target,remembered:true})
  ].map(body=>request('PUT','/messages',body)));
  assert.deepEqual(results.map(item=>item.statusCode).sort(),[200,409]);
  assert.equal((await request('PUT','/messages',command({action:'remember',target:{id:'one',revision:3},remembered:true}))).json().result.profile.remembered,true);
  assert.equal((await request('PUT','/messages',command({action:'delete',target:{id:'one',revision:4}}))).statusCode,200);
  assert.deepEqual((await request('GET',history)).json().items.map(row=>row.id),['initial']);
});

test('legacy regeneration rejects an earlier unrelated user and leaves the failed operation unwritten',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e22-regenerate-'));
  const filename=join(folder,'snow-phone-business.sqlite3');
  const {request,app}=await harness(t,filename);
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const messages=['u1','r1','u2','empty','r2'].map(id=>({id,role:'char-a',author:id.startsWith('r')?'char':'user',
    text:id==='empty'?'':id}));
  assert.equal((await request('POST','/conversation-import',archive({messages}))).statusCode,200);
  const operationId=randomUUID();
  const retry=source=>command({action:'regenerate',source:{id:source,revision:1},replaces:[{id:'r2',revision:1}],
    messages:[start('r2',text('改写原回复',{turnId:'new-turn',attemptId:'new-attempt'}))]},operationId);
  assert.equal((await request('PUT','/messages',retry('u1'))).statusCode,409);
  const after=(await request('GET',history)).json().items;
  assert.deepEqual(after.map(row=>row.profile),messages);
  assert.ok(after.every(row=>row.revision===1));
  const audit=new DatabaseSync(filename);
  try{assert.equal(audit.prepare('SELECT 1 FROM operations WHERE id=?').get(operationId),undefined);}
  finally{audit.close();}
  assert.equal((await request('PUT','/messages',retry('u2'))).statusCode,200);
  const settled=(await request('GET',history)).json().items;
  assert.equal(settled.find(row=>row.id==='u2').profile.turnId,'new-turn');
  assert.equal(settled.find(row=>row.id==='r2').profile.text,'改写原回复');
  assert.equal(settled.find(row=>row.id==='u1').profile.turnId,undefined);
  await app.close();
});

test('duplicate legacy call IDs leave ambiguous same-role links empty and keep another role link',async t=>{
  const {request}=await harness(t);
  const end=role=>({id:'same-call',role,kind:'voiceCall',author:'user',text:'结束'});
  const call=(role,text)=>({id:'same-call',role,turns:[{author:'char',text}]});
  const response=await request('POST','/conversation-import',archive({
    messages:[end('char-a'),end('char-b')],
    callHistory:[call('char-a','第一份'),call('char-a','第二份'),call('char-b','另一角色')]
  }));
  assert.equal(response.statusCode,200,response.body);
  const a=(await request('GET','/calls?role=char-a')).json().items;
  const b=(await request('GET','/calls?role=char-b')).json().items;
  const bEnd=(await request('GET','/messages?role=char-b')).json().items[0];
  assert.deepEqual(a.map(row=>row.endMessageId),[null,null]);
  assert.deepEqual(a.map(row=>row.turns[0].profile.text),['第一份','第二份']);
  assert.equal(a[0].profile.id,a[1].profile.id);
  assert.notEqual(a[0].id,a[1].id);
  assert.equal(b[0].endMessageId,bEnd.id);
  assert.equal(response.json().conversation.summary.ambiguousCallLinks,2);
});

test('E2.2 rolls back import and writes on late faults, then restarts with stable audit and call links',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-e22-'));
  const filename=join(folder,'snow-phone-business.sqlite3');
  const firstServer=await harness(t,filename);
  const {request}=firstServer;
  const db=new DatabaseSync(filename);
  try{
    db.exec(`CREATE TRIGGER stop_message BEFORE INSERT ON messages WHEN NEW.id='initial'
      BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END;`);
    const backup=archive({messages:[first,{role:'absent',id:'orphan',text:'保留异常原文'}]});
    assert.equal((await request('POST','/conversation-import',backup)).statusCode,500);
    assert.equal((await request('GET','/profiles')).json().source,'legacy');
    db.exec('DROP TRIGGER stop_message');
    assert.equal((await request('POST','/conversation-import',backup)).statusCode,200);
    assert.equal(JSON.parse(db.prepare("SELECT payload FROM import_issues WHERE kind='message'").get().payload).text,'保留异常原文');
    const failing=command({action:'append',source:{id:'initial',revision:1},messages:[
      start('before-fault',text('回滚',{turnId:first.turnId,attemptId:'failed-attempt'})),
      start('initial',text('冲突',{turnId:first.turnId,attemptId:'failed-attempt'}))]});
    assert.equal((await request('PUT','/messages',failing)).statusCode,409);
    assert.equal((await request('GET','/message?role=char-a&id=before-fault')).statusCode,404);
    const call={role:'char-a',id:'call',operationId:randomUUID(),profile:{startedAt:20,endedAt:30,durationSeconds:10},
      turns:[start('a',text('通话轮次',{remembered:true}))],endMessage:start('call',{kind:'voiceCall',author:'user',text:'通话',createdAt:30})};
    const invalid={...call,id:'invalid-call',operationId:randomUUID(),turns:[call.turns[0],call.turns[0]],
      endMessage:{...call.endMessage,id:'invalid-call'}};
    assert.equal((await request('PUT','/calls',invalid)).statusCode,400);
    assert.equal((await request('GET','/message?role=char-a&id=invalid-call')).statusCode,404);
    assert.equal((await request('PUT','/calls',call)).statusCode,200);
    assert.equal(db.prepare('SELECT count(*) AS n FROM memory_links').get().n,1);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    const recoveryFile=join(folder,'recovered.sqlite3');
    firstServer.businessProfiles.backupTo(recoveryFile);
    await firstServer.app.close();
    const reopened=await harness(t,filename);
    try{
      assert.equal((await reopened.request('PUT','/calls',call)).json().replayed,true);
      assert.equal((await reopened.request('GET','/calls?role=char-a')).json().items[0].endMessageId,'call');
    }finally{await reopened.app.close();}
    const restored=await harness(t,recoveryFile);
    try{
      assert.equal((await restored.request('PUT','/calls',call)).json().replayed,true);
      const restoredCall=(await restored.request('GET','/calls?role=char-a')).json().items[0];
      assert.equal(restoredCall.turns[0].profile.remembered,true);
      assert.equal(restoredCall.endMessageId,'call');
      const copy=new DatabaseSync(recoveryFile);
      try{
        assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
        assert.deepEqual(copy.prepare('PRAGMA foreign_key_check').all(),[]);
      }finally{copy.close();}
    }finally{await restored.app.close();}
  }finally{
    db.close();
    await firstServer.app.close();
    rmSync(folder,{recursive:true,force:true});
  }
});

test('Chromium uses isolated storage for terminal private replies and discards a cancelled stream', {timeout:25000}, async t=>{
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const received=[];
  let streamed;
  const started=new Promise(resolve=>{streamed=resolve;});
  const app=createCore({...fixtures(port,async(_url,request)=>{
    const body=JSON.parse(request.body);
    received.push(JSON.stringify(body));
    const chunks=['data: '+JSON.stringify({choices:[{delta:{content:'{"reply":["临时'}}]})+'\n\n'];
    if(received.length===1){
      chunks.push('data: '+JSON.stringify({choices:[{delta:{content:'回复","第二气泡"]}'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
    }
    const stream=new ReadableStream({start(controller){
      for(const chunk of chunks)controller.enqueue(new TextEncoder().encode(chunk));
      if(received.length!==2)controller.close();else streamed();
    }});
    return new Response(stream,{headers:{'content-type':'text/event-stream'}});
  }),businessProfiles:new ProfileRepository(':memory:')});
  t.after(()=>{app.server.closeAllConnections();return app.close();});
  await app.listen({host:'127.0.0.1',port});
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.route(origin+'/fixture',route=>route.fulfill({contentType:'text/html',body:'<script src="/ai/core-client.js"></script>'}));
  await page.goto(origin+'/fixture');
  await page.evaluate(async({bootstrap,backup})=>{
    const client=globalThis.SnowPhoneModelClient;
    await client.connectCore(bootstrap);
    globalThis.fixtureStore=client.conversationStore({source:'sqlite'});
    await globalThis.fixtureStore.importBackup(backup);
    globalThis.fixtureReply=async(signal)=>{
      const role='char-a',turnId=crypto.randomUUID(),attemptId=crypto.randomUUID();
      const [messages,calls]=await Promise.all([globalThis.fixtureStore.messages(role),globalThis.fixtureStore.calls(role)]);
      const historical=[...messages.items.map(row=>row.profile),...calls.items.flatMap(call=>call.turns.map(row=>row.profile))]
        .sort((a,b)=>(a.createdAt||0)-(b.createdAt||0)).map(item=>({role:item.author==='user'?'user':'assistant',text:item.text}));
      const saved=await globalThis.fixtureStore.saveMessages({role,operationId:crypto.randomUUID(),
        command:{action:'append',messages:[{id:turnId,profile:{author:'user',text:'当前消息',turnId}}]}});
      const result=await client.privateChat({turnId,attemptId,input:{current:{text:'当前消息'},history:historical},context:{history:10}},signal);
      const source=saved.result[0];
      await globalThis.fixtureStore.savePrivateReply({role,operationId:crypto.randomUUID(),turnId,attemptId,createdAt:Date.now(),
        source:{id:source.id,revision:source.revision}},result,signal);
    };
    await globalThis.fixtureReply(new AbortController().signal);
  },{bootstrap,backup:archive({
    messages:[...Array.from({length:14},(_,i)=>({id:'old-'+i,role:'char-a',author:'user',text:'过旧历史 '+i,createdAt:-20+i})),first,
      {id:'not-this-role',role:'char-b',author:'user',text:'另一个角色的历史',createdAt:3}],
    callHistory:[{id:'call',role:'char-a',turns:[{author:'char',text:'通话历史',createdAt:2}]}]
  })});
  assert.equal(received.length,1);
  assert.match(received[0],/通话历史/);
  assert.match(received[0],/私聊原文/);
  assert.equal(received[0].split('通话历史').length-1,1);
  assert.doesNotMatch(received[0],/过旧历史 0|另一个角色的历史/);
  const cancelled=page.evaluate(async()=>{
    globalThis.fixtureController=new AbortController();
    try{await globalThis.fixtureReply(globalThis.fixtureController.signal);return 'completed';}
    catch(error){return error.name;}
  });
  assert.equal(await Promise.race([started.then(()=>true),cancelled]),true);
  await page.evaluate(()=>globalThis.fixtureController.abort());
  assert.equal(await cancelled,'AbortError');
  await assert.rejects(page.evaluate(()=>globalThis.fixtureReply(new AbortController().signal)));
  const profiles=await page.evaluate(async()=> (await globalThis.fixtureStore.messages('char-a')).items.map(row=>row.profile));
  assert.deepEqual(profiles.filter(row=>row.author==='char').map(row=>row.text),['临时回复','第二气泡']);
  assert.equal(received.length,3);
});

test('Only the sender can withdraw fresh messages and a mixed batch fails atomically',async t=>{
  const {request}=await harness(t);
  const send=async cmd=>request('PUT','/messages',command(cmd));
  assert.equal((await request('POST','/conversation-import',archive())).statusCode,200);
  for(const [id,author] of [['a','user'],['b','user'],['r','char']]){
    assert.equal((await send({action:'append',messages:[start(id,{author,text:'body '+id})]})).statusCode,200);
  }
  const withdraw=(...ids)=>send({action:'withdraw',targets:ids.map(id=>({id,revision:1}))});
  assert.equal((await withdraw('a','r')).statusCode,403);
  assert.equal((await withdraw('initial')).statusCode,403);
  assert.equal((await send({action:'edit',target:{id:'r',revision:1},patch:{revoked:true}})).statusCode,403);
  assert.equal((await withdraw('a','b')).statusCode,200);
  const rows=(await request('GET',history)).json().items;
  for(const id of ['a','b']){
    const entry=rows.find(row=>row.id===id);
    assert.equal(entry.profile.revoked,true);
    assert.equal(entry.profile.text,'');
    assert.equal((await send({action:'edit',target:{id,revision:2},patch:{text:'復活'}})).statusCode,403);
  }
  assert.equal(rows.find(row=>row.id==='r').profile.text,'body r');
});

test('The reply receipt binds withdrawals to the agent, exact role, session, source and attempt',async t=>{
  const {request,businessProfiles}=await harness(t);
  const {issueChatReceipt}=await import('../dist/business/chat-actions.js');
  assert.equal((await request('POST','/conversation-import',archive())).statusCode,200);
  const repo=businessProfiles.conversations,role='char-a';
  const add=(id,author,turnId)=>repo.saveMessages(role,randomUUID(),{action:'append',
    messages:[start(id,{id,role,author,text:id,turnId})]});
  add('mine','user','user-turn');
  add('theirs','char');
  add('previous','char');
  add('request','user','turn');
  const ref=id=>({id,revision:1});
  const issue=ids=>issueChatReceipt(repo,'session',{role,source:'request',turn:'turn',attempt:'attempt',
    bubbles:['Visible'],quotes:[{index:0,refs:[{id:'mine',preview:'mine'}]}],
    withdraw:ids.map(ref),retract:[]});
  const commits=[];
  const write=(ids,receipt=issue(ids),session='session',overrides={})=>repo.saveMessages(role,randomUUID(),{
    action:'agent-reply',receipt,source:ref('request'),withdraw:ids.map(ref),
    messages:[start('out',{id:'out',author:'char',turnId:'turn',attemptId:'attempt',quotes:[{id:'mine'}],text:'Visible'})],
    ...overrides},{session,afterCommit:fn=>commits.push(fn)});
  const ids=['previous','theirs'];
  const receipt=issue(ids);
  assert.throws(()=>write(['theirs','mine']),/app_tool_permission_denied/);
  assert.throws(()=>write(ids,receipt,'different'),/app_tool_permission_denied/);
  assert.throws(()=>write(['mine'],receipt),/app_tool_permission_denied/);
  assert.throws(()=>write(ids,receipt,'session',{source:ref('mine')}),/app_tool_permission_denied/);
  assert.throws(()=>write(ids,receipt,'session',{messages:[]}),/app_tool_permission_denied/);
  assert.equal(commits.length,0);
  for(const id of [...ids,'mine'])assert.equal(repo.get(role,id).profile.text,id);
  write(ids,receipt);
  assert.equal(commits.length,1);
  commits[0]();
  assert.throws(()=>write(ids,receipt),/app_tool_permission_denied/);
  for(const id of ids)assert.equal(repo.get(role,id).profile.revoked,true);
  assert.equal(repo.get(role,'mine').profile.text,'mine');
  assert.deepEqual(repo.get(role,'out').profile.quotes,[{id:'mine'}]);
  assert.throws(()=>write(['out'],issue(['out'])),/business_message_exists|business_attempt_already_saved/);
  assert.equal(repo.get(role,'out').profile.text,'Visible');
});

test('A change between selecting a message and committing the reply invalidates the receipt',async t=>{
  const {request,businessProfiles}=await harness(t);
  const {issueChatReceipt}=await import('../dist/business/chat-actions.js');
  assert.equal((await request('POST','/conversation-import',archive())).statusCode,200);
  const repo=businessProfiles.conversations,role='char-a';
  for(const [id,author] of [['answer','char'],['input','user']])
    repo.saveMessages(role,randomUUID(),{action:'append',messages:[start(id,{id,role,author,text:id,turnId:id})]});
  const context=repo.chatContext({role,id:'input'},'input','input',2);
  const withdraw=[{id:'answer',revision:1}];
  const receipt=issueChatReceipt(repo,'session',{role,source:'input',turn:'input',attempt:'attempt',
    bubbles:[],withdraw,quotes:[],retract:[],verify:context.verify});
  repo.saveMessages(role,randomUUID(),{action:'edit',target:{id:'input',revision:1},patch:{text:'Edited after the model replied'}});
  assert.throws(()=>repo.saveMessages(role,randomUUID(),{action:'agent-reply',receipt,withdraw,
    messages:[],source:{id:'input',revision:2}},{session:'session',afterCommit:()=>{}}),/app_tool_permission_denied/);
  assert.equal(repo.get(role,'answer').profile.text,'answer');
});

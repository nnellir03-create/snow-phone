import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createB2} from '../dist/b2/app.js';
import {ConfigRepository} from '../dist/b2/repository.js';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {registerPrivateChat} from '../dist/core/private-chat.js';
import {MemoryWriter} from '../dist/memory/jobs.js';
import {MemoryService} from '../dist/memory/service.js';
import {mock} from './sdk-provider.mjs';

const old='周五要去医院复查，挂的是三号诊室。',recent='今天去散步了。',question='明天又要去医院了。';
const call='医院复查在独立通话里提到过。';

async function fixture(t,protocol,{tool=false,revoke=false,serverHistory=false}={}){
  const repo=new ProfileRepository(':memory:');
  const writer=new MemoryWriter(repo,{},{extract(){assert.fail('No model extraction')}});
  const db=writer.db,turnId=randomUUID(),now=Date.now();
  const manual=[];
  writer.manager.run=async(_role,_id,action)=>action({
    health:async()=>{},list:async()=>[],
    async search(query,mode){
      if(mode==='manual'){
        manual.push(query);
        if(revoke)db.exec("UPDATE messages SET revision=revision+1,payload=json_set(payload,'$.revoked',1) WHERE id='old'");
      }
      return [];
    }
  });
  db.exec(`INSERT INTO profiles VALUES('char','a',0,1,'{}');
    INSERT INTO app_records(id,ordinal,revision,payload,domain) VALUES('settings',0,1,'{"behavior0":true}','remaining-app');
    INSERT INTO call_sessions(id,role_id,ordinal,revision,payload) VALUES('call','a',0,1,'{}')`);
  db.prepare("INSERT INTO call_turns(call_id,id,ordinal,payload) VALUES('call','heard',0,?)")
    .run(JSON.stringify({author:'user',text:call,createdAt:now-3600000}));
  const insert=db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,'a',?,1,'user',?,?)");
  insert.run('old',0,randomUUID(),JSON.stringify({author:'user',text:old,kind:'voiceMessage',createdAt:now-3*86400000}));
  insert.run('recent',1,randomUUID(),JSON.stringify({author:'user',text:recent,createdAt:now-60000}));
  insert.run('current',2,turnId,JSON.stringify({author:'user',text:question,createdAt:now}));
  const memory=new MemoryService(writer),repository=new ConfigRepository(':memory:');
  const base='https://provider.example/v1/',port=8765,bootstrap=randomUUID();
  repository.approve(base,0);
  const id=repository.save({base,key:'fixture-key',label:'Synthetic',model:'test',protocol,parameters:{}},1);
  repository.activate(id,2);
  const packets=[];
  const transport=async(_url,input)=>{
    packets.push(input.body.toString());
    const body=mock(protocol,false,tool&&packets.length===1,false,{name:'recall_character_memory',id:'read',
      args:{query:'医院'},text:JSON.stringify({reply:'记得带好材料。'})});
    return new Response(body,{headers:{'content-type':'application/json'}});
  };
  const app=createB2({port,bootstrap,repository,transport,core:{register(host,access,headers){
    memory.register(host,access);
    registerPrivateChat(host,access,repository,transport,headers,undefined,undefined,memory,
      ...Array(19).fill(undefined),repo.conversations,undefined,tool?false:undefined);
  }}});
  t.after(async()=>{await app.close();repo.close()});
  const host='127.0.0.1:'+port,origin='http://'+host;
  const open=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(open.statusCode,200,open.body);
  const headers={host,origin,cookie:open.headers['set-cookie'].split(';')[0],'x-snow-csrf':open.json().csrf};
  const bound=await app.inject({method:'POST',url:'/api/v1/business/memory/bind',headers,payload:{role:'a',channel:randomUUID(),order:1}});
  assert.equal(bound.statusCode,200,bound.body);
  const chat=(history=1,prior=[recent],memories)=>app.inject({method:'POST',url:'/api/v1/b2/private-chat',headers,payload:{
    turnId,attemptId:randomUUID(),stream:false,memory:{...bound.json(),message:'current'},context:{history},
    ...(serverHistory&&{chatSource:{role:'a',id:'current'}}),
    input:{current:{id:turnId,text:question},memories,history:prior.map((text,i)=>({id:'prior-'+i,role:'user',text}))}
  }});
  return {chat,packets,manual,db};
}

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' includes an older voice transcript once, without call history or extra provider requests',async t=>{
    const {chat,packets}=await fixture(t,protocol);
    // The older message is absent from the browser payload, outside the chosen window, then in it.
    for(const args of [[],[1,[old,recent]],[2,[old,recent]]]){
      const before=packets.length;
      const response=await chat(...args);
      assert.equal(response.statusCode,200,response.body);
      assert.equal(packets.length,before+1);
      const packet=packets.at(-1);
      for(const text of [old,recent,question])assert.equal(packet.split(text).length-1,1,text);
      assert.ok(!packet.includes(call));
      assert.ok(!response.body.includes(old));
    }
  });
}

test('verified dialogue and explicit quotes keep their original reference slots',async t=>{
  const {chat,db,packets}=await fixture(t,'openai-compatible',{serverHistory:true});
  for(const quoted of [false,true]){
    if(quoted)db.exec(`UPDATE messages SET payload=json_set(payload,'$.quotes',json('[{"id":"old"}]')),
      revision=revision+1 WHERE id='current'`);
    const response=await chat(1,[]);
    assert.equal(response.statusCode,200,response.body);
    const text=packets.at(-1);
    assert.equal(text.split(old).length-1,1);
    assert.equal(text.includes('earlier private messages'),!quoted);
    assert.ok(text.includes(recent));
    assert.ok(text.includes('Message references in dialogue order'));
    assert.equal(text.includes('Quoted message (reference only)'),quoted);
    assert.equal(text.includes(call),false);
  }
});

test('Both read gates control older chat independently of extended search',async t=>{
  const {chat,packets,db}=await fixture(t,'openai-compatible');
  for(const [global,read] of [[false,true],[true,false],[true,true]]){
    db.prepare("UPDATE app_records SET payload=? WHERE id='settings'").run(JSON.stringify({behavior0:global}));
    db.prepare("UPDATE memory_settings SET value=json_set(value,'$.read',json(?),'$.retrieve',json('false'))").run(String(read));
    const response=await chat();
    assert.equal(response.statusCode,200,response.body);
    assert.equal(packets.at(-1).includes(old),global&&read);
    assert.ok(packets.at(-1).includes(recent));
  }
  assert.equal(packets.length,3);
});

for(const revoke of [false,true]){
  test('A memory tool continuation checks the older source again, revoked='+revoke,async t=>{
    const {chat,packets,manual}=await fixture(t,'openai-compatible',{tool:true,revoke});
    const response=await chat();
    assert.deepEqual(manual,['医院']);
    assert.equal(packets.length,revoke?1:2);
    assert.ok(packets.every(packet=>packet.includes(old)));
    if(revoke)assert.ok(response.statusCode>=400,response.body);
    else assert.equal(response.statusCode,200,response.body);
  });
}

for(const protocol of ['openai-compatible','gemini-native','anthropic-native']){
  test(protocol+' account refusal also covers automatic recall and submitted memory bookmarks',async t=>{
    const {chat,db,packets}=await fixture(t,protocol,{serverHistory:true});
    db.exec("UPDATE messages SET payload=json_set(payload,'$.text','不要查我的记忆。'),revision=revision+1 WHERE id='recent'");
    db.exec("UPDATE messages SET payload=json_set(payload,'$.remembered',json('true')),revision=revision+1 WHERE id='old'");
    const response=await chat(1,[],[old]);
    assert.equal(response.statusCode,200,response.body);
    assert.equal(packets.length,1);
    assert.ok(!packets[0].includes(old));
    assert.ok(!packets[0].includes('recall_character_memory'));
    assert.ok(packets[0].includes('不要查我的记忆。'));
  });
}

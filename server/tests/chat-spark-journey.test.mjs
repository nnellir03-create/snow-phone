import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {createCore} from '../dist/core/app.js';
import {mock} from './sdk-provider.mjs';
import {openAccount,origin} from './web-account-fixture.mjs';

test('Saved private chat restores a spark beyond the desktop window, including after reload',async t=>{
  const now=Date.parse('2026-06-15T12:00:00Z');
  t.mock.timers.enable({apis:['Date'],now});
  const protocol='openai-compatible',answer='The recording is ready.',packets=[];
  const {page,authority}=await openAccount(t,{
    user:{name:'Listener'},roles:[{id:'a',name:'Mira'},{id:'b',name:'Robin'}],
    settings:{systemLanguage:'zh-CN',behavior4:true},messages:[]
  },undefined,options=>{
    const models=options.repository,base='https://provider.example/v1/';
    models.approve(base,0);
    models.activate(models.save({base,key:'synthetic',label:'Local',model:'Test',protocol,parameters:{}},1),2);
    return createCore({...options,chat:{...options.chat,transport:async(_url,request)=>{
      assert.equal(request.beforeSend(),true);
      const packet=JSON.parse(request.body.toString());
      packets.push(packet);
      return new Response(mock(protocol,packet.stream,true,false,{
        name:'finish_private_reply',id:'spark-turn',args:{reply:[answer]}
      }),{headers:{'content-type':packet.stream?'text/event-stream':'application/json'}});
    }}});
  });
  // Four active days, one missed day, two recovery days. The latest 12 rows
  // all belong to yesterday, so a client counting its initial page would fail.
  const history=[7,6,5,4,2,...Array(15).fill(1)];
  for(const [index,days] of history.entries()){
    const id=randomUUID(),createdAt=now-days*86400000+index*60000;
    authority.repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[
      {id,profile:{turnId:id,author:'user',createdAt,text:'Rehearsal '+index}}
    ]});
  }
  await page.clock.setFixedTime(new Date(now));
  const row=page.locator('[data-go=chat][data-role=a]');
  const badge=where=>page.locator(where+' [data-chat-spark="a"]');
  const list=badge('.grouped-row'),header=badge('.chat-header');
  const openList=async()=>{
    await page.locator('#dock [data-go=messages]').tap();
    await list.waitFor();
    assert.equal(await page.locator('[data-chat-spark="b"]:visible').count(),0);
  };
  const before=authority.repo.watermark();
  await page.goto(origin);
  await openList();
  assert.equal(await list.getAttribute('data-progress'),'2');
  assert.equal((await list.textContent()).trim(),'4');
  assert.deepEqual(authority.repo.watermark(),before);
  await row.tap();
  await header.waitFor();
  assert.equal(await header.getAttribute('data-progress'),'2');
  await page.locator('#chatForm textarea[name=message]').fill('How did it go?');
  await page.locator('#chatForm .chat-send').tap();
  await page.locator('#thread').getByText(answer,{exact:true}).waitFor();
  await header.filter({hasText:'7'}).waitFor();
  assert.equal(await header.getAttribute('data-state'),'lit');
  assert.equal(await header.getAttribute('data-level'),'7');
  assert.equal(packets.length,1);
  assert.match(JSON.stringify(packets[0].messages),/chatSpark/);
  const saved=authority.repo.watermark();
  await page.reload();
  await openList();
  assert.equal((await list.textContent()).trim(),'7');
  assert.equal(await list.getAttribute('data-state'),'lit');
  assert.equal(packets.length,1);
  assert.deepEqual(authority.repo.watermark(),saved);
});

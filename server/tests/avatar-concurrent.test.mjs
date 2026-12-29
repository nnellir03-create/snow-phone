import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {openAccount,origin} from './web-account-fixture.mjs';

// Only the image provider is replaced. Use the account session, page lock and SQLite save.
const setup=`
  globalThis.avatarRun=async mode=>{
    go('chat','a');
    const char=state.roles[0],message=state.messages.find(m=>m.role==='a');
    const job={message,controller:new AbortController(),avatarController:new AbortController()};
    chatJobs.set('a',job);
    const session=await modelClient().modelSettings('/session');
    let calls=0;
    globalThis.fakeAvatar=async()=>{
      calls++;
      if(mode==='local'){
        state.notes=[{id:uuid(),body:'unrelated'}];
        if(!await save())throw Error('note save failed');
      }else if(mode==='withdraw')message.revoked=true;
      else if(mode==='edited')message.text='Changed the request';
      else if(mode==='off')state.settings.behavior6=false;
      else if(mode==='changed')char.avatar='replacement';
      else if(mode.startsWith('remote'))await globalThis.saveFromSecondPage();
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=4;
      return canvas.toDataURL('image/png');
    };
    await completeCharAvatar({type:'change_avatar',imagePrompt:'Synthetic flower'},char,job,session.sessionBinding);
    return {calls,avatar:char.avatar};
  };
`;
for(const mode of ['control','local','withdraw','edited','off','changed','remote edit','remote off','remote role edit','remote note'])test('Account avatar during '+mode,async t=>{
  const settings={behavior4:true,behavior6:true};
  const {page,authority:{repo}}=await openAccount(t,{
    user:{name:'User'},roles:[{id:'a',name:'Synthetic',permissions:{}}],settings,
    messages:[]
  },html=>probePhone(html,setup,{'reply-media.js':source=>source.replace('await generateAppImage(action.imagePrompt','await globalThis.fakeAvatar(action.imagePrompt')}));
  const prefs=()=>repo.apps.read().apps.find(row=>row.id==='settings');
  const configure=value=>repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:prefs()?.revision??0,value});
  configure(settings);
  const id=randomUUID();
  repo.conversations.saveMessages('a',randomUUID(),{action:'append',messages:[{id,
    profile:{id,turnId:randomUUID(),author:'user',role:'a',text:'Hello',createdAt:Date.now()}}]});
  await page.exposeFunction('saveFromSecondPage',()=>{
    if(mode==='remote off')configure({...settings,behavior6:false});
    if(mode==='remote edit')repo.conversations.saveMessages('a',randomUUID(),{action:'edit',target:{id,revision:1},patch:{text:'Revised'}});
    if(mode==='remote role edit'){
      const row=repo.get('char','a');
      repo.save('char','a',row.revision,{...JSON.parse(row.payload),name:'Edited'},randomUUID(),randomUUID());
    }
    if(mode==='remote note')repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id:'n',revision:0,value:{id:'n',body:'unrelated'}});
  });
  await page.goto(origin,{waitUntil:'networkidle'});
  const {calls,avatar}=await page.evaluate(mode=>globalThis.avatarRun(mode),mode);
  assert.equal(calls,1);
  const committed=JSON.parse(repo.get('char','a').payload).avatar;
  if(mode==='local'||mode==='remote note')assert.equal(repo.apps.read().notes[0].value.body,'unrelated');
  if(mode==='control'||mode==='local'||mode==='remote note'){
    assert.match(avatar,/^data:image/);
    assert.ok(committed);
  }else{
    assert.ok(!committed);
    assert.equal(avatar||'',mode==='changed'?'replacement':'');
    if(mode==='remote off')assert.equal(prefs().value.behavior6,false);
    if(mode==='remote role edit')assert.equal(JSON.parse(repo.get('char','a').payload).name,'Edited');
  }
});

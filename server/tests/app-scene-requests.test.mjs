import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

function load(file,name,globals={}){
  return runInNewContext(readFileSync(new URL('../../frontend/'+file+'.js',import.meta.url),'utf8')+'\n'+name,{AbortSignal,document:{addEventListener(){}},...globals});
}
const role={id:'a',name:'A',personality:'Avid reader'};
for(const scene of ['together-invite-generate','together-invite','book-discussion','shopping-recommendation']){
  test(scene+' binds the selected role without forwarding duplicate private history',async()=>{
    const calls=[],bindings=[];
    const client={language:async(path,body)=>{calls.push(body);return {text:'Done'};}};
    const api=load('model-requests','createModelRequests',{SnowPhoneModelClient:client})({
      state:{settings:{history:7},user:{name:'Sam'},couples:{a:{invitation:{day:'2030-01-01'}}}},
      uuid:()=> 'token',pic:()=>'',dailyZone:()=> 'UTC',accountMode:true
    },{memoryPage:{memoryPreview:{live:true,binding:async(...args)=>{bindings.push(args);return {channel:'c'};}}}});
    const book=scene==='book-discussion',shop=scene==='shopping-recommendation';
    const images=scene==='together-invite'?[{kind:'photo',base64:'fixture'}]:undefined;
    await api.requestGlobalText(scene,{current:{text:'Sample'},history:[{role:'user',text:'Local'}],
      app:shop?{conversation:'Local',categories:'[]'}:{},persona:{name:'A'}},AbortSignal.timeout(2000),()=>{},{role:'a'},undefined,images);
    assert.deepEqual(bindings,[['a',true,scene]]);
    const [body]=calls;
    assert.equal(body.sceneRef.role,'a');
    assert.equal(body.context.history,7);
    assert.equal(body.input.history.length,book?1:0);
    if(shop)assert.equal(body.input.app.conversation,'[]');
    assert.equal(body.chatImages,images);
  });
}

test('shopping uses the selected profile and only its own recent product names even before the first chat',async()=>{
  const sent=[];
  const api=load('shopping','createShopping')({state:{roles:[role],shopping:{cart:[],recommendations:{
    a:[{title:'Lamp'}],b:[{title:'Unrelated'}]}}},view:{addEventListener(){}},route:{},role:()=>role,messages:()=>[],eligibleChatContext:()=>true,
    characterPersona:c=>({name:c.name,personality:c.personality}),requestGlobalText:async(_scene,input)=>{sent.push(input);return '[]';},
    textRequestFailure:e=>e.message});
  api.shopAction({dataset:{shop:'recommend'}});
  await Promise.resolve();
  assert.equal(sent.length,1);
  assert.equal(sent[0].persona.personality,role.personality);
  assert.deepEqual(JSON.parse(sent[0].app.existingNames),['Lamp']);
  assert.doesNotMatch(JSON.stringify(sent[0]),/Unrelated/);
});

test('reading annotation retains the passage, reading lore and recent notes from the same book and role',async()=>{
  const key=JSON.stringify(['a','Book','Writer']),sent=[];
  const api=load('inspection','createInspection')({state:{roles:[role],bookNotes:{[key]:[{passage:'Previous',text:'Old note'}]}},
    requestGlobalText:async(_scene,input)=>{sent.push(input);return 'New note';},characterPersona:()=>role,
    worldbookContext:()=> 'Reading lore',textResponseLanguage:()=>({}),save(){},render(){},view:{addEventListener(){},querySelectorAll:()=>[]}});
  api.inspected.role='a';
  await api.submitInspected({dataset:{bookNote:key}},new Map([['passage','Exact quote']]));
  assert.equal(sent[0].app.excerpt,'Exact quote');
  assert.equal(sent[0].worldbook,'Reading lore');
  assert.deepEqual(Array.from(sent[0].history,m=>m.text),['Previous','Old note']);
});

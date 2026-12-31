import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {AppToolPolicy} from '../dist/core/app-tool-policy.js';
import {BrowserToolBridge} from '../dist/core/browser-tool-bridge.js';
import {encodeRecord} from '../dist/business/library-import.js';

const event={date:'2032-03-29',time:'09:00',title:'约定 · 原文',repeat:'never',note:''};
const initial={species:'lemon',health:70,care:1,slot:1,done:''};

for(const [name,permission,args,value={status:'ok'}] of [
  ['change_chat_theme','theme.change',{theme:'lilac'}],
  ['publish_character_moment','moments.publish',{text:'原文🌿'}],
  ['draft_user_moment','moments.user.publish',{text:'原文🌿'}],
  ['draft_user_reply','moments.user.reply',{text:'原文🌿'}],
  ['manage_shared_music','music.control',{action:'create',title:'晚风'},{status:'ok',title:'晚风',count:0}],
  ['manage_shared_music','music.control',{action:'add'},{status:'ok',title:'晚风',count:2}],
  ['manage_shared_music','music.control',{action:'replace',playlistIndex:0},{status:'ok',title:'晚风',count:2}],
  ['respond_takeout_proxy','takeout.order',{ref:randomUUID(),decision:'accept'}],
  ['expedite_shopping_gift','shopping.order',{ref:randomUUID()}],
  ['edit_signed_note','notes.read',{ref:randomUUID(),text:'原文🌿'}],
  ['set_signed_note_star','notes.read',{ref:randomUUID(),starred:true}],
  ['use_x_forum','forum.use',{action:'publish',text:'原文🌿'},{status:'ok',id:'post'}]
])test('a success without a matching commit is rejected · '+name+' '+(args.action||''),async t=>{
  const {send}=fixture(t,[permission]);
  await assert.rejects(send(name,args,value),{code:'tool_result_invalid'});
});

for(const mode of ['absent','wrong amount','old','withdrawn','already_recorded','saved'])test('wallet gift · '+mode,async t=>{
  const {send,turnId,repo}=fixture(t,['wallet.gift']);
  const id='char-gift:a:'+turnId,note='甜点',cents=350,message=randomUUID();
  function save(){
    repo.apps.apply(randomUUID(),{action:'ledger',revision:0,value:{id:'transfer:'+id,kind:'transfer',cents,createdAt:1},
      messages:[{role:'a',id:message,value:{author:'char',kind:'transfer',text:'礼物',transferNote:note,transferId:id,transferCents:cents}}]});
  }
  const status=mode==='already_recorded'?mode:'ok';
  if(mode==='old'||mode==='already_recorded')save();
  const result=send('give_user_simulated_money',{cents,note},{status,cents:mode==='wrong amount'?1:cents},()=>{
    if(mode!=='old'&&mode!=='already_recorded'&&mode!=='absent')save();
    if(mode==='withdrawn')repo.db.prepare("UPDATE messages SET deleted=1 WHERE id=?").run(message);
  });
  if(mode==='saved'||mode==='already_recorded')assert.equal((await result)[0].value.status,status);
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const domain of ['shopping','takeout'])for(const mode of ['absent','old','wrong amount','wrong title','withdrawn','saved'])
  test(domain+' gift · '+mode,async t=>{
    const {send,turnId,repo}=fixture(t,[domain+'.order']);
    const shop=domain==='shopping',id='gift-'+turnId,message=randomUUID(),title=shop?'杯子':'无糖豆浆',cents=1000;
    const save=()=>repo.apps.apply(randomUUID(),{action:'checkout',role:'a',domain,id,walletRevision:0,
      value:{id,roleId:'a',recipientId:'user',payment:'character',createdAt:10,...(shop?
        {lines:[{id:'mug',title,cents,qty:1}],arrivesAt:20}:{total:10,status:'delivering',deliverAt:20,items:[{name:title,quantity:1,price:5}]})},
      messages:[{id:message,role:'a',value:{author:'char',text:'gift',[shop?'shopOrderId':'deliveryOrderId']:id}}]});
    if(mode==='old')save();
    const result=send('place_'+domain+'_order',shop?{product:'mug'}:{dish:'soy-milk'},
      {status:'ok',orderId:id,title:mode==='wrong title'?'other':title,cents:mode==='wrong amount'?1:cents},()=>{
        if(mode!=='old'&&mode!=='absent')save();
        if(mode==='withdrawn')repo.db.prepare("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id=?").run(message);
      });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });

for(const mode of ['saved','by name','wrong name','in transit','no notification','late shipment','missing flag','not requested','hidden delivery'])
  test('instant shopping gift · '+mode,async t=>{
    const {send,turnId,repo}=fixture(t,['shopping.order']);
    const id='gift-'+turnId,title='Ｍug',cents=1000,named=mode.endsWith('name');
    const args=named?{productName:mode==='by name'?'mug':'cup'}:{product:'mug'};
    const deliverNow=!['not requested','hidden delivery'].includes(mode);
    const result=send(named?'send_shopping_gift':'place_shopping_order',{...args,deliverNow},
      {status:'ok',orderId:id,title,cents,...(!['missing flag','hidden delivery'].includes(mode)&&{delivered:true})},()=>{
        repo.apps.apply(randomUUID(),{action:'checkout',role:'a',domain:'shopping',id,walletRevision:0,
          value:{id,roleId:'a',recipientId:'user',payment:'character',createdAt:10,lines:[{id:'mug',title,cents,qty:1}],
            shippedAt:mode==='late shipment'?11:10,arrivesAt:mode==='in transit'?20:10,
            ...(!['in transit','no notification'].includes(mode)&&{notifiedAt:10})},
          messages:[{id:randomUUID(),role:'a',value:{author:'char',text:'gift',shopOrderId:id}}]});
      });
    if(mode==='saved'||mode==='by name')assert.equal((await result)[0].value.delivered,true);
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });

for(const mode of ['saved','wrong dish','wrong restaurant'])test('named takeout gift · '+mode,async t=>{
  const {send,turnId,repo}=fixture(t,['takeout.order']);
  const id='gift-'+turnId,title='无糖豆浆',shop='早餐店';
  const result=send('send_takeout_gift',{dishName:mode==='wrong dish'?'牛奶':title,shopName:mode==='wrong restaurant'?'其他店':shop},
    {status:'ok',orderId:id,title,cents:1000},()=>{
      repo.apps.apply(randomUUID(),{action:'checkout',role:'a',domain:'takeout',id,walletRevision:0,
        value:{id,roleId:'a',recipientId:'user',payment:'character',createdAt:10,shop,total:10,status:'delivering',
          deliverAt:20,items:[{name:title,quantity:1,price:5}]},
        messages:[{id:randomUUID(),role:'a',value:{author:'char',text:'gift',deliveryOrderId:id}}]});
    });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

function fixture(t,permissions=[]){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const grants=repo.appGrants(true);
  repo.db.prepare("INSERT INTO imports(digest,summary,apps_summary,life_summary,social_summary,conversation_summary) VALUES('mock','{}','{}','{}','{}','{}')").run();
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{behavior4:true}});
  for(const role of ['a','b'])repo.save('char',role,0,{name:role},randomUUID(),randomUUID());
  for(const permission of ['calendar.read','garden.read',...permissions])grants.allow('a',permission);
  const policy=new AppToolPolicy(Date.now,false,undefined,undefined,grants);
  const owner={id:'test',expiresAt:Date.now()+60000};
  const {reference}=policy.resume(owner,randomUUID(),'a');
  const bridge=new BrowserToolBridge(policy);
  const {connectionId}=bridge.register(owner,reference);
  const turnId=randomUUID(),attemptId=randomUUID();
  const send=async(name,args,value,commit,after)=>{
    const active=bridge.begin(owner,connectionId,{turnId,attemptId,mcp:true},new AbortController().signal,async(type,operation)=>{
      assert.equal(type,'tool_request');
      commit?.(operation);
      await bridge.accept(owner,{...operation,result:{status:'success',value}});
      assert.throws(()=>bridge.accept(owner,{...operation,result:{status:'success',value}}),{code:'tool_result_invalid'});
    });
    try{
      const result=await active.resolve([{name,arguments:args,callId:'test'}]);
      if(after){after();active.beforeRound();}
      return result;
    }
    finally{active.close();}
  };
  const eventId=randomUUID();
  const saveEvent=(role,payload=event)=>repo.life.fromPage(randomUUID(),[
    {domain:'calendar',action:'save',role,id:eventId,expectedRevision:0,payload}]);
  const calendar=commit=>send('create_calendar_event',{title:event.title,date:event.date,time:event.time,utcOffsetMinutes:0},
    {status:'ok',eventId},commit);
  const garden=(garden,expectedRevision=1)=>repo.social.saveRecord(randomUUID(),{
    domain:'couple',role:'a',id:'a',expectedRevision,value:{acceptedAt:1,garden}});
  const stage=(operation,changes)=>bridge.stagePage(owner,operation.operationId,changes);
  return {saveEvent,calendar,send,garden,turnId,repo,stage,bridge,owner,connectionId,reference,policy};
}

for(const mode of ['saved','missing','extra','blank title','wrong count','not requested'])test('playlist first track · '+mode,async t=>{
  const {repo,stage,send}=fixture(t,['music.control']);
  const title='晚风',track={title:mode==='blank title'?'  ':'一首歌',artist:'歌手'};
  const tracks=mode==='missing'?[]:mode==='extra'?[track,track]:[track];
  const args={action:'create',title,...(mode!=='not requested'&&{queueIndex:0})};
  const result=send('manage_shared_music',args,{status:'ok',title,count:mode==='wrong count'?0:tracks.length},operation=>{
    const command={action:'edit',kind:'playlist',id:'shared:a',role:'a',revision:0,value:{title,tracks}};
    const operationId=randomUUID(),proof=stage(operation,[{type:'app',body:{command,operationId}}]);
    repo.apps.apply(operationId,command);
    if(proof.verify())proof.commit();
  });
  if(mode==='saved')assert.equal((await result)[0].value.count,1);
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const action of ['next','previous'])test('account playback needs a track and its actual playback state · '+action,async t=>{
  for(const incomplete of [{},{title:'晚风'},{playing:true},{title:'  ',playing:true}]){
    const {send}=fixture(t,['music.control']);
    await assert.rejects(send('manage_shared_music',{action},{status:'ok',...incomplete}),{code:'tool_result_invalid'});
  }
  const {send}=fixture(t,['music.control']);
  await assert.rejects(send('manage_shared_music',{action},{status:'unavailable',title:'晚风',playing:true}),{code:'tool_result_invalid'});
  for(const value of [{status:'unavailable'},{status:'ok',title:'晚风',playing:false}]){
    const {send}=fixture(t,['music.control']);
    assert.deepEqual((await send('manage_shared_music',{action},value))[0].value,value);
  }
});

for(const mode of ['wrong operation','no commit','other role','late edit','saved'])test('playlist transaction · '+mode,async t=>{
  const {repo,stage,send}=fixture(t,['music.control']);
  const title='歌单 · 原文';
  const result=send('manage_shared_music',{action:'create',title},{status:'ok',title,count:0},operation=>{
    const role=mode==='other role'?'b':'a';
    const command={action:'edit',kind:'playlist',id:'shared:'+role,role,revision:0,value:{title,tracks:[]}};
    const changes=[{type:'app',body:{command,operationId:randomUUID()}}];
    assert.equal(operation.pageReceipt,true);
    if(mode==='wrong operation'){
      assert.throws(()=>stage({operationId:randomUUID()},changes),{code:'app_tool_permission_denied'});
      return;
    }
    const proof=stage(operation,changes);
    repo.apps.apply(changes[0].body.operationId,command);
    assert.equal(proof.verify(),mode!=='other role');
    if(mode!=='no commit'&&mode!=='other role')proof.commit();
    if(mode==='late edit')repo.apps.apply(randomUUID(),{...command,revision:1,value:{title:'changed',tracks:[]}});
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const name of ['draft_user_moment','publish_character_moment','draft_user_reply'])test(name+' · transaction',async t=>{
  const {stage,send,repo}=fixture(t,['moments.publish','moments.user.publish','moments.user.reply']);
  const id=randomUUID(),text='晚安 🍋',reply=name==='draft_user_reply';
  const post={id,expectedRevision:0,action:'save',value:{id,text:reply?'post':text,visibility:'public',
    ...(name==='publish_character_moment'&&{author:'a'})}};
  if(reply)repo.social.saveMoment(randomUUID(),post);
  const result=await send(name,{text},{status:'ok'},operation=>{
    const body=reply?{id,action:'comment',expectedRevision:1,commentId:randomUUID(),value:{text}}:post;
    const proof=stage(operation,[{type:'moment',body}]);
    repo.social.saveMoment(randomUUID(),body);
    assert.ok(proof.verify());
    proof.commit();
  });
  assert.equal(result[0].value.status,'ok');
});

for(const mode of ['unchanged','rewritten','made public','unrelated','inserted'])test('reply batch · '+mode,async t=>{
  const {stage,send,repo}=fixture(t,['moments.user.reply']);
  const id=randomUUID(),text='回复原文',post={id,text:'existing',visibility:mode==='made public'?'private':'public'};
  if(mode!=='inserted')repo.social.saveMoment(randomUUID(),{id,action:'save',expectedRevision:0,value:post});
  const result=send('draft_user_reply',{text},{status:'ok'},operation=>{
    const other=mode==='unrelated',fresh=mode==='inserted'||other;
    const save={id:other?randomUUID():id,action:'save',expectedRevision:fresh?0:1,
      value:{...post,text:mode==='rewritten'?'changed':post.text,visibility:'public'}};
    const comment={id,action:'comment',commentId:randomUUID(),expectedRevision:fresh?1:2,value:{text}};
    const proof=stage(operation,[save,comment].map(body=>({type:'moment',body})));
    for(const body of [save,comment])repo.social.saveMoment(randomUUID(),body);
    if(proof.verify())proof.commit();
  });
  if(mode==='unchanged')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

test('repeated shares require the exact live message for this turn',async t=>{
  const {send,repo,turnId}=fixture(t,['forum.use']);
  const postId=randomUUID(),id=randomUUID(),args={action:'share',postId};
  const operations={},value={posts:[{id:postId,author:'char:a',text:'旧帖原文',at:1}],following:[],likes:{},reposts:{},
    charActors:{'char:a':{profile:{},likes:{},reposts:{},votes:{},following:{},operations}}};
  const share=id=>({role:'a',id,message:{id,role:'a',author:'char',forumPostId:postId,text:'旧帖原文',createdAt:1}});
  repo.social.saveForum(randomUUID(),{expectedRevision:0,value,share:share(randomUUID())});
  const result=await send('use_x_forum',args,{status:'ok',id},operation=>{
    operations[turnId+'|'+JSON.stringify(args)]=id;
    repo.social.saveForum(operation.operationId,{expectedRevision:1,value,share:share(id)},{role:'a',turnId,args});
  });
  assert.equal(result[0].value.id,id);
});

for(const mode of ['known','deleted','revised'])test('forum duplicate rechecks the current post · '+mode,async t=>{
  const {send,repo,id,args,save}=forumPublish(t);
  save(randomUUID());
  if(mode==='deleted')repo.db.prepare('DELETE FROM forum_posts WHERE id=?').run(id);
  if(mode==='revised')repo.db.prepare("UPDATE forum_posts SET payload=json_set(payload,'$.text','已更正') WHERE id=?").run(id);
  const result=send('use_x_forum',args,{status:'already_recorded',id});
  if(mode==='known')assert.equal((await result)[0].value.status,'already_recorded');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const action of ['like','repost','vote','follow','profile','configure_feed','delete_own'])
  for(const mode of ['saved','changed','duplicate'])test('forum effect · '+action+' · '+mode,async t=>{
    const {send,turnId,repo}=fixture(t,['forum.use']);
    const postId=randomUUID(),authorId='person';
    const args={action,...({
      profile:{name:'Name',bio:'About',handle:'Alice'},configure_feed:{posts:1,comments:2,countries:['NZ']},
      follow:{authorId,enabled:true},vote:{postId,option:0},delete_own:{postId}
    }[action]??{postId,enabled:true})};
    const actor={profile:{},likes:{},reposts:{},votes:{},following:{},operations:{}};
    const post={id:postId,author:action==='delete_own'?'char:a':authorId,text:'合成',at:1,poll:{options:['a','b']}};
    const value={posts:[post],people:{[authorId]:{name:'User'}},following:[],likes:{},reposts:{},charActors:{'char:a':actor}};
    repo.social.saveForum(randomUUID(),{expectedRevision:0,value});
    actor.operations[turnId+'|'+JSON.stringify(Object.fromEntries(Object.entries(args).sort(([a],[b])=>a.localeCompare(b))))]='';
    if(action==='profile')actor.profile={name:'Name',bio:'About',handle:'alice'};
    else if(action==='configure_feed')actor.preferences={posts:1,comments:2,countries:['NZ']};
    else if(action==='delete_own')value.posts=[];
    else if(action==='follow')actor.following[authorId]=true;
    else actor[action+'s'][postId]=action==='vote'?0:10;
    const save=id=>repo.social.saveForum(id,{expectedRevision:1,value},{role:'a',turnId,args});
    const change=()=>{
      if(action==='profile')actor.profile.bio='Changed';
      else if(action==='configure_feed')actor.preferences.posts=0;
      else if(action==='delete_own')value.posts=[post];
      else if(action==='follow')actor.following={};
      else if(action==='vote')actor.votes[postId]=1;
      else actor[action+'s']={};
      repo.social.saveForum(randomUUID(),{expectedRevision:2,value});
    };
    if(mode==='duplicate'){save(randomUUID());change();}
    const result=send('use_x_forum',args,{status:mode==='duplicate'?'already_recorded':'ok'},
      mode==='duplicate'?undefined:op=>save(op.operationId),mode==='changed'?change:undefined);
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });

for(const mode of ['saved','empty','wrong text','deleted','old'])test('forum refresh evidence · '+mode,async t=>{
  const {send,turnId,repo}=fixture(t,['forum.use']);
  const args={action:'refresh'},post={id:randomUUID(),author:'reader',text:'草稿',at:1};
  const operations={},value={posts:[],following:[],likes:{},reposts:{},
    charActors:{'char:a':{profile:{},likes:{},reposts:{},votes:{},following:{},operations}}};
  if(mode==='old'){value.people={reader:{name:'A'}};value.posts.push(post);}
  repo.social.saveForum(randomUUID(),{expectedRevision:0,value});
  const posts=mode==='empty'?[]:[{id:post.id,authorId:post.author,text:mode==='wrong text'?'other':post.text}];
  const result=send('use_x_forum',args,{status:'ok',posts},op=>{
    operations[turnId+'|'+JSON.stringify(args)]='';
    value.people={reader:{name:'A'}};
    if(mode!=='old')value.posts.push(post);
    repo.social.saveForum(op.operationId,{expectedRevision:1,value},{role:'a',turnId,args});
  },mode==='deleted'?()=>repo.db.prepare('DELETE FROM forum_posts WHERE id=?').run(post.id):undefined);
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

function forumPublish(t){
  const {send,repo,turnId}=fixture(t,['forum.use']);
  const id=randomUUID(),args={action:'publish',text:'合成帖子'};
  const value={posts:[{id,author:'char:a',text:args.text,at:1}],following:[],likes:{},reposts:{},
    charActors:{'char:a':{profile:{},likes:{},reposts:{},votes:{},following:{},operations:{[turnId+'|'+JSON.stringify(args)]:id}}}};
  const save=key=>repo.social.saveForum(key,{expectedRevision:0,value},{role:'a',turnId,args});
  return {send,repo,id,args,save};
}

for(const mode of ['wrong operation','old','saved'])test('forum publish · '+mode,async t=>{
  const {send,id,args,save}=forumPublish(t);
  if(mode==='old')save(randomUUID());
  const result=send('use_x_forum',args,{status:'ok',id},operation=>{
    if(mode!=='old')save(mode==='saved'?operation.operationId:randomUUID());
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const mode of ['absent','old turn','changed','saved']){
  test('couple question · '+mode,async t=>{
    const {send,garden,turnId,repo}=fixture(t);
    garden({},0);
    const question='下雨了吗？';
    const result=send('couple_question',{question},{status:'ok'},()=>{
      if(mode!=='absent')repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:1,
        value:{invitation:{kind:'answer',sourceTurn:mode==='old turn'?randomUUID():turnId,question:mode==='changed'?'other':question}}});
    });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });
  test('harvest comment · '+mode,async t=>{
    const {send,garden,turnId}=fixture(t);
    const lemon={count:2,harvest:1},comment='新鲜 🍋';
    garden({journal:{lemon}},0);
    const turn=mode==='old turn'?randomUUID():turnId;
    const result=send('comment_garden_harvest',{species:'lemon',comment},{status:'ok'},()=>{
      if(mode!=='absent')garden({journal:{lemon:{...lemon,charNote:mode==='changed'?'other':comment}},agentTurns:[turn],lastAgentTurn:turn});
    });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });
}

for(const mode of ['absent','old turn','revoked','revised','changed','saved'])test('keepsake · '+mode,async t=>{
  const {send,garden,turnId,repo}=fixture(t);
  garden({},0);
  const id=randomUUID(),text='原话 🌿',comment='纪念';
  repo.db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES(?,'a',1,1,'user',?,?)")
    .run(id,mode==='old turn'?randomUUID():turnId,JSON.stringify({text}));
  const result=send('keep_message',{comment},{status:'ok'},()=>{
    if(mode!=='absent')repo.social.saveRecord(randomUUID(),{domain:'keepsake',role:'a',id,expectedRevision:0,
      value:{id,text:mode==='changed'?'other':text,by:'char',charNote:comment}});
    if(mode==='revised')repo.db.prepare('UPDATE messages SET revision=revision+1 WHERE id=?').run(id);
    if(mode==='revoked')repo.db.prepare("UPDATE messages SET payload='{\"revoked\":true}' WHERE id=?").run(id);
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const mode of ['absent','old turn','other role','anchor','duplicate','saved','already_recorded'])test('reading bubble · '+mode,async t=>{
  const {send,turnId,repo:{db}}=fixture(t,['book.annotate']);
  const text='一条气泡',title='书名';
  db.prepare("INSERT INTO books(id,revision,ordinal,payload) VALUES('b',1,1,?)").run(encodeRecord({title}));
  db.exec("INSERT INTO media_objects VALUES('m',printf('%064d',1),'text/plain',42); INSERT INTO book_versions VALUES('b','v','m',21)");
  db.prepare("INSERT INTO reading_states(book_id,version_id,char_id,payload) VALUES('b','v','a',?)").run(encodeRecord({anchor:7}));
  const save=()=>db.prepare("INSERT INTO reading_discussions VALUES('b',1,?)").run(encodeRecord({
    operation:'char-bubble:'+(mode==='old turn'?randomUUID():turnId),answer:text,question:'',
    charId:mode==='other role'?'b':'a',anchor:mode==='anchor'?8:7}));
  if(mode==='already_recorded')save();
  const status=mode==='already_recorded'?mode:'ok';
  const result=send('leave_reading_bubble',{text},{status,title},()=>{
    if(mode!=='absent'&&status==='ok')save();
    if(mode==='duplicate')db.exec("INSERT INTO reading_discussions SELECT book_id,2,payload FROM reading_discussions WHERE book_id='b'");
  });
  if(mode==='saved'||mode==='already_recorded')assert.equal((await result)[0].value.status,status);
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

for(const [task,before,after] of [
  ['plant_lemon',{}, {active:{...initial,care:0}}],
  ['prune',{active:initial},{active:{...initial,careSlots:{prune:1}}}],
  ['harvest',{active:{...initial,care:8}},{journal:{lemon:{count:1}}}]
])test('committed garden action · '+task,async t=>{
  const {send,garden,turnId}=fixture(t);
  garden(before,0);
  const result=await send('manage_shared_garden',{task},{status:'ok',task},
    ()=>garden({...after,agentTurns:[turnId],lastAgentTurn:turnId}));
  assert.deepEqual(result,[{callId:'test',value:{status:'ok',task}}]);
});

for(const mode of ['absent','different role','different event','prior event','saved'])test('calendar receipt · '+mode,async t=>{
  const {calendar,saveEvent}=fixture(t);
  if(mode==='prior event')saveEvent('a');
  const result=calendar(()=>{
    if(mode==='different role')saveEvent('b');
    if(mode==='different event')saveEvent('a',{...event,title:'other'});
    if(mode==='saved')saveEvent('a');
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});
for(const task of ['water','leave_note'])for(const mode of ['absent','different turn','different effect','saved'])
  test(task+' receipt · '+mode,async t=>{
    const {send,garden,turnId}=fixture(t);
    garden({active:initial},0);
    const actor=mode==='different turn'?randomUUID():turnId;
    const message='保留原文🌿',care=task==='water';
    const result=send(care?'tend_shared_plant':'manage_shared_garden',{task,message},
      {status:'ok',task,...(care&&{health:75,care:2})},()=>{
        if(mode==='absent')return;
        const active={...initial,note:{task:care?task:'note',at:1,text:mode==='different effect'?'other':message}};
        if(care)Object.assign(active,{health:75,care:2,done:'char',careSlots:{water:1}});
        garden({active,agentTurns:[actor],lastAgentTurn:actor});
      });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });

test('withdrawn business evidence cannot be fed into a later round',async t=>{
  const {send,repo}=fixture(t);
  const eventId=randomUUID();
  const create=()=>repo.life.fromPage(randomUUID(),[
    {domain:'calendar',action:'save',role:'a',id:eventId,expectedRevision:0,payload:event}]);
  await assert.rejects(send('create_calendar_event',{title:event.title,date:event.date,time:event.time,utcOffsetMinutes:0},
    {status:'ok',eventId},create,()=>repo.db.prepare('UPDATE calendar_events SET deleted=1 WHERE id=?').run(eventId)),
    {code:'tool_result_invalid'});
});

for(const mode of ['wrong theme','unrelated change','saved'])test('confirmed theme · '+mode,async t=>{
  const {send,stage,repo}=fixture(t,['theme.change']);
  const result=send('change_chat_theme',{theme:'lilac'},{status:'ok'},operation=>{
    const command={action:'edit',kind:'app',id:'settings',revision:1,
      value:{behavior4:true,background:mode==='wrong theme'?'暖杏色':'浅紫色',...(mode==='unrelated change'&&{font:14})}};
    const proof=stage(operation,[{type:'app',body:{command}}]);
    repo.apps.apply(randomUUID(),command);
    assert.equal(proof.verify(),mode==='saved');
    if(mode==='saved')proof.commit();
  });
  if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

test('each bridge poll checks durable grants once and still detects another device removing access',t=>{
  const {bridge,owner,connectionId,policy,repo}=fixture(t,['shopping.order']);
  const active=bridge.begin(owner,connectionId,{turnId:randomUUID(),attemptId:randomUUID(),mcp:true},
    new AbortController().signal,()=>assert.fail('no tool should run'));
  try{
    const read=t.mock.method(policy.grants,'read');
    assert.ok(active.beforeRound().includes('send_shopping_gift'));
    assert.equal(read.mock.callCount(),1);
    repo.db.exec("DELETE FROM role_app_grants WHERE role='a' AND scope='shopping.order'");
    assert.ok(!active.beforeRound().includes('send_shopping_gift'));
    repo.db.exec("DELETE FROM role_app_grants WHERE role='a'");
    assert.throws(()=>active.beforeRound(),{code:'app_tool_permission_denied'});
  }finally{active.close();}
});

for(const mode of ['disconnect','revoked','stale turn','restart'])test('no page commit after '+mode,async t=>{
  const {bridge,owner,connectionId,policy,reference,stage}=fixture(t,['theme.change']);
  const source=new AbortController();
  let current=true,denied=false;
  const active=bridge.begin(owner,connectionId,{turnId:randomUUID(),attemptId:randomUUID(),
    verifyTurn(){if(!current)throw Error('stale');}},source.signal,async(_,operation)=>{
    if(mode==='disconnect')source.abort();
    if(mode==='revoked')policy.unbind(owner,reference);
    if(mode==='stale turn')current=false;
    if(mode==='restart')assert.throws(()=>new BrowserToolBridge(policy).stagePage(owner,operation.operationId,[]));
    else assert.throws(()=>stage(operation,[]));
    denied=true;
    throw Error('cancelled');
  });
  try{
    await assert.rejects(active.resolve([{name:'change_chat_theme',callId:'edit',arguments:{theme:'lilac'}}]));
    assert.equal(denied,true);
  }finally{active.close();}
});

for(const name of ['create_signed_note','append_shared_note'])for(const mode of ['absent','revoked','modified','saved'])
  test(name+' current signature · '+mode,async t=>{
    const {repo,send,bridge,owner,turnId}=fixture(t,['notes.read']);
    const append=name==='append_shared_note',title='旅行',text='原文🌿',prior='已有',id=append?'shared':turnId;
    const edit=(revision,value)=>repo.apps.apply(randomUUID(),{action:'edit',kind:'note',id,revision,value},
      (turn,note)=>bridge.allowSignedNote(owner,turn,note));
    repo.db.prepare("INSERT INTO messages(id,role_id,ordinal,revision,author,turn_id,payload) VALUES('src','a',1,1,'user',?,?)")
      .run(turnId,JSON.stringify({text:'synthetic'}));
    if(append)edit(0,{id,body:prior,title});
    const result=send(name,append?{text}:{title,text},{status:'ok',noteId:id,updatedAt:2},({operationId})=>{
      if(mode==='absent')return;
      const signature={authorName:'a',authorRole:'a',sourceTurn:turnId,sourceOperation:operationId};
      const body=append?prior+'\n'+text:text;
      if(append)edit(1,{body,updatedAt:2,signedAppends:[{...signature,start:prior.length+1,end:body.length}]});
      else edit(0,{id,title,body,...signature,source:'chat',createdAt:2,updatedAt:2});
      if(mode==='revoked')repo.db.exec("UPDATE messages SET payload=json_set(payload,'$.revoked',1) WHERE id='src'");
      if(mode==='modified')repo.db.prepare("UPDATE notes SET payload=json_set(payload,'$.body','different') WHERE id=?").run(id);
    });
    if(mode==='saved')assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });

for(const mode of ['sole','other role also pending','zero notice on another order','ambiguous','new candidate','swapped candidate','already due',
  'missing notice','old notice','future notice','withdrawn'])
  test('sole pending shopping receipt · '+mode,async t=>{
    const {repo,send,stage}=fixture(t,['shopping.order']);
    const now=Date.now(),arrivesAt=now+60000;
    const gift=(role='a',arrival=arrivesAt)=>{
      const id=randomUUID();
      repo.apps.apply(randomUUID(),{action:'checkout',role,domain:'shopping',id,walletRevision:0,
        value:{id,roleId:role,recipientId:'user',payment:'character',createdAt:now-1000,arrivesAt:arrival,
          lines:[{id:'mug',title:'杯子',cents:1000,qty:1}]},
        messages:[{id:randomUUID(),role,value:{author:'char',text:'gift',shopOrderId:id}}]});
      return id;
    };
    let id=gift('a',mode==='already due'?now-1:arrivesAt);
    if(mode==='other role also pending'){
      repo.appGrants(true).allow('b','shopping.order');
      gift('b');
    }
    if(mode==='ambiguous')gift();
    if(mode==='zero notice on another order')
      repo.db.prepare("UPDATE orders SET payload=json_set(payload,'$.notifiedAt',0) WHERE id=?").run(gift());
    if(mode==='old notice')repo.conversations.appendLinkedMessage('a',randomUUID(),{author:'char',text:'old',kind:'shopArrived',shopOrderId:id});
    const notice=randomUUID();
    const result=send('expedite_shopping_gift',{onlyPending:true},{status:'ok'},operation=>{
      if(mode==='new candidate')gift();
      if(mode==='swapped candidate'){
        repo.db.prepare('UPDATE orders SET deleted=1 WHERE id=?').run(id);
        id=gift();
      }
      const arrival=mode==='future notice'?arrivesAt:now;
      const command={action:'order',id,revision:1,value:{shippedAt:now,arrivesAt:arrival,notifiedAt:arrival},
        messages:['missing notice','old notice'].includes(mode)?[]:[{id:notice,role:'a',value:{author:'char',text:'arrived',kind:'shopArrived',shopOrderId:id}}]};
      const operationId=randomUUID(),proof=stage(operation,[{type:'app',body:{command,operationId}}]);
      repo.apps.apply(operationId,command);
      if(proof.verify())proof.commit();
    },()=>{
      if(mode==='withdrawn')repo.db.prepare('UPDATE messages SET deleted=1 WHERE id=?').run(notice);
    });
    if(['sole','other role also pending','zero notice on another order'].includes(mode))assert.equal((await result)[0].value.status,'ok');
    else await assert.rejects(result,{code:'tool_result_invalid'});
  });

for(const mode of ['first goal','second goal','ordinary','capped','omitted','already rewarded','wrong actor','missing log','wrong day','bad timestamp','malformed log'])
  test('garden daily reward receipt · '+mode,t=>{
    const {repo,garden,turnId}=fixture(t);
    // March 11 in Shanghai has a one-watering goal, March 10 needs two, March 12 omits watering.
    const at=mode==='bad timestamp'?Number.MAX_SAFE_INTEGER:
      Date.parse(mode==='omitted'?'2032-03-11T17:00Z':mode==='second goal'||mode==='ordinary'?'2032-03-09T17:00Z':'2032-03-10T17:00Z');
    const history=['second goal','already rewarded'].includes(mode)?[{who:'user',task:'water',at:at-60000}]:[];
    const plant={...initial,care:mode==='capped'?7:1,careLog:history};
    garden({active:plant,careHistory:history},0);
    const check=repo.appGrants(true).receipt('a',turnId,'tend_shared_plant',{task:'water'},undefined,randomUUID(),
      mode==='wrong day'?'UTC':'Asia/Shanghai');
    const entry={who:mode==='wrong actor'?'user':'char',task:'water',at};
    const log=mode==='missing log'?history:mode==='malformed log'?{}:[...history,entry];
    const care=mode==='ordinary'?2:mode==='capped'?8:3;
    garden({agentTurns:[turnId],lastAgentTurn:turnId,careHistory:log,
      active:{...plant,done:'char',care,health:75,careSlots:{water:1},careLog:log,note:{task:'water',at}}});
    assert.equal(check({status:'ok',task:'water',health:75,care}),['first goal','second goal','ordinary','capped'].includes(mode));
  });

for(const kind of ['answer','photo'])test('a photo invitation receipt checks the stored format · '+kind,async t=>{
  const {send,garden,turnId,repo}=fixture(t);
  garden({},0);
  const question='May I see the view?';
  const result=send('couple_question',{question,kind:'photo'},{status:'ok'},()=>{
    repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:1,
      value:{invitation:{kind,sourceTurn:turnId,question}}});
  });
  if(kind==='photo')assert.equal((await result)[0].value.status,'ok');
  else await assert.rejects(result,{code:'tool_result_invalid'});
});

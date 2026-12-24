// The bar owns its conversation. Only a closed session publishes a recap in WeChat.
globalThis.createSnowAmber=function(host){
  const {view,go,save,gameReply,pending,render,back,roles,conversation,user,active,chat}=host;
  const ui=globalThis.SnowAmberView;
  const cache=new Map(),jobs=new Map(),replies=new Map(),busy=new Set(),reads=new Map();
  const request=body=>globalThis.SnowPhoneModelClient.amber(body,AbortSignal.timeout(30000));
  const selected=id=>roles().some(r=>r.id===id);
  let screen='hall',role='',recapId='',loading=0,navigation=0;
  const pages={bar:'roles',roles:'hall',recap:'history',history:'roles',edit:'roles',guide:'bar',
    menu:'bar',detail:'menu',games:'bar',dice:'games',rps:'games',wheel:'games',flight:'games',close:'bar'};
  const toast=text=>{
    document.getElementById('amber-notice')?.remove();
    const note=document.createElement('div');
    note.id='amber-notice';note.setAttribute('role','status');note.textContent=text;
    view.parentNode.append(note);
    setTimeout(()=>note.remove(),3500);
  };
  function refresh(){
    if(active()||chat())render();
  }
  function remember(id,data){
    const cards=new Map([...data.invitations,...data.events,...data.history.flatMap(s=>s.events)].map(c=>[c.id,c]));
    cache.set(id,{data,cards});
    return data;
  }
  function load(id,fresh=false){
    if(!selected(id))return Promise.reject(Error('role'));
    if(fresh||!reads.has(id)){
      const before=cache.get(id);
      const read=request({role:id,action:{type:'read'}}).then(value=>{
        // A read begun before a game action or reply must not undo that result.
        if(reads.get(id)!==read||cache.get(id)!==before)return cache.get(id)?.data;
        return remember(id,value);
      }).finally(()=>{if(reads.get(id)===read)reads.delete(id);});
      reads.set(id,read);
    }
    return reads.get(id);
  }
  const cardAt=(id,key)=>cache.get(id)?.cards.get(key);
  function bind(id,row){
    if(!row.amberCard)return row;
    const actual=cardAt(id,row.amberCard.id);
    if(actual?.type==='invite'&&actual.status==='accepted'&&actual.sessionId!==cache.get(id)?.data.active?.id)
      return {...row,amberCard:{...actual,status:'ended'}};
    if(actual?.status==='cancelled')return {...row,amberCard:{...actual,text:'点单已取消，未计入醉意。'}};
    return actual?{...row,amberCard:actual}:row;
  }
  function archivedMessages(id,session){
    // Only pre-isolation archives can reference a saved WeChat message.
    if(!session?.endedAt||!session.messageIds?.length)return [];
    const ids=new Set(session.messageIds);
    return conversation(id).filter(m=>ids.has(m.id)&&!m.revoked&&m.kind!=='amber');
  }
  const hasRecap=card=>conversation(card.roleId).some(m=>m.id===card.id||m.amberCard?.id===card.id);
  const pendingReply=id=>pending.has(id)||replies.has(id);
  // An older unanswered turn cannot be retried after a newer decision.
  function retryable(data){
    const last=data?.events.findLast(e=>e.respond);
    return last&&!last.settled?last:undefined;
  }
  // Presentation has no game authority. The server has settled one action already.
  // Any interruption releases the same waiter and cannot send another chat turn.
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let motion;
  function skipMotion(){motion?.finish();}
  function present(card,ticket){
    const target=card?.type==='reveal'?'flight':card?.type;
    if(!['flight','dice','rps'].includes(target)||card.type==='flight'||ticket!==navigation||
      !active()||screen!==target||role!==card.roleId||document.hidden||reduced.matches||
      document.body.dataset.snowPhoneMotion==='off'||cache.get(role)?.data.active?.id!==card.sessionId)return;
    const steps=target==='flight'?[['player',900],['choosing',950],['partner',850]]:
      [[target==='dice'?'rolling':'throwing',1140],['shown',520]];
    return new Promise(resolve=>{
      let timer,index=0;
      const round={role,card,finish(){
        if(motion!==round)return;
        clearTimeout(timer);
        motion=undefined;
        resolve();
      }};
      motion=round;
      function advance(){
        if(motion!==round)return;
        if(index===steps.length||ticket!==navigation||!active()||screen!==target||role!==round.role||
          document.hidden||reduced.matches||document.body.dataset.snowPhoneMotion==='off')return round.finish();
        const [phase,duration]=steps[index++];
        round.phase=phase;
        timer=setTimeout(advance,duration);
        render();
      }
      advance();
    });
  }
  reduced.addEventListener('change',skipMotion);
  window.addEventListener('pagehide',skipMotion);
  function model(id=role){
    return {
      english:host.systemLocale?.()==='en',get roles(){return roles();},get userName(){return user();},star:false,role:id,get page(){return screen;},
      get data(){return cache.get(id)?.data;},
      get recap(){return this.data?.history.find(s=>s.id===recapId);},
      get messages(){return screen==='recap'?archivedMessages(id,this.recap):[];},
      get missingRecap(){
        const card=this.recap?.events.find(e=>e.type==='end'&&Number.isFinite(e.startedAt));
        return card&&!hasRecap(card)?card:undefined;
      },
      get round(){return motion?.role===id?motion:undefined;},
      get busy(){return busy.has(id)||jobs.has(id);},get pending(){return pendingReply(id);},
      navigate,back:goBack,refresh,toast,act:a=>enqueue(a.role||id,a),send:text=>send(id,text),
      privateChat:target=>go('chat',target||id)
    };
  }
  function goBack(){
    if(!active()||screen==='hall'){reset();back();return;}
    void navigate(pages[screen]||'roles',role);
  }
  function reset(){
    skipMotion();
    ++navigation;loading=0;screen='hall';role='';recapId='';ui.reset();
  }
  function show(next,id,sessionId){
    if(id!==role)ui.reset();
    role=id;screen=next;recapId=sessionId||'';
    if(!active())go('游戏大厅',id||undefined);
    else render();
    view.scrollTop=0;
  }
  async function navigate(next,id=role,sessionId){
    skipMotion();
    if(next==='exit'){reset();back();return;}
    const ticket=++navigation;
    if(next==='hall'){reset();refresh();return;}
    if(!selected(id))id=roles()[0]?.id||'';
    if(!id){show('roles','');return;}
    if(id!==role||!cache.has(id)||['bar','roles','recap','history','flight'].includes(next)){
      loading=ticket;
      try{await load(id);}catch{toast('暂时无法读取酒吧，请稍后再试。');return;}
      finally{if(loading===ticket)loading=0;}
    }
    if(ticket!==navigation||!selected(id))return;
    const data=cache.get(id).data;
    if(next==='recap'&&!data.history.some(s=>s.id===sessionId)){toast('找不到这次酒局。');return;}
    if(next==='bar'&&!data.active)next='roles';
    show(next,id,sessionId);
  }
  async function open(button){
    const {role:id,id:key}=button.dataset;
    if(!selected(id)||!conversation(id).some(m=>!m.revoked&&m.amberCard?.id===key))return;
    const ticket=++navigation;
    try{
      const data=await load(id),card=cardAt(id,key);
      if(ticket!==navigation)return;
      if(!card?.sessionId){refresh();toast('这张邀请已失效。');return;}
      show(data.active?.id===card.sessionId?'bar':'recap',id,card.sessionId);
    }catch{toast('暂时无法读取酒局。');}
  }
  async function publishRecap(card){
    if(card?.type!=='end'||!selected(card.roleId)||hasRecap(card))return;
    const message={id:card.id,role:card.roleId,author:'user',kind:'amber',text:card.text,createdAt:card.at,amberCard:card};
    host.add(message);
    try{if(await save())return;}
    catch{/* The saved session can issue the same card again. */}
    host.remove(message);
    toast('酒局已保存，回顾卡未发出。可以在当晚回顾里补发。');
  }
  async function send(id,raw){
    if(!raw.trim()||pendingReply(id)||!cache.get(id)?.data.active)return false;
    if(cache.get(id).data.game.pending){toast('请先重试回应，或收回这杯。');return false;}
    if(raw.length>16000){toast('消息太长，请分开发送。');return false;}
    return enqueue(id,{type:'say',text:raw,turnId:crypto.randomUUID()});
  }
  function enqueue(id,a){
    if(!selected(id)||jobs.has(id)||busy.has(id))return Promise.resolve(false);
    const whenQueued=navigation,session=cache.get(id)?.data.active?.id;
    const job=Promise.resolve().then(async()=>{
      try{
        busy.add(id);
        const current=replies.get(id);
        if(current){
          toast('已排好，等这一轮回应后继续。');
          refresh();
          await current;
        }
        if(!selected(id)||pendingReply(id)||session!==cache.get(id)?.data.active?.id)return false;
        return await act(id,a,whenQueued);
      }
      catch(error){
        const hint={amber_not_enough_drinks:'请在酒单里保留两种不同酒精度的饮品。',amber_drink_pending:'请先处理上一杯饮品。',
          amber_stale:'另一处已更新酒局，请核对后再操作。',invalid_request:'请检查填写内容与酒图大小。'};
        toast(hint[error.code||error.message]||'操作未确认，已尝试重新读取酒局。');
        try{await load(id);}catch{/* A failed read never resubmits a game action. */}
        return false;
      }finally{
        if(jobs.get(id)===job)jobs.delete(id);
        busy.delete(id);
        if(active()||chat()===id&&['accept','decline','end'].includes(a.type))render();
      }
    });
    jobs.set(id,job);
    return job;
  }
  async function act(id,action,atPage){
    const type=action.type;
    const prior=cache.get(id)?.data;
    let data=await (reads.get(id)||(!prior||type==='start'||type==='accept'||type==='decline'?load(id):prior));
    if(type==='start'&&data.active){show('bar',id);return true;}
    if(type==='accept'||type==='decline'){
      const invitation=cardAt(id,action.inviteId);
      if(!invitation||invitation.status!=='pending'){
        if(invitation?.sessionId)show(data.active?.id===invitation.sessionId?'bar':'recap',id,invitation.sessionId);
        else toast('这张邀请已处理。');
        return false;
      }
    }
    const input={...action};delete input.role;
    const body={role:id,version:data.version,operationId:crypto.randomUUID(),action:input};
    // A lost response may follow a committed game action. Replay the same receipt, never the model request.
    let result;
    try{result=await request(body);}
    catch(error){
      if(!selected(id)||error.message!=='model_connection_failed'&&error.name!=='TimeoutError')throw error;
      result=await request(body);
    }
    const card=result.card;
    // A committed event is already durable. Reveal both sides before one reply.
    await present(card,atPage);
    data=remember(id,result);
    if(type==='end')await publishRecap(card);
    else if(card?.respond&&!card.settled&&card.sessionId===data.active?.id)respond(card);
    if(atPage!==navigation)return true;
    if(type==='accept'||type==='start')show('bar',id);
    if(type==='end')show('recap',id,card.sessionId);
    return card||true;
  }
  function respond(card){
    const id=card.roleId;
    if(!selected(id)||pendingReply(id))return;
    const job=(async()=>{
      try{
        if(!await gameReply(card))toast('回复未确认，请先查看记录。手动重试会重新请求模型。');
      }catch{toast('未能收到回应，请回到吧台核对。');}
      finally{
        try{await load(id,true);}
        catch{toast('暂时无法更新酒局，请稍后再试。');}
      }
    })().finally(()=>{
      if(replies.get(id)===job)replies.delete(id);
      if(active()&&role===id)render();
    });
    replies.set(id,job);
  }
  async function recover(id,resend){
    const vm=model(id);
    if(!selected(id)||vm.pending||vm.busy)return;
    const failed=resend?vm.missingRecap:retryable(vm.data);
    if(!failed)return;
    busy.add(id);
    try{
      const data=await load(id,true);
      const card=cardAt(id,failed.id);
      if(!card||card.sessionId!==failed.sessionId)return;
      if(resend)await publishRecap(card);
      else if(retryable(data)?.id===card.id&&card.sessionId===data.active?.id)respond(card);
    }catch{toast('无法确认酒局状态，请稍后再试。');}
    finally{busy.delete(id);refresh();}
  }
  async function completed(message){
    const id=message.role;
    if(conversation(id).at(-1)?.amberCard?.type!=='invite')return;
    try{
      await load(id,true);
      if(active()&&role===id||chat()===id)refresh();
    }catch{/* The saved invitation can be reopened from WeChat. */}
  }
  function screenHTML(){
    const vm=model();
    const unresolved=retryable(vm.data);
    const controls=screen==='bar'&&!vm.pending&&!vm.busy&&unresolved?
      '<div class="amber-recover">回应尚未确认 <button data-amber="retry">重试回应</button>'+
       (unresolved.type==='serve'?'<button data-amber="cancel">收回这杯</button>':'')+'</div>':'';
    return controls+ui.render(vm);
  }
  function cardHTML(message){
    if(!message.amberCard||message.revoked)return '';
    return ui.card(bind(message.role,message),model(message.role));
  }
  function mount(){
    if(!active())skipMotion();
    if(active()){
      const thread=view.querySelector('[data-amber-thread]');
      if(thread)thread.scrollTop=thread.scrollHeight;
    }else{
      const id=chat();
      if(id&&!cache.has(id)&&!reads.has(id)&&conversation(id).some(m=>m.amberCard))
        void load(id).then(()=>{if(chat()===id)render();}).catch(()=>{});
    }
  }
  view.addEventListener('click',e=>{
    const b=e.target.closest('button[data-amber]');
    if(!b)return;
    e.preventDefault();e.stopImmediatePropagation();
    const action=b.dataset.amber;
    const id=b.dataset.role||chat()||role;
    if(action==='open')void open(b);
    else if(action==='retry'||action==='resend')void recover(id,action==='resend');
    else if(action==='cancel'){
      const card=cache.get(id)?.data.events.findLast(e=>e.type==='serve'&&!e.settled);
      if(card)void enqueue(id,{type:'cancel',eventId:card.id});
    }else if(!loading)void ui.click(b,model(id));
  },true);
  view.addEventListener('submit',e=>{
    if(!e.target.matches('form[data-amber-chat]'))return;
    e.preventDefault();e.stopImmediatePropagation();void ui.submit(e.target,model());
  },true);
  view.addEventListener('input',e=>{
    if(e.target.matches('[data-ed],[data-amber-text],[data-gm-custom]'))ui.input(e.target,model());
  });
  view.addEventListener('change',e=>{
    if(e.target.matches('[data-ed-choose],[data-ed-file]'))void ui.change(e.target,model());
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)skipMotion();
    if(!document.hidden&&active()&&role&&screen==='bar')void navigate('bar',role);
  });
  return {screenHTML,cardHTML,completed,reset,mount,
    back(){if(!active()||screen==='hall')return false;goBack();return true;}};
};

// Only the account gateway offers continuation. The standalone client keeps its own lifecycle.
export const taskClient=`(send,user,session)=>{
  const reader=crypto.randomUUID(),turns=new Map(),receiving=new Set();
  let timer,polling;
  async function control(action,id){
    const reply=await send('/api/accounts/tasks',{method:'POST',mode:'same-origin',redirect:'error',
      headers:{'Content-Type':'application/json','X-SP-Account':user},keepalive:action!=='take',
      body:JSON.stringify({reader,action,id}),signal:AbortSignal.timeout(20000)});
    if(!reply.ok)throw Error('task_unavailable');
    return reply.json();
  }
  function tell(action,id){void control(action,id).catch(()=>{});}
  async function receive(task,owner){
    const id=task.id;
    if(receiving.has(id))return;
    receiving.add(id);
    const lease=setInterval(()=>tell('renew',id),20000);
    const release=()=>{clearInterval(lease);tell('release',id);};
    owner.addEventListener('abort',release,{once:true});
    let handled=false;
    try{
      try{handled=await window.snowRecoverTask?.(task)===true;}catch{}
      if(!owner.aborted&&!handled)handled=await window.snowTaskInbox?.(task)===true;
    }catch{}finally{
      owner.removeEventListener('abort',release);
      clearInterval(lease);
      receiving.delete(id);
      if(!owner.aborted)tell(handled?'ack':'release',id);
    }
  }
  async function recover(){
    const owner=session();
    if(owner.aborted||polling===owner||!window.snowRecoverTask)return;
    clearTimeout(timer);
    polling=owner;
    try{
      const seen=new Set();
      while(!owner.aborted){
        const {task,pending}=await control('take');
        if(owner.aborted){if(task)tell('release',task.id);break;}
        if(!task||seen.has(task.id)){
          if(pending)timer=setTimeout(recover,2000);
          break;
        }
        seen.add(task.id);
        void receive(task,owner);
      }
    }catch{/* Retry on the next verified return. */}
    finally{if(polling===owner)polling=undefined;}
  }
  window.addEventListener('snow-tasks-ready',recover);
  window.addEventListener('snow-account-restored',recover);
  window.addEventListener('online',recover);
  async function submit(resource,init){
    const id=crypto.randomUUID(),owner=session();
    owner.throwIfAborted();
    let attempt,finished=false;
    const path=new URL(resource,location.href).pathname;
    const purpose=init.headers.get('X-SP-Bill-Purpose');
    if(path==='/api/v1/b2/private-chat'||path==='/api/v1/b2/language/desktop-note-plan'||
       path==='/api/v1/b2/language/together-invite-generate'||
       path==='/api/v1/b2/image/generate'&&purpose==='private-chat-auto-image'||
       path==='/api/v1/b2/voice/tts'&&purpose==='private-chat-auto-voice'){
      try{attempt=JSON.parse(init.body).attemptId;}catch{}
    }
    init.headers.set('X-SP-Task',id);
    init.headers.set('X-SP-Reader',reader);
    const finish=action=>{
      if(finished)return;
      finished=true;
      if(attempt&&turns.get(attempt)===finish)turns.delete(attempt);
      init.signal?.removeEventListener('abort',abort);
      owner.removeEventListener('abort',leave);
      tell(action,id);
    };
    const leave=()=>finish('detach');
    const abort=()=>{
      if(owner.aborted||!navigator.onLine)return leave();
      if(init.signal?.reason?.message!=='page_detached')return finish('cancel');
      leave();
      if(!polling)timer=setTimeout(recover,500);
    };
    owner.addEventListener('abort',leave,{once:true});
    init.signal?.addEventListener('abort',abort,{once:true});
    try{
      const response=await send(resource,init);
      if(response.ok&&attempt&&!finished){
        // The application confirms delivery after saving the matching attempt.
        turns.set(attempt,finish);
        return response;
      }
      // Consume a tee without accumulating media in a second array buffer.
      void (async()=>{
        const stream=response.clone().body?.getReader();
        if(stream)while(!(await stream.read()).done){}
        finish('ack');
      })().catch(leave);
      return response;
    }catch(error){
      if(init.signal?.aborted)abort();else leave();
      throw error;
    }
  }
  submit.confirmTurn=attempt=>turns.get(attempt)?.('ack');
  return submit;
}`;

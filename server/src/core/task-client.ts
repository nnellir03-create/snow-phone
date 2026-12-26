// Only the account gateway offers continuation. The standalone client keeps its own lifecycle.
export const taskClient=`(send,user,session)=>{
  const reader=crypto.randomUUID(),turns=new Map(),receiving=new Set();
  let timer,polling,retry;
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
    const claim=new AbortController();
    let finished=false;
    const finish=action=>{
      // A restored session can take this id before the old recovery returns.
      if(finished)return;
      finished=true;
      owner.removeEventListener('abort',release);
      document.removeEventListener('visibilitychange',visible);
      clearInterval(lease);
      receiving.delete(id);
      if(action!=='ack')claim.abort();
      if(action)tell(action,id);
    };
    const renew=async()=>{
      try{if((await control('renew',id)).renewed===false)finish();}catch{/* Retry after reconnection. */}
    };
    const lease=setInterval(renew,20000);
    const visible=()=>{if(!document.hidden)void renew();};
    document.addEventListener('visibilitychange',visible);
    const release=()=>finish('release');
    owner.addEventListener('abort',release,{once:true});
    let handled=false;
    try{
      try{handled=await window.snowRecoverTask?.(task,claim.signal)===true;}catch{}
      if(!finished&&!handled)handled=await window.snowTaskInbox?.(task,claim.signal)===true;
    }catch{}finally{
      finish(handled?'ack':'release');
    }
  }
  async function recover(allowRetry=true){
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
    }catch(error){
      // A lost take may already hold a 60-second lease. Retry only the read.
      if(allowRetry&&!owner.aborted&&error?.message!=='task_unavailable'&&retry!==owner){
        retry=owner;
        setTimeout(()=>{if(retry===owner)retry=undefined;if(!owner.aborted)void recover(false);},61000);
      }
    }
    finally{if(polling===owner)polling=undefined;}
  }
  if(window.snowTaskPending!==false)window.addEventListener('snow-tasks-ready',recover);
  window.addEventListener('snow-account-restored',recover);
  window.addEventListener('online',recover);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void recover();});
  async function submit(resource,init){
    const id=crypto.randomUUID(),owner=session();
    owner.throwIfAborted();
    let attempt,finished=false;
    const path=new URL(resource,location.href).pathname;
    if(path==='/api/v1/b2/private-chat'||path.startsWith('/api/v1/b2/language/')||
       path==='/api/v1/b2/image/generate'||path.startsWith('/api/v1/b2/voice/')){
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
      if(response.ok&&(path==='/api/v1/b2/account-wake'||path==='/api/v1/b2/sense-contact')){
        const contact=await response.clone().json();
        attempt=contact?.message?.id;
        if(!attempt)finish('ack');
        if(finished)return response;
      }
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

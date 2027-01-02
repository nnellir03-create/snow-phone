import {taskClient} from './task-client.ts';
export const accountPage=`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Snow Phone · 账号</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#161616;background:#fafafa;font:13px system-ui,sans-serif}
main{margin:auto;width:min(84%,355px);padding:12vh 0 40px}small{font:600 12px monospace;letter-spacing:.16em}
header{display:flex;align-items:center;gap:6px;margin:32px 0 20px;min-height:44px}
header button{display:grid;place-items:center;width:44px;height:44px;padding:0;margin-left:-16px;border:0;background:none}
h1{font-size:26px;margin:0}label{display:block;margin-top:16px}
input,button{font:inherit;border:1px solid #ddd;background:white;color:inherit;border-radius:14px;padding:14px}
input{display:block;margin-top:7px;width:100%;font-size:16px}input::placeholder{font-size:12px;color:#757575}button{cursor:pointer}button:disabled{opacity:.55}
section{display:flex;gap:8px;align-items:end}section label{flex:1}
button[type=submit]{width:100%;background:#141414;color:white;margin:24px 0 10px;font-weight:600}
nav{display:flex;justify-content:space-between}nav button{background:none;border:0;padding:10px 0}
section+output{margin-top:7px;font-size:12px;color:#555}
[hidden],output:empty{display:none}output{display:block;margin-top:16px;line-height:1.7}
</style><main><small>SNOW PHONE</small><div id="account-actions" hidden><header>
<button type="button" data-mode="login" aria-label="返回登录" hidden><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 4 6 8l4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button>
<h1>登录</h1></header><form>
<label>用户名<input name="username" autocomplete="username" required minlength="3" maxlength="40"></label>
<label hidden>邮箱<input name="email" type="email" autocomplete="email" disabled required></label>
<section hidden><label>邮箱验证码<input name="code" inputmode="numeric" autocomplete="one-time-code" disabled required maxlength="8"></label>
<button type="button" id="send">获取验证码</button></section>
<label>密码<input name="password" type="password" autocomplete="current-password" required placeholder="请输入密码"></label>
<button type="submit">登录</button></form><nav><button data-mode="register">注册账号</button>
<button data-mode="reset">忘记密码</button></nav>
<output aria-live="polite"></output></div><script src="/account.js"></script></main></html>`;

const reopenFlag='snow.account.reopening';
export const accountScript=`
const form=document.forms[0],out=document.querySelector('output'),fields=form.elements;
let mode='login';
function show(next){
  mode=next;form.reset();out.textContent='';form.after(out);
  for(const name of ['email','username','code']){
    const field=fields.namedItem(name);
    field.disabled=name==='username'?mode==='reset':mode==='login';
    field.closest(name==='code'?'section':'label').hidden=field.disabled;
  }
  fields.password.autocomplete=mode==='login'?'current-password':'new-password';
  form.querySelector('[type=submit]').textContent=document.querySelector('h1').textContent=
    {login:'登录',register:'注册账号',reset:'重置密码'}[mode];
  document.querySelectorAll('[data-mode]').forEach(b=>b.hidden=b.dataset.mode===mode);
}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>show(b.dataset.mode));
async function post(action,body){
  const response=await fetch('/api/accounts/'+action,{method:'POST',redirect:'error',mode:'same-origin',referrerPolicy:'same-origin',
    signal:action==='state'?globalThis.AbortSignal?.timeout?.(8000):undefined,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error(({401:'用户名或密码不正确',409:'用户名或邮箱已使用',429:'操作频繁，请稍后重试',503:'邮件服务暂不可用'})[response.status]||'请检查填写的信息和验证码');
}
// A standalone launch can reach this page before the Strict cookie is sent.
// Check once from this origin. A second login page must never redirect again.
async function reopen(){
  const flag='${reopenFlag}';
  if(sessionStorage.getItem(flag)){
    sessionStorage.removeItem(flag);
    return;
  }
  let touched=false;
  const stop=()=>{touched=true};
  const events=['input','click','submit'];
  for(const name of events)document.addEventListener(name,stop,true);
  try{
    await post('state',{});
    if(touched)return;
    sessionStorage.setItem(flag,'1');
    location.replace('/');
    return true;
  }finally{
    for(const name of events)document.removeEventListener(name,stop,true);
  }
}
const revealLogin=()=>{document.querySelector('#account-actions').hidden=false;};
reopen().then(opening=>{if(!opening)revealLogin();},revealLogin);
async function busy(task){
  out.textContent='请稍候…';
  const buttons=document.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);
  try{await task()}catch(e){out.textContent=e.message}finally{buttons.forEach(b=>b.disabled=false)}
}
document.querySelector('#send').onclick=()=>{
  if(!fields.email.reportValidity())return;
  fields.code.closest('section').after(out);
  busy(async()=>{
    await post('code',{email:fields.email.value,purpose:mode});
    out.textContent='如果邮箱符合条件，你会收到一封邮件。验证码 10 分钟内有效。';
  });
};
form.onsubmit=e=>{
  e.preventDefault();form.after(out);
  busy(async()=>{
    await post(mode,Object.fromEntries(new FormData(form)));
    if(mode==='login')location.replace('/');
    else{show('login');out.textContent='操作成功，请登录。'}
  });
};
`;

// The authenticated gateway can finish these requests after the document detaches.
export const modelPath=/^\/api\/v1\/(?:b2\/(?:account-wake|note-evaluate|garden-visit|sense-contact|account-organize|private-chat|language\/[\w-]+|voice\/(?:tts|stt)|image\/generate)|business\/memory\/action)$/;
export const diagnosticPath=/^\/api\/v1\/b2\/(?:probe|draft-models|voice\/stt\/test|(?:voice|image)\/catalog)$/;
export const accountClient=`(()=>{
  const modelPath=${modelPath};
  const diagnostics=${diagnosticPath};
  const timedWork='/api/v1/b2/timed-work';
  const withoutDevice=new Set([timedWork,'/api/v1/b2/settings-session','/api/v1/b2/sense']);
  // Obsolete key submissions must never receive a device credential.
  // Reads, permission changes, cancellations and key removal never need the device vault.
  function needsDevice(path,init){
    if(path!=='/api/v1/b2/wake-v2')return !withoutDevice.has(path);
    if(init.method!=='POST'||typeof init.body!=='string')return false;
    try{
      const {key,authorizeKey}=JSON.parse(init.body);
      return authorizeKey==='shared'&&key===undefined;
    }catch{return false;}
  }
  let sessionWork=new AbortController();
  function modelSignal(path,signal){
    if(path!==timedWork&&!modelPath.test(path)&&!diagnostics.test(path))return;
    const current=sessionWork.signal;
    current.throwIfAborted();
    if(!signal||signal===current)return current;
    signal.throwIfAborted();
    return AbortSignal.any([current,signal]);
  }
  const account=document.querySelector('meta[name="snow-account"]');
  const user=account.content;
  window.addEventListener('snow-account-closed',()=>{
    for(const kind of ['image','audio']){
      try{window.caches?.delete('snow.cache.v1.'+user+'.'+kind).catch(()=>{});}catch{/* Storage disabled. */}
    }
  },{once:true});
  const prefix='snow.device.v1.'+user+'.';
  // Apply the latest server choices in this tab. A settings read never edits device keys.
  const matches=(item,row)=>!!item&&!!row&&item.id===row.id&&item.base===row.base&&item.protocol===row.protocol;
  const routes=new Map();
  window.addEventListener('storage',event=>{
    if(!event.key)routes.clear();
    else if(event.key.startsWith(prefix))routes.delete(event.key.slice(prefix.length));
  });
  function load(kind){
    const vault=JSON.parse(localStorage.getItem(prefix+kind)||'{}');
    const data=routes.get(kind);
    if(!data)return vault;
    for(const id of Object.keys(vault)){
      if(id!=='active'&&id!=='memoryModels'&&!matches(vault[id],data.profiles.get(id)))delete vault[id];
    }
    vault.active=data.active;
    if(kind==='text'){
      if(data.memoryModels)vault.memoryModels=data.memoryModels;
      else delete vault.memoryModels;
    }
    return vault;
  }
  function save(kind,vault){
    localStorage.setItem(prefix+kind,JSON.stringify(vault));
    routes.delete(kind);
  }
  const send=window.fetch.bind(window);
  function postAccount(action,body={},options={}){
    return send('/api/accounts/'+action,{method:'POST',mode:'same-origin',referrerPolicy:'same-origin',...options,
      headers:{'Content-Type':'application/json','X-SP-Account':user},body:JSON.stringify(body)});
  }
  const accountState=()=>postAccount('state',{},{redirect:'error',signal:AbortSignal.timeout(8000)});
  const continueTask=window.snowTaskSupport&&(${taskClient})(send,user,()=>sessionWork.signal);
  let watchingSense;
  async function watchSense(){
    const {signal}=sessionWork;
    if(signal.aborted||watchingSense===signal)return;
    watchingSense=signal;
    try{
      while(!signal.aborted){
        const start=performance.now();
        const response=await postAccount('sense-page',{},{
          redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(35000)])
        });
        if(!response.ok||!(await response.json()).paired||performance.now()-start<1000)return;
      }
    }catch{/* A later authenticated summary can reconnect. */}
    finally{if(watchingSense===signal)watchingSense=undefined;}
  }
  const validKey=value=>typeof value==='string'&&/^[\\x21-\\x7e]{1,4096}$/.test(value);
  // Settings may inspect availability, never read a stored key into a form.
  let gardenPage=account.dataset?.gardenPage;
  window.snowAccount=Object.freeze({
    openedAt:Number(account.dataset?.openedAt)||undefined,
    takeGardenPage(){const page=gardenPage;gardenPage=undefined;return page;},
    get signal(){return sessionWork.signal;},
    confirmTurn:continueTask?.confirmTurn,
    watchSense,
    modelSignal,
    async transfer(action,role,file){
      const {token}=await window.SnowPhoneModelClient.dataTicket(role?{action,role}:{action});
      const result=await send('/api/accounts/data/transfer',{method:'POST',mode:'same-origin',redirect:'error',
        referrerPolicy:'same-origin',headers:{'Content-Type':'application/octet-stream','X-SP-Account':user,'X-SP-Transfer':token},
        body:file||new Blob([])});
      if(!result.ok||action==='export')await window.SnowPhoneModelClient.resumeBusinessSession();
      if(!result.ok)throw Error(result.status===409?'busy':'archive_failed');
      if(action==='export')return result.blob();
      if(!(await result.json()).ok)throw Error('archive_failed');
      if(action!=='clear')for(const kind of ['text','voice','image','embedding']){
        try{localStorage.removeItem(prefix+kind);}catch{/* A disabled storage area cannot supply device keys. */}
      }
      if(action==='clear')await window.SnowPhoneModelClient.releaseRoleMedia?.(role);
      else window.dispatchEvent(new Event('snow-account-closed'));
      location.reload();
    },
    async name(){
      const response=await accountState();
      if(response.ok){
        const data=await response.json();
        if(data.id===user)return data.username;
      }
      return '';
    },
    has(kind,row){
      try{
        const item=row?.id&&load(kind)[row.id];
        return matches(item,row)&&validKey(item.key);
      }catch{return false;}
    },
    async update(kind,row,key){
      if(!['text','voice','image'].includes(kind)||!row?.id||key!==null&&!validKey(key))throw Error('bad_input');
      const path=(kind==='text'?'':'/'+kind)+'/settings';
      const data=await window.SnowPhoneModelClient.modelSettings(path,{signal:AbortSignal.timeout(10000)});
      const current=data.configs.find(r=>matches(r,row));
      const valid=current&&current.model===row.model&&current.label===row.label;
      const vault=load(kind);
      if(valid){
        const {id,base,protocol}=current;
        if(key===null)delete vault[id];
        else vault[id]={id,key,base,protocol};
      }
      // An explicit key edit syncs the routes even when its draft is stale.
      save(kind,vault);
      if(!valid)throw Error('stale_config');
      if((load(kind)[current.id]?.key??null)!==key)throw Error('key_not_saved');
    }
  });
  const memoryIds=(vault,tasks)=>[...new Set(tasks.flatMap(task=>
    Object.hasOwn(vault.memoryModels||{},task)?[vault.memoryModels[task]]:vault.active||[]).filter(Boolean))];
  let organizing=false;
  const after=Number(account.dataset?.memoryAfter);
  const organize=async()=>{
    const {openedAt}=window.snowAccount;
    if(!openedAt||!Number.isSafeInteger(after)||after<0)return;
    if(sessionWork.signal.aborted||organizing||!navigator.onLine||!window.SnowPhoneModelClient?.memoryEnabled)return;
    organizing=true;
    try{
      const vault=load('text');
      if(memoryIds(vault,['organize','summary']).some(id=>vault[id]))await window.SnowPhoneModelClient.modelSettings('/account-organize',
        {method:'POST',body:{openedAt,after},signal:AbortSignal.timeout(60000)});
    }catch{/* An offline device can retry while the page is open. */}
    finally{organizing=false;}
  };
  setTimeout(organize,8000);
  setInterval(organize,60000);
  // Only the server minute scan can issue a dispatch. Reconnect the keyless
  // notification channel independently of the page's summary checks.
  async function watchMemory(){
    const {signal}=sessionWork;
    const client=window.SnowPhoneModelClient;
    let delay=5000;
    try{
      if(signal.aborted||!navigator.onLine||!client?.memoryEnabled||!window.snowAccount.openedAt||
          !Number.isSafeInteger(after)||after<0)return;
      const vault=load('text');
      if(!memoryIds(vault,['organize']).some(id=>vault[id]))return;
      const response=await postAccount('memory-due',{},{
        redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(35000)])});
      if(!response.ok)return;
      const {dispatch}=await response.json();
      if(dispatch&&!signal.aborted)await client.modelSettings('/account-organize',{method:'POST',body:{dispatch},
        signal:AbortSignal.any([signal,AbortSignal.timeout(180000)])});
      delay=dispatch?5000:1000;
    }catch{/* No response grants permission to dispatch. */}
    finally{setTimeout(watchMemory,delay);}
  }
  setTimeout(watchMemory,9000);
  window.snowClaimDaily=async(role,kind,time,options={})=>{
    const vault=load('text');
    if(!options.result&&!vault.active?.some(id=>vault[id]))return options.day?{claimed:false,status:'missing_key'}:false;
    const response=await postAccount('claim',{role,kind,time,...options},{signal:AbortSignal.timeout(10000)});
    const result=response.ok?await response.json():{claimed:false};
    return options.day?result:result.claimed;
  };
  window.snowDailyRetries=async openedAt=>{
    const vault=load('text');
    if(!vault.active?.some(id=>vault[id]))return [];
    const result=await postAccount('daily-retries',{openedAt},{signal:AbortSignal.timeout(10000)});
    if(!result.ok)return [];
    const data=await result.json();
    return openedAt===undefined||data.openedAt===openedAt?data.tasks:[];
  };
  const embeddingSlots=new Map();
  window.fetch=async(resource,init={})=>{
    if(typeof resource!=='string')return send(resource,init);
    const url=new URL(resource,location.href);
    if(url.origin!==location.origin||!url.pathname.startsWith('/api/v1/'))return send(resource,init);
    const headers=new Headers(init.headers);
    headers.set('X-SP-Account',user);
    const path=url.pathname;
    if(path==='/api/v1/business/page'){
      const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
      if(zone)headers.set('X-SP-Time-Zone',zone);
    }
    const signal=init.method==='POST'&&modelSignal(path,init.signal);
    if(signal)init={...init,signal};
    const listing=path==='/api/v1/b2/draft-models'&&typeof init.body==='string'?JSON.parse(init.body):null;
    const kind=path==='/api/v1/b2/embedding/settings'||listing?.embedding?'embedding':path.includes('/b2/voice/')?'voice':path.includes('/b2/image/')?'image':'text';
    const settings=path.match(/^\\/api\\/v1\\/b2\\/(?:voice\\/|image\\/)?settings(?:\\/([a-f0-9-]+))?$/);
    let draft;
    if((settings||path==='/api/v1/b2/embedding/settings')&&['POST','PATCH'].includes(init.method)&&typeof init.body==='string'){
      draft=JSON.parse(init.body);
    }
    if(init.method&&init.method!=='GET'&&needsDevice(path,init)&&
       !path.startsWith('/api/v1/b2/token-bill')&&!path.startsWith('/api/v1/b2/music/')&&
       (path.startsWith('/api/v1/b2/')||path.startsWith('/api/v1/business/memory/'))){
      const vault=load(kind);
      const id=settings?.[1]||draft?.id||listing?.id;
      let vectorRequest=false;
      let ids=id?[id]:vault.active||[];
      if(path==='/api/v1/b2/account-organize')ids=memoryIds(vault,
        typeof init.body==='string'&&JSON.parse(init.body)?.dispatch?['organize']:['organize','summary']);
      else if(path==='/api/v1/business/memory/action'){
        const action=typeof init.body==='string'?JSON.parse(init.body)?.operation?.action:'';
        vectorRequest=['spaceCheck','spaceClassify','startHistory','continueHistory','resumeHistory','retry','indexBatch','rankPreview','search'].includes(action);
        ids=action==='summarize'?memoryIds(vault,['summary']):
          vectorRequest?memoryIds(vault,['organize']):[];
      }else if(path.startsWith('/api/v1/business/memory/')||path==='/api/v1/b2/settings-memory')ids=[];
      const keys=kind==='embedding'?[]:ids.map(i=>vault[i]).filter(Boolean);
      if(kind==='embedding'||vectorRequest||['/api/v1/b2/private-chat','/api/v1/b2/account-wake','/api/v1/b2/sense-contact'].includes(path)){
        const body=typeof init.body==='string'?JSON.parse(init.body):{};
        const binding=body.ref?.binding||body.memory?.binding;
        const slot=kind==='embedding'?(draft?.scope||listing?.embedding)?.slot:embeddingSlots.get(binding);
        if(slot==='reuse'&&kind==='text'){
          for(const i of memoryIds(vault,['organize']))if(vault[i]&&!ids.includes(i))keys.push(vault[i]);
        }else if(slot&&/^[a-f0-9]{64}$/.test(slot)&&!draft?.key&&!listing?.key){
          const credential=load('embedding')[slot];
          if(credential)keys.push(credential);
        }
      }
      if(keys.length)headers.set('X-SP-Device',btoa(JSON.stringify(keys)));
    }
    const managed=modelPath.test(path)||diagnostics.test(path)||path==='/api/v1/business/memory/transfer';
    // A visit belongs to the document that opened it. Never resume it in a later one.
    const dispatch=continueTask&&init.method==='POST'&&managed&&path!=='/api/v1/b2/garden-visit'&&path!=='/api/v1/b2/note-evaluate'?continueTask:send;
    const result=await dispatch(resource,{...init,headers,redirect:'error'});
    if(result.ok&&path.startsWith('/api/v1/business/memory/')){
      const slot=result.headers?.get('X-SP-Embedding-Slot');
      if(slot){
        const binding=path.endsWith('/bind')?(await result.clone().json()).binding:JSON.parse(init.body).ref.binding;
        if(embeddingSlots.size>=2048)embeddingSlots.delete(embeddingSlots.keys().next().value);
        embeddingSlots.set(binding,slot);
      }
    }
    if(result.ok&&kind==='embedding'&&draft){
      const {configs:[row]}=await result.clone().json();
      if(draft.key&&new URL(row.base).origin===new URL(draft.base).origin){
        const vault=load(kind);
        vault[draft.scope.slot]={...row,key:draft.key};
        save(kind,vault);
      }
      return result;
    }
    if(result.ok&&path.includes('/settings')&&!path.includes('settings-session')&&path.startsWith('/api/v1/b2/')){
      const data=await result.clone().json();
      if(Array.isArray(data.configs)){
        const profiles=new Map(data.configs.map(({id,base,protocol})=>[id,{id,base,protocol}]));
        const active=data.active?Object.values(data.active).filter(Boolean):[data.activeId].filter(Boolean);
        routes.set(kind,{profiles,active,memoryModels:data.memoryModels});
        if(!['POST','PATCH','DELETE'].includes(init.method))return result;
        const vault=load(kind);
        const id=settings?.[1]||data.id;
        if(draft?.key&&id){
          const row=data.configs.find(r=>r.id===id);
          if(row&&new URL(row.base).origin===new URL(draft.base).origin){
            vault[id]={id,key:draft.key,base:row.base,protocol:row.protocol};
          }
        }
        save(kind,vault);
      }
    }
    return result;
  };
  window.snowDismissNotifications=async()=>{
    try{
      const reg=await navigator.serviceWorker?.getRegistration('/');
      for(const entry of await reg?.getNotifications?.()??[]){
        if(entry.data?.account===user||entry.tag==='snow-offline')entry.close();
      }
    }catch{/* Device settings may already have revoked access to displayed notifications. */}
  };
  document.addEventListener('click',async e=>{
    if(!e.target.closest('[data-account-exit]'))return;
    const r=await postAccount('logout');
    if(r.ok||r.status===401){
      document.documentElement.hidden=true;
      window.dispatchEvent(new Event('snow-account-closed'));
      await Promise.race([window.snowDismissNotifications(),new Promise(resolve=>setTimeout(resolve,1000))]);
      location.replace('/');
    }
    else globalThis.SnowPhoneDialogs.alert('退出失败，请刷新后重试');
  });
  // Keep a cached account private until the session and the saved page still match.
  let restoreId=0,retry,away=false,restoring;
  function stopWork(){
    away=true;
    restoreId++;
    restoring?.abort();
    sessionWork.abort();
  }
  window.addEventListener('snow-account-closed',stopWork);
  window.addEventListener('pagehide',event=>{
    stopWork();
    if(event.persisted)document.documentElement.hidden=true;
  });
  window.addEventListener('pageshow',event=>{
    if(!event.persisted)return;
    away=false;
    void restore();
  });
  window.addEventListener('online',()=>{if(retry&&!retry.disabled)void restore();});
  async function restore(){
    if(away)return;
    restoring?.abort();
    restoring=new AbortController();
    const signal=AbortSignal.any([restoring.signal,AbortSignal.timeout(25000)]);
    const attempt=++restoreId;
    document.body.style.setProperty('display','none','important');
    if(!retry){
      retry=document.createElement('button');
      document.documentElement.append(retry);
    }
    retry.disabled=true;
    retry.textContent='正在恢复…';
    document.documentElement.hidden=false;
    try{
      const response=await postAccount('state',{},{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(8000)])});
      if(attempt!==restoreId)return;
      if(response.status===401||response.status===409)return location.replace('/');
      if(!response.ok||(await response.json()).id!==user)throw Error('account_unavailable');
      const current=await window.SnowPhoneModelClient?.confirmRestoredPage?.(signal);
      if(attempt!==restoreId)return;
      if(current===false)return location.replace('/');
      sessionWork=new AbortController();
      if(retry){
        retry.remove();retry=undefined;
        document.body.style.removeProperty('display');
      }
      document.documentElement.hidden=false;
      window.dispatchEvent(new Event('snow-account-restored'));
    }catch{
      if(attempt!==restoreId)return;
      // Do not reveal an unverified account or navigate repeatedly while offline.
      if(retry){
        retry.disabled=false;
        retry.textContent='暂时无法恢复，请点此重试';
        retry.onclick=()=>void restore();
        document.documentElement.append(retry);
      }
      document.documentElement.hidden=false;
    }
  }
  if(window.snowStartup)window.snowStartup.verified=true;
})();`;

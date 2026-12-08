(() => {
  const sessions = new Map();
  const prefix = '/api/v1/ai';
  const corePrefix = '/api/v1/b2';
  const localPage = () => location.protocol === 'http:' && location.hostname === '127.0.0.1';
  function requestError(detail, fallback, requestId) {
    const error = new Error(detail?.code || fallback);
    error.requestId = detail?.requestId || requestId;
    error.upstream = detail?.upstream;
    if(detail?.revision!==undefined)error.detail=detail;
    return error;
  }
  async function request(path, {method='GET', body, signal, token, namespace=prefix}={}) {
    if (!localPage()&&!(namespace===corePrefix&&globalThis.NellieCoreLanguage&&location.protocol==='https:'&&location.hostname.endsWith('.ts.net'))) {
      throw new Error('gateway_local_page_required');
    }
    let csrf=sessions.get(namespace);
    if (method !== 'GET' && !token && !csrf) {
      csrf = (await (await request('/session',{signal,namespace})).json()).csrf;
      sessions.set(namespace,csrf);
    }
    const headers = {};
    if (csrf) headers['X-Snow-CSRF'] = csrf;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(namespace + path,{method,headers,signal,redirect:'error',
        body:body === undefined ? undefined : JSON.stringify(body)});
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('gateway_connection_failed');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || data.error?.code === 'csrf_invalid' || data.error==='csrf_invalid') sessions.delete(namespace);
      throw requestError(data.error, typeof data.error==='string'?data.error:'HTTP '+response.status, response.headers.get('X-Request-ID'));
    }
    return response;
  }
  async function stream(path, body, signal, onEvent, namespace) {
    const response = await request(path,{method:'POST',body,signal,namespace});
    const reader = response.body.pipeThrough(new TextDecoderStream('utf-8',{fatal:true})).getReader();
    let buffer = '';
    try {
      while (true) {
        const {done,value} = await reader.read();
        if (done) throw new Error('provider_stream_incomplete');
        buffer += value;
        if (buffer.length > 1024*1024) throw new Error('provider_output_too_large');
        let end;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const lines = buffer.slice(0,end).split('\n');
          buffer = buffer.slice(end+2);
          const event = lines.find(line=>line.startsWith('event: '))?.slice(7);
          const value = JSON.parse(lines.find(line=>line.startsWith('data: ')).slice(6));
          if (event === 'error') throw requestError(value, 'provider_failed');
          if (event === 'done') return value;
          onEvent?.(event,value);
        }
      }
    } finally {
      await reader.cancel().catch(()=>{});
    }
  }

  // The credential database is separate from application state and backups.
  async function credentialStore(mode, operation) {
    if (!globalThis.indexedDB || !globalThis.crypto?.subtle) throw new Error('text_key_storage_unavailable');
    const db = await new Promise((resolve,reject)=>{
      const open=indexedDB.open('snow-phone-text-credentials',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('credentials');
      open.onsuccess=()=>resolve(open.result);
      open.onerror=()=>reject(open.error);
    });
    try {
      return await new Promise((resolve,reject)=>{
        const transaction=db.transaction('credentials',mode);
        const action=operation(transaction.objectStore('credentials'));
        transaction.oncomplete=()=>resolve(action.result);
        transaction.onabort=()=>reject(action.error ?? transaction.error);
      });
    } finally { db.close(); }
  }
  const credentialId = id => 'profile:'+id;
  const keyId = 'encryption-key';
  const binding = (id,api) => new TextEncoder().encode(JSON.stringify([id,api]));
  async function encryptionKey(create) {
    const existing=await credentialStore('readonly',store=>store.get(keyId));
    if(existing||!create)return existing;
    const newKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    try { await credentialStore('readwrite',store=>store.add(newKey,keyId)); }
    catch(error) {
      if(error?.name!=='ConstraintError')throw error;
      return credentialStore('readonly',store=>store.get(keyId));
    }
    return newKey;
  }
  const textKeys = {
    async get(id,api) {
      try {
        const entry=await credentialStore('readonly',store=>store.get(credentialId(id)));
        if(!entry||entry.api!==api)return undefined;
        const key=await encryptionKey(false);
        const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:entry.iv,additionalData:binding(id,api)},key,entry.encrypted);
        return new TextDecoder().decode(plain);
      } catch { throw new Error('text_key_read_failed'); }
    },
    async set(id,api,secret) {
      try {
        const key=await encryptionKey(true);
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:binding(id,api)},key,new TextEncoder().encode(secret));
        await credentialStore('readwrite',store=>store.put({api,iv,encrypted},credentialId(id)));
      } catch { throw new Error('text_key_save_failed'); }
    },
    async remove(id) {
      try { await credentialStore('readwrite',store=>store.delete(credentialId(id))); }
      catch { throw new Error('text_key_remove_failed'); }
    }
  };
  globalThis.SnowPhoneGateway = {
    request, stream, textKeys,
    async modelSettings(path,options){
      return (await request(path,{...options,namespace:corePrefix})).json();
    },
    async connectCore(token){
      const session=await (await request('/session',{namespace:corePrefix,method:'POST',token})).json();
      sessions.set(corePrefix,session.csrf);
    },
    async language(path,body,signal,onEvent){
      const namespace=corePrefix;
      try{
        if(body.stream)return await stream(path,body,signal,onEvent,namespace);
        return await (await request(path,{namespace,signal,method:'POST',body})).json();
      }catch(error){
        if(error.message==='session_required')throw new Error('请先用启动终端输出的完整链接打开本机模型设置。');
        throw error;
      }
    },
    async privateChat(body,signal,onEvent){
      if(!globalThis.NellieCoreLanguage){
        const namespace=corePrefix;
        try{
          const {activeId,revision}=await (await request('/settings',{namespace,signal})).json();
          if(!activeId)throw new Error('llm_not_configured');
          await request('/private-chat/authorize',{namespace,signal,method:'POST',body:{turnId:body.turnId,attemptId:body.attemptId,revision,confirmed:true}});
        }catch(error){
          if(error.message==='session_required')throw new Error('请先用启动终端输出的完整链接打开本机模型设置。');
          throw error;
        }
      }
      return this.language('/private-chat',{...body,stream:true},signal,onEvent);
    },
    async connect(token) {
      sessions.set(prefix,(await (await request('/session',{method:'POST',token})).json()).csrf);
    }
  };
})();

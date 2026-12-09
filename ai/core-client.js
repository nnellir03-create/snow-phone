(() => {
  let csrf;
  let openingSettings;
  const prefix = '/api/v1/b2';
  const localPage = () => location.protocol === 'http:' && location.hostname === '127.0.0.1';
  function requestError(detail, fallback, requestId) {
    const error = new Error(detail?.code || fallback);
    error.requestId = detail?.requestId || requestId;
    error.upstream = detail?.upstream;
    if(detail?.revision!==undefined)error.detail=detail;
    return error;
  }
  async function request(path, {method='GET', body, signal, token}={}) {
    if (!localPage()&&!(location.protocol==='https:'&&location.hostname.endsWith('.ts.net'))) {
      throw new Error('model_local_page_required');
    }
    if (method !== 'GET' && !token && !csrf) {
      csrf = (await (await request('/session',{signal})).json()).csrf;
    }
    const headers = {};
    if (csrf) headers['X-Snow-CSRF'] = csrf;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(prefix + path,{method,headers,signal,redirect:'error',
        body:body === undefined ? undefined : JSON.stringify(body)});
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('model_connection_failed');
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || data.error?.code === 'csrf_invalid' || data.error==='csrf_invalid') csrf=undefined;
      const error=requestError(data.error, typeof data.error==='string'?data.error:'HTTP '+response.status, response.headers.get('X-Request-ID'));
      if(data.detail)error.detail=data.detail;
      throw error;
    }
    return response;
  }
  async function stream(path, body, signal, onEvent) {
    const response = await request(path,{method:'POST',body,signal});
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

  globalThis.NellieModelClient = {
    async modelSettings(path,options){
      try{return await (await request(path,options)).json();}
      catch(error){
        if(error.message!=='session_required'||(options?.method??'GET')!=='GET')throw error;
        openingSettings??=fetch(prefix+'/settings-session',{
          method:'POST',mode:'same-origin',redirect:'error',headers:{'X-Nellie-Settings':'1'}
        }).then(async response=>{
          if(!response.ok)throw error;
          csrf=(await response.json()).csrf;
        }).finally(()=>{openingSettings=undefined;});
        await openingSettings;
        return (await request(path,options)).json();
      }
    },
    async connectCore(token){
      const session=await (await request('/session',{method:'POST',token})).json();
      csrf=session.csrf;
    },
    async language(path,body,signal,onEvent){
      try{
        if(body.stream)return await stream(path,body,signal,onEvent);
        return await (await request(path,{signal,method:'POST',body})).json();
      }catch(error){
        if(error.message==='session_required')throw new Error('请先用配置目录 session-links.txt 的完整链接打开本机模型设置。');
        throw error;
      }
    },
    async privateChat(body,signal,onEvent){
      return this.language('/private-chat',{...body,stream:true},signal,onEvent);
    }
  };
})();

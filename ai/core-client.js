(() => {
  let csrf,businessGeneration;
  let openingSettings,sessionLease;
  const prefix = '/api/v1/b2';
  const localPage = () => location.protocol === 'http:' && location.hostname === '127.0.0.1';
  function requestError(detail, fallback, requestId) {
    const error = new Error(detail?.code || fallback);
    error.requestId = detail?.requestId || requestId;
    error.upstream = detail?.upstream;
    if(detail?.agentState)error.agentState=detail.agentState;
    // The gateway may wrap a provider timeout in a local 502.
    if(detail?.billing==='unknown'||[408,504,524].includes(detail?.upstreamStatus))error.billing='unknown';
    if(detail?.revision!==undefined)error.detail=detail;
    return error;
  }
  function saveFailureReason(error){
    // Only these labels may cross the account boundary. Never pass error text or a stack.
    if(typeof error==='string')return ['conflict','permission','timeout','invalid_data','storage','cancelled','unconfirmed'].includes(error)?error:'unknown';
    const code=error?.message,status=error?.status;
    if(error?.unconfirmed||code==='business_commit_unconfirmed')return 'unconfirmed';
    if(error?.name==='TimeoutError'||status===408||code==='garden_visit_expired')return 'timeout';
    if(status===401||status===403||['garden_permission_changed','tool_permission_denied','app_tool_permission_denied',
      'session_required','csrf_invalid'].includes(code))return 'permission';
    if(['QuotaExceededError','SecurityError'].includes(error?.name)||code==='SQLITE_FULL')return 'storage';
    if(error?.name==='AbortError'||code==='request_cancelled'||code==='business_page_cancelled')return 'cancelled';
    if(status===400||status===413||code==='HTTP 413'||code==='business_social_record_invalid'||code==='tool_result_invalid')return 'invalid_data';
    if(error?.cause==='conflict'||code==='garden_target_changed'||typeof code==='string'&&code.endsWith('_conflict')||status===409)return 'conflict';
    return 'unknown';
  }
  async function send(path, {method='GET', body, signal, token, keepalive, binary, range, base=prefix, bill,onDispatch}={}) {
    if (!(/*private-origin*/false)&&!localPage()&&!(location.protocol==='https:'&&location.hostname.endsWith('.ts.net'))) {
      throw new Error('model_local_page_required');
    }
    const headers = {};
    if(bill&&globalThis.SnowPhoneModelClient?.accountTools&&base===prefix){
      if(typeof bill.purpose==='string'&&/^[a-z-]{1,40}$/.test(bill.purpose))headers['X-SP-Bill-Purpose']=bill.purpose;
      if(typeof bill.role==='string'&&bill.role.length<=128)headers['X-SP-Bill-Role']=encodeURIComponent(bill.role);
      if(['manual','mcp','automatic','test','chat'].includes(bill.source))headers['X-SP-Bill-Source']=bill.source;
    }
    if(businessGeneration&&base==='/api/v1/business')headers['X-Snow-Phone-Generation']=businessGeneration;
    if (csrf) headers['X-Snow-CSRF'] = csrf;
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = binary?'application/octet-stream':'application/json';
    if(range)headers.Range=range;
    let response;
    try {
      onDispatch?.();
      response = await fetch(base + path,{method,headers,signal,keepalive,redirect:'error',
        body:body === undefined || binary ? body : JSON.stringify(body)});
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new Error('model_connection_failed');
    }
    if (!response.ok) {
      if(base==='/api/v1/business'&&path==='/page'&&response.status===413)throw new Error('HTTP 413');
      const data = await response.json().catch(() => ({}));
      if (response.status === 401 || data.error?.code === 'csrf_invalid' || data.error==='csrf_invalid') csrf=undefined;
      const error=requestError(data.error, typeof data.error==='string'?data.error:'HTTP '+response.status, response.headers.get('X-Request-ID'));
      error.status=response.status;
      if(data.detail)error.detail=data.detail;
      if(data.agentState)error.agentState=data.agentState;
      throw error;
    }
    return response;
  }
  async function openSession(original,signal){
    if(openingSettings){
      if(!signal)return openingSettings;
      signal.throwIfAborted();
      const pending=openingSettings;
      return new Promise((resolve,reject)=>{
        const cancel=()=>reject(signal.reason);
        signal.addEventListener('abort',cancel,{once:true});
        pending.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
      });
    }
    const negotiate=async()=>{
      const started=Date.now();
      const response=await fetch(prefix+'/settings-session',{
        // WebKit otherwise sends an opaque Origin under the page's no-referrer policy.
        // Keep the same-origin checks and omit the current page path and query.
        method:'POST',mode:'same-origin',redirect:'error',referrer:'/',referrerPolicy:'same-origin',
        signal,headers:{'X-Snow-Phone-Settings':'1'}
      });
      if(!response.ok)throw original;
      const session=await response.json();
      csrf=session.csrf;
      sessionLease=Number.isFinite(session.expiresIn)?{started,until:started+session.expiresIn*1000}:undefined;
    };
    // Two new account tabs share one cookie. Let the second resume the first
    // session instead of issuing a competing cookie with a different CSRF token.
    const pending=businessGeneration&&globalThis.navigator?.locks?
      navigator.locks.request('snow-phone-settings-'+businessGeneration,{signal},negotiate):negotiate();
    openingSettings=pending.finally(()=>{openingSettings=undefined;});
    return openingSettings;
  }
  async function request(path,options={}){
    // Capture the originating page before session negotiation or a CSRF retry.
    const page=options.method==='POST'&&globalThis.snowAccount?.modelSignal?.((options.base??prefix)+path,options.signal);
    if(page)options={...options,signal:page};
    const {method='GET',signal,token,autoConnect=!(businessGeneration&&options.base==='/api/v1/business')}=options;
    if(path==='/session'||token)return send(path,options);
    // A suspended page can miss the end of its session. Check only when a poll is due.
    if(businessGeneration&&path==='/timed-work'&&method==='POST'&&autoConnect&&sessionLease){
      const now=Date.now();
      if(now>=sessionLease.until||now<sessionLease.started){
        signal?.throwIfAborted();
        await openSession(Error('session_required'));
      }
    }
    if(method!=='GET'&&!csrf){
      try{csrf=(await (await send('/session',{signal})).json()).csrf;}
      catch(error){
        if(!autoConnect||error.message!=='session_required')throw error;
        await openSession(error);
      }
    }
    signal?.throwIfAborted();
    try{return await send(path,options);}
    catch(error){
      // Both codes are issued by the local access guard before any provider call.
      if(!autoConnect||!['session_required','csrf_invalid'].includes(error.message))throw error;
      await openSession(error);
      signal?.throwIfAborted();
      return send(path,options);
    }
  }
  function decodeEvent(frame){
    const lines=frame.split('\n');
    const event=lines.find(line=>line.startsWith('event: '))?.slice(7);
    const value=JSON.parse(lines.find(line=>line.startsWith('data: ')).slice(6));
    if(event==='error')throw requestError(value,'provider_failed');
    return {event,value};
  }
  function readTaskResult(body,type){
    if(/^application\/json\b/i.test(type))return JSON.parse(body);
    if(/^text\/event-stream\b/i.test(type)){
      for(const frame of body.split('\n\n').slice(0,-1)){
        if(!frame.trim())continue;
        const {event,value}=decodeEvent(frame);
        if(event==='done')return value;
      }
    }
    throw new Error('provider_stream_incomplete');
  }
  async function stream(path, body, signal, onEvent,autoConnect,bill) {
    const response = await request(path,{method:'POST',body,signal,autoConnect,bill});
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
          const {event,value}=decodeEvent(buffer.slice(0,end));
          buffer = buffer.slice(end+2);
          if (event === 'done') return value;
          onEvent?.(event,value);
        }
      }
    } finally {
      await reader.cancel().catch(()=>{});
    }
  }

  // The five noninteractive reads can finish an authorized foreground turn.
  // Other handlers require a visible page unless explicitly marked by the account tool wrapper.
  const passiveReads=new Set(['get_calendar_events','get_upcoming_events','get_character_schedule',
    'get_garden_status','get_garden_tasks']);
  async function privateChatWithTools(body,reference,signal,handlers,onEvent){
    const controller=new AbortController();
    const account=window.snowAccount?.signal;
    const linked=AbortSignal.any(account?[signal,controller.signal,account]:[signal,controller.signal]);
    const stop=()=>controller.abort(new Error('tool_cancelled'));
    // Only the interactive handler owns foreground permissions. Waiting for
    // the provider or posting a completed receipt must not cancel the stream.
    let executing=0,frozen=false,suspensions=0;
    const hidden=()=>frozen||document.visibilityState==='hidden'||document.hidden;
    const waiting=new Set();
    const visibility=()=>{
      if(hidden()){
        suspensions++;
        if(executing)stop();
      }
      for(const wake of waiting)wake();
    };
    const freeze=()=>{frozen=true;visibility();};
    const resume=()=>{frozen=false;visibility();};
    const waitUntilReady=(signal,blocked)=>new Promise((resolve,reject)=>{
      const wake=()=>{
        if(!signal.aborted&&blocked())return;
        waiting.delete(wake);
        signal.removeEventListener('abort',wake);
        if(signal.aborted)reject(signal.reason);
        else resolve();
      };
      waiting.add(wake);
      signal.addEventListener('abort',wake,{once:true});
      wake();
    });
    const bridgePost=(path,body,signal)=>request('/app-tools/bridge'+path,{method:'POST',body,signal,autoConnect:false});
    const operations=new Set(), calls=new Set();
    let connection;
    let failure,completed=false;
    const receive=async(event)=>{
      linked.throwIfAborted();
      if(event.connectionId!==connection.connectionId||event.turnId!==body.turnId||event.attemptId!==body.attemptId||
         event.permissionRevision!==reference.revision||!Number.isFinite(event.deadline)||
         operations.has(event.operationId)||calls.has(event.toolCallId))throw new Error('tool_request_invalid');
      const remainingMs=event.remainingMs===undefined?event.deadline-Date.now():event.remainingMs;
      if(!Number.isSafeInteger(remainingMs)||remainingMs>60_000)throw new Error('tool_request_invalid');
      if(remainingMs<=0)throw new Error('tool_timed_out');
      let localDeadline=performance.now()+remainingMs;
      const handler=handlers.get(event.toolName);
      if(!handler)throw new Error('tool_not_registered');
      operations.add(event.operationId);
      calls.add(event.toolCallId);
      const deadline=AbortSignal.timeout(remainingMs);
      let operationSignal=AbortSignal.any([linked,deadline]);
      const {connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision}=event;
      const stamp={connectionId,operationId,turnId,attemptId,toolCallId,permissionRevision};
      const interactive=!passiveReads.has(event.toolName)&&!(globalThis.SnowPhoneModelClient?.accountTools&&handler.backgroundAppTool===true);
      const blocked=()=>frozen||interactive&&hidden();
      if(suspensions||hidden()){
        // A suspended tab can receive a buffered, already expired event.
        // The server clock remains authoritative even if the phone's clock differs.
        let generation;
        do{
          while(blocked())await waitUntilReady(operationSignal,blocked);
          generation=suspensions;
          operationSignal.throwIfAborted();
          const start=performance.now();
          if(start>=localDeadline)throw new Error('tool_timed_out');
          const check=await (await bridgePost('/check',stamp,operationSignal)).json();
          if(!Number.isSafeInteger(check.remainingMs)||check.remainingMs<=0)throw new Error('tool_timed_out');
          localDeadline=Math.min(localDeadline,start+check.remainingMs);
        }while(blocked()||generation!==suspensions);
        const left=Math.floor(localDeadline-performance.now());
        if(left<=0)throw new Error('tool_timed_out');
        operationSignal=AbortSignal.any([operationSignal,AbortSignal.timeout(left)]);
      }
      operationSignal.throwIfAborted();
      let result;
      if(interactive)executing++;
      try{
        try{onEvent?.('tool_progress',{phase:'started'});}catch{/* Display observers cannot change an operation. */}
        result={status:'success',value:await handler(event.arguments,operationSignal,event)};
      }catch(error){
        operationSignal.throwIfAborted();
        const accountTool=globalThis.SnowPhoneModelClient?.accountTools;
        const code=accountTool&&error?.declined===true?'tool_declined':
          accountTool&&error?.targetChanged===true?'tool_state_conflict':'tool_failed';
        result={status:'failure',code};
      }finally{if(interactive)executing--;}
      operationSignal.throwIfAborted();
      if(performance.now()>=localDeadline)throw new Error('tool_timed_out');
      try{
        await bridgePost('/results',{...stamp,result},operationSignal);
      }catch(error){
        // A lost HTTP acknowledgement can race a successful SSE continuation.
        // The server settles missing receipts at the original deadline.
        const uncertain=error.message==='model_connection_failed'||[408,502,503,504,524].includes(error.status)||
          (operationSignal.aborted&&!error.status);
        if(linked.aborted||!uncertain)throw error;
      }
    };
    window.addEventListener('pagehide',stop);
    window.addEventListener('offline',stop);
    document.addEventListener('visibilitychange',visibility);
    document.addEventListener('freeze',freeze);
    document.addEventListener('resume',resume);
    try{
      visibility();
      while(frozen||!account&&hidden())await waitUntilReady(linked,()=>frozen||!account&&hidden());
      connection=await (await bridgePost('/connections',reference,linked)).json();
      const result=await stream('/private-chat',{...body,stream:true,toolConnectionId:connection.connectionId},linked,(event,value)=>{
        if(event==='tool_request')void receive(value).catch(error=>{failure=error;stop();});
        else onEvent?.(event,value);
      },false,{role:reference.roleRef});
      completed=true;
      return result;
    }catch(error){
      throw failure??error;
    }finally{
      // A managed stream can finish before the conversation transaction commits.
      const detached=window.snowTaskSupport&&(account?.aborted||!navigator.onLine||linked.reason?.message==='page_detached');
      if(!completed||!window.snowTaskSupport)stop();
      window.removeEventListener('pagehide',stop);
      window.removeEventListener('offline',stop);
      document.removeEventListener('visibilitychange',visibility);
      document.removeEventListener('freeze',freeze);
      document.removeEventListener('resume',resume);
      if(connection&&!detached)
        void bridgePost('/cancel',{connectionId:connection.connectionId},AbortSignal.timeout(2000)).catch(()=>{});
    }
  }

  function browserStore(name,{source='browser',legacy}){
    if(source==='sqlite')return;
    if(source!=='browser')throw new Error('invalid_'+name+'_source');
    if(!legacy)throw new Error('browser_'+name+'_store_required');
    return legacy;
  }

  const businessRequest=(path,options)=>request(path,{...options,base:'/api/v1/business'});
  const json=async(path,options)=>(await businessRequest(path,options)).json();
  const put=(path,body,signal)=>json(path,{method:'PUT',body,signal});
  const post=(path,body,signal)=>json(path,{method:'POST',body,signal});

  function profileStore(options={}){
    return browserStore('profile',options)??{
      read:signal=>json('/profiles',{signal}),
      importBackup:backup=>post('/import',backup),
      saveRole:(id,body)=>put('/roles',{...body,id})
    };
  }

  function conversationStore(options={}){
    const browser=browserStore('conversation',options);
    if(browser)return browser;
    const query=(path,role,params)=>{
      const values=new URLSearchParams({role});
      for(const [key,value] of Object.entries(params))if(value!==undefined)values.set(key,(key==='after'||key==='through')?JSON.stringify(value):value);
      return path+'?'+values;
    };
    const saveMessages=(body,signal)=>put('/messages',body,signal);
    return {
      bulkMessagePages:true,
      chatSparks:(zone,signal)=>json('/chat-sparks?zone='+encodeURIComponent(zone),{signal}),
      pageUpdates:(since,signal)=>json('/page-updates?since='+since,{signal}),
      desktopRole:(role,signal)=>json(query('/desktop-role',role,{}),{signal}),
      replacedMessages:(role,ids,signal)=>post('/replaced-messages',{role,ids},signal),
      invitationMessages:(role,after,signal)=>json(query('/invitation-messages',role,{after}),{signal}),
      recentMessages:(role,{limit,after,through,signal}={})=>json(query('/conversation-window',role,{limit,after,through}),{signal}),
      importBackup:(backup,signal)=>post('/conversation-import',backup,signal),
      messages:(role,{limit,after,signal}={})=>json(query('/messages',role,{limit,after}),{signal}),
      archivedMessages:(role,{limit,after,signal}={})=>json(query('/archived-messages',role,{limit,after}),{signal}),
      message:(role,id,signal)=>json(query('/message',role,{id}),{signal}),
      calls:(role,{limit,after,signal}={})=>json(query('/calls',role,{limit,after}),{signal}),
      saveMessages,
      savePrivateReply({role,source,operationId,turnId,attemptId,replaces,createdAt},result,signal){
        signal?.throwIfAborted();
        const bubbles=result?.reply?.bubbles;
        if(result?.turnId!==turnId||result?.attemptId!==attemptId||!Array.isArray(bubbles)||!bubbles.length||
            bubbles.some(text=>typeof text!=='string'))throw new Error('invalid_terminal_reply');
        const messages=bubbles.map((text,index)=>({id:replaces?.[index]?.id??operationId+':'+index,
          profile:{author:'char',text,turnId,attemptId,createdAt}}));
        const command=replaces?{action:'regenerate',source,replaces,messages}:{action:'append',source,messages};
        return saveMessages({role,operationId,command},signal);
      }
    };
  }

  function characterLifeStore(options={}){
    return browserStore('character_life',options)??{
      importBackup:(backup,signal)=>post('/character-life-import',backup,signal),
      read:(role,{view='all',signal}={})=>{
        const params=new URLSearchParams({view});
        if(role!==undefined)params.set('role',role);
        return json('/character-life?'+params,{signal});
      },
      save:(body,signal)=>put('/character-life',body,signal),
      projectRole:(role,{collections,insights})=>{
        const chatDaily={...role.chatDaily};
        if(collections.schedule){
          delete chatDaily.schedule;
          const current=collections.schedule[0];
          if(current)chatDaily.schedule=current.payload;
        }
        if(collections.diary)chatDaily.diaries=collections.diary.map(entry=>entry.payload);
        return {...role,chatDaily,...(insights&&{chatInsights:insights.payload})};
      },
      projectEvents:({collections})=>(collections.calendar??[])
        .map(row=>({...row.payload,id:row.id,role:row.role??''}))
    };
  }

  function socialStore(options={}){
    return browserStore('social',options)??{
      importBackup:(backup,signal)=>post('/social-import',backup,signal),
      read:(role,signal,desktop=false)=>json('/social'+(role===undefined?desktop?'?view=desktop':'':'?role='+encodeURIComponent(role)),{signal}),
      toolRead:(reference,tool,signal,event)=>post('/social-tool-read',{reference,tool,connectionId:event?.connectionId,operationId:event?.operationId},signal),
      saveForumTool:(body,signal)=>put('/social-forum-tool',body,signal),
      project:({forum,moments,couples,keepsakes,settings,reels})=>({
        posts:(moments??[]).map(row=>row.payload),forum:forum?.value,
        couples:Object.fromEntries((couples??[]).map(row=>[row.id,{...row.payload,
          keepsakes:Object.fromEntries((keepsakes??[]).filter(item=>item.role===row.id).map(item=>[item.id,item.payload]))}])),
        togetherRoleId:settings?.payload.togetherRoleId,coupleDesktopRoleId:settings?.payload.coupleDesktopRoleId,
        reelSaves:Object.fromEntries((reels??[]).map(item=>[item.id,item.payload.saved]))
      })
    };
  }

  function libraryStore(options={}){
    const browser=browserStore('library',options);
    if(browser)return browser;
    const query=(path,fields)=>path+'?'+new URLSearchParams(fields);
    const upload=async(bytes,kind,mime,signal)=>{
      const digest=await crypto.subtle.digest('SHA-256',bytes);
      const sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
      signal?.throwIfAborted();
      return json(query('/media-upload',{kind,mime,bytes:bytes.byteLength,sha256}),
        {method:'PUT',body:bytes,binary:true,signal});
    };
    return {
      importBackup:(body,signal)=>post('/library-import',body,signal),
      shelf:(after=-1,limit=30,signal)=>json(query('/books',{after,limit}),{signal}),
      book:(id,signal)=>json(query('/book',{id}),{signal}),
      async body(id,version,signal){
        const bytes=await (await businessRequest(query('/book-body',{id,version}),{signal})).arrayBuffer();
        const view=new DataView(bytes),parts=[];
        for(let offset=0;offset<bytes.byteLength;offset+=16384){
          const codes=[];
          for(let at=offset;at<Math.min(offset+16384,bytes.byteLength);at+=2)codes.push(view.getUint16(at,true));
          parts.push(String.fromCharCode(...codes));
        }
        return parts.join('');
      },
      async createBook({operationId,id,book,text},signal){
        const bytes=new ArrayBuffer(text.length*2),view=new DataView(bytes);
        for(let i=0;i<text.length;i++)view.setUint16(i*2,text.charCodeAt(i),true);
        const body=await upload(bytes,'book','text/plain',signal);
        return put('/book',{operationId,id,book,bodyId:body.id},signal);
      },
      saveReading:(body,signal)=>put('/reading',body,signal),
      deleteBook:(body,signal)=>json('/book',{method:'DELETE',body,signal}),
      uploadMedia:(bytes,mime,signal)=>upload(bytes,'media',mime,signal),
      saveReference:(body,signal)=>put('/media-reference',body,signal),
      references:(owner,signal)=>json(query('/media-references',owner),{signal}),
      reference:(id,signal)=>json(query('/media-reference',{id}),{signal}),
      archive:(after=-1,limit=30,signal)=>json(query('/library-archive',{after,limit}),{signal}),
      annotations:(role,after=-1,limit=30,signal)=>json(query('/reading-annotations',{role,after,limit}),{signal}),
      mediaUrl:id=>query('/api/v1/business/media',{id}),
      media:(id,{range,signal}={})=>businessRequest(query('/media',{id}),{range,signal})
    };
  }

  function remainingAppsStore(options={}){
    return browserStore('remaining_apps',options)??{
      importBackup:(body,signal)=>post('/apps-import',body,signal),
      read:(signal,desktop=false)=>json('/remaining-apps'+(desktop?'?view=desktop':''),{signal}),
      inspection:signal=>json('/inspection-page',{signal}),
      save:(body,signal)=>put('/remaining-apps',body,signal),
      project:({apps,notes,worldbooks,playlists,orders,wallet})=>{
        const fields=Object.fromEntries(apps.map(row=>[row.id,row.value]));
        const notesPresent=fields['notes-present'];
        delete fields['notes-present'];
        return {...fields,...(notesPresent&&{notes:notes.map(row=>row.value)}),
          worldbooks:worldbooks.map(row=>row.value),
          musicImport:playlists.find(row=>row.role_id===null)?.value.tracks,
          sharedMusicPlaylists:Object.fromEntries(playlists.filter(row=>row.role_id!==null).map(row=>[row.role_id,row.value])),
          ...(fields.shopping&&{shopping:{...fields.shopping,orders:orders.filter(row=>row.domain==='shopping').map(row=>row.value)}}),
          deliveryOrders:Object.fromEntries(orders.filter(row=>row.domain==='takeout').map(row=>[row.id,row.value])),
          ...(wallet&&{wallet:{...wallet.value,ledger:wallet.ledger}})};
      }
    };
  }

  const ackPrefix=generation=>'snow-phone-page-ack:'+generation+':';
  async function lookupReceipt(id,expected,signal){
    const {receipt}=await (await request('/page-receipt?id='+encodeURIComponent(id),
      {base:'/api/v1/business',signal,autoConnect:false})).json();
    if(receipt&&(receipt.digest!==expected.digest||receipt.sequence!==expected.sequence))throw Error('business_operation_conflict');
    return receipt;
  }
  // Verification is read-only. Retire matching markers only after a business action succeeds.
  let confirmedReceipts=new Map();
  function clearConfirmedReceipts(){
    try{
      for(const [key,raw] of confirmedReceipts){
        if(localStorage.getItem(key)===raw)localStorage.removeItem(key);
        confirmedReceipts.delete(key);
      }
    }catch{/* A storage error must not turn a verified commit into a failed one. */}
  }
  async function reconcile(generation,signal){
    const confirmed=new Map();
    let sequence=0;
    const prefixes=[ackPrefix(generation),'nellie-page-ack:'+generation+':'];
    for(const key of Object.keys(localStorage)){
      const prefix=prefixes.find(value=>key.startsWith(value));
      if(!prefix)continue;
      const id=key.slice(prefix.length);
      const raw=localStorage.getItem(key);
      if(!raw)continue;
      const expected=JSON.parse(raw);
      if(!/^[0-9a-f-]{36}$/.test(id)||!Number.isSafeInteger(expected.sequence)||expected.sequence<1||
        !/^[0-9a-f]{64}$/.test(expected.digest))throw Error('business_receipt_invalid');
      // Reload authoritative state, never recreate the business action from a marker.
      const receipt=await lookupReceipt(id,expected,signal);
      if(receipt){
        confirmed.set(key,raw);
        sequence=Math.max(sequence,receipt.sequence);
      }
    }
    if(confirmed.size){
      const head=await globalThis.SnowPhoneModelClient.pageTransaction(undefined,signal);
      if(head.generation!==generation||head.sequence<sequence)throw Error('business_generation_conflict');
    }
    confirmedReceipts=confirmed;
  }

  globalThis.SnowPhoneModelClient = {
    readTaskResult,saveFailureReason,
    watchPage(id){
      let closed=false,busy=false,seq=0,leaving=false,sync=false,lastBeat=Date.now();
      const send=type=>request('/page-activity',{method:'POST',keepalive:true,signal:AbortSignal.timeout(8000),
        body:{id,type,seq:++seq},autoConnect:type!=='close'&&!document.hidden});
      const finish=()=>{if(!closed){closed=true;void send('close').catch(()=>{});}};
      async function pulse(){
        if(leaving||busy)return;
        busy=true;
        try{
          if(sync){
            sync=false;
            const current=await (await send('sync')).json();
            if(!Number.isSafeInteger(current.seq)||typeof current.id!=='string')throw Error('activity_unavailable');
            id=current.id;seq=current.seq;
          }else await send('beat');
          lastBeat=Date.now();
        }catch{sync=true;}
        finally{busy=false;if(leaving)finish();}
      }
      let timer=setInterval(pulse,1000);
      addEventListener('pagehide',()=>{
        leaving=true;clearInterval(timer);
        if(!busy)finish();
      });
      addEventListener('pageshow',event=>{
        if(!event.persisted||!leaving)return;
        leaving=closed=false;sync=true;
        timer=setInterval(pulse,1000);
        void pulse();
      });
      document.addEventListener('visibilitychange',()=>{
        if(!document.hidden&&!leaving&&Date.now()-lastBeat>=300000){sync=true;void pulse();}
      });
},
    async musicRequest(route,post=false,body){
      if(!this.privateMusic||!/^([a-z-]+\/)?[a-z-]+(\?.*)?$/.test(route))throw Error('music_route_invalid');
      return request('/music/'+route,{method:post?'POST':'GET',body});
    },
    reconcile,clearConfirmedReceipts,
    refreshDaily:(zone,signal)=>post('/character-daily',{zone},signal),
    async memoryRequest(path,body,signal){
      const response=await businessRequest('/memory/'+path,{method:'POST',body,signal});
      if(body.operation?.summary)this.memorySections=response.headers.get('X-SP-Memory-Sections')==='1';
      return response.json();
    },
    amber:(body,signal)=>post('/amber',body,signal),
    async startBusinessPage(generation,signal){
      if(businessGeneration&&businessGeneration!==generation)throw Error('business_generation_conflict');
      businessGeneration=generation;
      await openSession(Error('session_required'),signal);
    },
    async pageTransaction(body,signal,{retry=false,checkOnly=false}={}){
      const options={base:'/api/v1/business',signal,autoConnect:false};
      if(!body)return (await request('/page',options)).json();
      const id=body.changes[0].body.operationId;
      const key=ackPrefix(body.generation)+id;
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(body)));
      const digest=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
      if(body.gardenVisit)signal?.throwIfAborted();
      const expected={digest,sequence:body.sequence+1};
      const marker=JSON.stringify(expected);
      const old=localStorage.getItem(key);
      if(old&&old!==marker)throw Error('business_operation_conflict');
      localStorage.setItem(key,marker);
      let result;
      const check=async()=>{
        try{return await lookupReceipt(id,expected,signal);}
        catch(error){
          if(error.message!=='business_operation_conflict')error.unconfirmed=true;
          throw error;
        }
      };
      const disconnected=error=>error.message==='model_connection_failed'||error instanceof SyntaxError||
        error instanceof TypeError||error.status>=500;
      let receiptUnavailable=false;
      if(retry||checkOnly){
        try{result=await check();}
        catch(error){
          // An explicit retry may replay the exact envelope even if only the receipt endpoint is down.
          if(checkOnly||!disconnected(error)||signal?.aborted)throw error;
          receiptUnavailable=true;
        }
      }
      if(!result&&checkOnly)throw Object.assign(Error('business_commit_unconfirmed'),{unconfirmed:true});
      let dispatched=false;
      try{result??=await (await request('/page',{...options,method:'PUT',body,onDispatch:()=>{dispatched=true;}})).json();}
      catch(error){
        if(signal?.aborted&&!error?.status){
          if(dispatched)throw Object.assign(Error('business_commit_unconfirmed'),{unconfirmed:true});
          throw error;
        }
        if(!disconnected(error)){
          if(receiptUnavailable){error.unconfirmed=true;throw error;}
          error.rejected=true;
          if((!old||retry)&&localStorage.getItem(key)===marker)localStorage.removeItem(key);
          throw error;
        }
        result=await check();
        if(!result){error.unconfirmed=true;throw error;}
      }
      if(result?.digest!==digest||result.sequence!==expected.sequence)
        throw Object.assign(Error('business_operation_conflict'),{unconfirmed:true});
      confirmedReceipts.set(key,marker);
      clearConfirmedReceipts();
      return result;
    },
    remainingAppsStore,
    libraryStore,
    socialStore,
    characterLifeStore,
    conversationStore,
    profileStore,
    privateChatWithTools,
    async resumeBusinessSession(){
      await openSession(Error('session_required'));
    },
    notifications:body=>post('/notifications',body,AbortSignal.timeout(20000)),
    plugins:body=>post('/plugins',body,AbortSignal.timeout(30000)),
    dataTicket:body=>post('/data-ticket',body,AbortSignal.timeout(15000)),
    async modelSettings(path,options){
      return (await request(path,options)).json();
    },
    async connectCore(token){
      const session=await (await request('/session',{method:'POST',token})).json();
      csrf=session.csrf;
    },
    async billResult(task,outcome,error){
      // Legacy and local providers can return display-only ids with no account ledger entry.
      if(!this.accountTools||typeof task!=='string'||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(task))return;
      try{
        const reason=outcome==='save_failed'&&error!==undefined?saveFailureReason(error):undefined;
        await request('/token-bill/result',{signal:AbortSignal.timeout(4000),method:'POST',body:{task,outcome,reason},
          keepalive:true,autoConnect:false});
      }catch{/* Accounting never retries a model or prevents saving. */}
    },
    async language(path,body,signal,onEvent,autoConnect=true,bill){
      // Apply the public projection after identity selection, before any transport.
      if(['/language/moment-reply','/language/moment-update','/language/moment-update-with-image'].includes(path)){
        const {current,persona={},app={}}=body.input;
        const {name,personality,gender}=persona;
        const {post,parentComment,location,responseLanguage}=app;
        body={...body,input:{current,history:[],persona:{name,personality,gender},
          app:path==='/language/moment-reply'?{post,parentComment,location,responseLanguage}:{responseLanguage}}};
      }
      if(body.stream)return await stream(path,body,signal,onEvent,autoConnect,bill);
      return (await request(path,{signal,method:'POST',body,autoConnect,bill})).json();
    },
    async privateChat(body,signal,onEvent,role){
      const controller=new AbortController();
      const stop=()=>controller.abort();
      const linked=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      window.addEventListener('pagehide',stop);
      window.addEventListener('offline',stop);
      try{
        return await this.language('/private-chat',{...body,stream:true},linked,onEvent,true,{role});
      }finally{
        window.removeEventListener('pagehide',stop);
        window.removeEventListener('offline',stop);
      }
    }
  };
})();

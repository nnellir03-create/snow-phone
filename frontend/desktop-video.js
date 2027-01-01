function createDesktopVideo({view,phoneDialogs,systemLocale,render,onFirstSave}){
  const meta=document.querySelector('meta[name="snow-account"]');
  const owner=meta?'account:'+meta.content:'standalone';
  const dbName='snow-phone-desktop-video',limit=3000000;
  const t=(zh,en)=>systemLocale()==='en'?en:zh;
  const current=()=>!meta||Boolean(meta.content&&owner==='account:'+meta.content&&globalThis.snowAccount?.signal&&!globalThis.snowAccount.signal.aborted);
  let clip,player,editor,observer,session,away=false,visible=false,loadId=0;

  // This database contains only the rendered, silent clip. A read must not create or upgrade it.
  async function deviceClip(value,signal){
    const write=value!==undefined;
    if(!write&&indexedDB.databases&&!(await indexedDB.databases()).some(db=>db.name===dbName))return;
    signal.throwIfAborted();
    const db=await new Promise((resolve,reject)=>{
      let missing=false;
      const request=indexedDB.open(dbName,1);
      request.onupgradeneeded=()=>{
        if(!write||signal.aborted){missing=true;request.transaction.abort();}
        else request.result.createObjectStore('clips');
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>missing?resolve():reject(request.error);
    });
    if(!db)return;
    try{
      signal.throwIfAborted();
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('clips',write?'readwrite':'readonly'),store=tx.objectStore('clips');
        const request=!write?store.get(owner):value===null?store.delete(owner):store.put(value,owner);
        const abort=()=>{try{tx.abort();}catch{/* Transaction has already finished. */}};
        signal.addEventListener('abort',abort,{once:true});
        tx.oncomplete=()=>{signal.removeEventListener('abort',abort);resolve(request.result);};
        tx.onabort=()=>{signal.removeEventListener('abort',abort);reject(tx.error||signal.reason);};
      });
    }finally{db.close();}
  }
  function video(){
    const v=document.createElement('video');
    v.muted=v.defaultMuted=v.playsInline=v.disablePictureInPicture=true;
    v.preload='auto';v.setAttribute('aria-hidden','true');
    return v;
  }
  function release(v){
    if(!v)return;
    v.pause();
    if(v.src)URL.revokeObjectURL(v.src);
    v.removeAttribute('src');v.load();v.remove();
  }
  function unmount(){
    observer?.disconnect();observer=null;visible=false;
    player?.parentNode?.remove();release(player);player=null;
  }
  function sync(){
    const v=player;
    if(!v)return;
    if(!visible||away||document.hidden||editor||v.closest('[inert]')||!current()){v.pause();return;}
    v.play().catch(error=>{
      if(v===player&&error.name!=='AbortError')v.parentNode.dataset.retry=t('轻触播放','Tap to play');
    });
  }
  function mount(){
    const slot=view.querySelector('.desktop-video-slot');
    if(!slot||!clip||!current()){unmount();return;}
    if(slot.contains(player))return;
    unmount();
    const button=document.createElement('button'),v=player=video();
    button.type='button';button.className='desktop-video-open';
    button.setAttribute('aria-label',t('编辑视频卡片','Edit video card'));
    button.onclick=()=>{
      if(button.dataset.retry&&!v.error){delete button.dataset.retry;sync();}
      else edit();
    };
    v.loop=true;v.src=URL.createObjectURL(clip);button.append(v);slot.replaceChildren(button);
    v.onplaying=()=>delete button.dataset.retry;
    v.onerror=()=>{if(v===player)button.dataset.retry=t('重新选择视频','Choose another clip');};
    observer=new IntersectionObserver(([entry])=>{
      if(player===v){visible=entry.isIntersecting;sync();}
    });
    observer.observe(slot);
  }
  function endSession(){
    loadId++;away=true;editor?.close();unmount();clip=null;
  }
  async function restore(){
    if(!current())return;
    const id=++loadId;
    away=false;session=meta?globalThis.snowAccount.signal:new AbortController().signal;
    session.addEventListener('abort',endSession,{once:true});
    const saved=await deviceClip(undefined,session).catch(()=>null);
    if(id!==loadId||!current()||!(saved instanceof Blob)||!saved.size||saved.size>limit)return;
    clip=saved;
    if(view.classList.contains('desktop-view'))render();
  }
  window.addEventListener('pagehide',endSession);
  if(meta)window.addEventListener('snow-account-restored',restore);
  else window.addEventListener('pageshow',e=>{if(e.persisted)void restore();});
  document.addEventListener('visibilitychange',sync);
  view.addEventListener('desktop-stack-change',sync);
  const ready=restore();

  const clamp=(v,min,max)=>Math.max(min,Math.min(v,max));
  function crop(v,zoom,x,y){
    const scale=Math.max(960/v.videoWidth,440/v.videoHeight)*zoom;
    const w=v.videoWidth*scale,h=v.videoHeight*scale;
    return [(960-w)*x,(440-h)*y,w,h];
  }
  // Capture a cropped canvas, never the source stream (which may carry audio).
  async function encode(v,rect,start,length,signal,progress){
    const canvas=document.createElement('canvas');
    canvas.width=960;canvas.height=440;
    const ctx=canvas.getContext('2d',{alpha:false});
    const mimeType=['video/mp4;codecs=avc1.42E01F','video/webm;codecs=vp8','video/mp4']
      .find(type=>globalThis.MediaRecorder?.isTypeSupported?.(type)&&v.canPlayType(type));
    if(!mimeType||!canvas.captureStream)throw Error(t('此浏览器无法在本机处理视频，请使用新版浏览器。','This browser cannot encode video locally.'));
    v.pause();v.currentTime=start;
    if(v.seeking)await new Promise((resolve,reject)=>{
      v.addEventListener('seeked',resolve,{once:true,signal});
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    });
    signal.throwIfAborted();
    const stream=canvas.captureStream(24);
    let recorder,frame,deadline;
    try{
      recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:1500000});
      const parts=[];
      const output=new Promise((resolve,reject)=>{
        recorder.ondataavailable=e=>{if(e.data.size)parts.push(e.data);};
        recorder.onerror=()=>reject(Error());
        recorder.onstop=()=>resolve(new Blob(parts,{type:recorder.mimeType||mimeType}));
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      });
      const draw=()=>ctx.drawImage(v,...rect);
      draw();recorder.start();draw();
      const began=performance.now();
      function tick(){
        if(recorder.state!=='recording')return;
        const elapsed=v.currentTime-start;
        if(elapsed>=length||v.ended){recorder.stop();return;}
        draw();progress(Math.floor(100*elapsed/length));frame=requestAnimationFrame(tick);
      }
      deadline=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},length*1000);
      const [blob]=await Promise.all([output,v.play().then(tick)]);
      if(!blob.size||v.currentTime-start<length-.22||performance.now()-began>length*1000+1200)throw Error();
      if(blob.size>limit)throw Error(t('成片超过 3 MB，请缩短片段再试。','Clip exceeds 3 MB. Choose a shorter segment.'));
      return blob;
    }finally{
      clearTimeout(deadline);cancelAnimationFrame(frame);v.pause();
      if(recorder?.state==='recording')recorder.stop();
      stream.getTracks().forEach(track=>track.stop());
    }
  }
  async function edit(){
    await ready;
    if(editor||!current()||away)return;
    const dialog=editor=document.createElement('dialog'),life=new AbortController();
    const signal=AbortSignal.any([session,life.signal]);
    dialog.className='message-dialog desktop-video-editor';
    dialog.setAttribute('aria-label',t('视频卡片','Video card'));
    const slider=(id,label)=>'<label>'+label+'<output></output><input type="range" data-dv-range="'+id+'" step=".1"></label>';
    dialog.innerHTML='<div class="dv-title"><button data-dv-cancel>'+t('取消','Cancel')+'</button><strong>'+t('视频卡片','Video card')+
      '</strong><button class="primary" data-dv-save disabled>'+t('保存','Save')+'</button></div>'+
      '<div class="dv-frame" tabindex="0" aria-label="'+t('拖动或用方向键调整画面','Drag or use arrow keys to reframe')+'"><span>'+t('选择一段视频','Choose a video')+'</span></div>'+
      '<div class="dv-actions"><button class="soft" data-dv-toggle disabled>'+t('预览','Preview')+'</button>'+
      '<button class="soft" data-dv-pick>'+t('选择视频','Choose video')+'</button>'+
      '<input hidden type="file" accept="video/mp4,video/webm,video/quicktime,.m4v">'+
      '<button data-dv-remove>'+t('移除','Remove')+'</button></div>'+
      '<fieldset hidden>'+slider('start',t('片段起点','Start'))+slider('length',t('循环时长','Duration'))+slider('zoom',t('画面缩放','Zoom'))+'</fieldset>'+
      '<p role="status"></p><small>'+t('只在本机保存静音片段，最长 10 秒。拖动画面调整取景。','Silent clip saved only on this device. Up to 10 seconds. Drag to reframe.')+'</small>';
    const q=s=>dialog.querySelector(s),box=q('.dv-frame'),hint=q('p'),save=q('[data-dv-save]'),pick=q('[data-dv-pick]'),
      toggle=q('[data-dv-toggle]'),remove=q('[data-dv-remove]'),file=q('input[type=file]'),controls=q('fieldset');
    const [start,length,zoom]=controls.querySelectorAll('input');
    let source,loading,drag,frame,timeout,x=.5,y=.5,busy=false,job;
    const range=(el,min,max,value)=>{
      el.min=min;el.max=max;el.value=value;el.disabled=max<=min;
      el.previousElementSibling.value=Number(el.value).toFixed(el===zoom?2:1)+(el===zoom?'×':t(' 秒',' s'));
    };
    function position(){
      if(!source)return;
      const [a,b,w,h]=crop(source,+zoom.value,x,y);
      Object.assign(source.style,{left:a/9.6+'%',top:b/4.4+'%',width:w/9.6+'%',height:h/4.4+'%'});
      return [w-960,h-440];
    }
    function update(seek){
      const d=source.duration,min=Math.min(.5,d);
      range(start,0,d-min,+start.value);range(length,min,Math.min(10,d-start.value),+length.value);
      range(zoom,1,3,+zoom.value);position();
      if(seek)source.currentTime=+start.value;
    }
    function preview(play){
      cancelAnimationFrame(frame);
      if(!source||busy)return;
      const v=source;
      toggle.textContent=play?t('暂停','Pause'):t('播放','Play');
      if(!play){v.pause();return;}
      function loop(){
        if(busy||v!==source||!dialog.open)return;
        if(!v.seeking&&(v.ended||v.currentTime>=+start.value + +length.value)){
          v.currentTime=+start.value;
          if(v.paused)void v.play().catch(()=>preview(false));
        }
        frame=requestAnimationFrame(loop);
      }
      void v.play().catch(()=>{if(v===source&&!busy)preview(false);});loop();
    }
    async function choose(blob){
      clearTimeout(timeout);release(loading);preview(false);
      const v=loading=video();
      save.disabled=toggle.disabled=controls.disabled=true;
      hint.textContent=t('正在读取…','Loading…');
      v.onerror=()=>{
        if(loading!==v)return;
        clearTimeout(timeout);release(v);loading=null;
        save.disabled=toggle.disabled=controls.disabled=!source;
        hint.textContent=t('无法读取此视频，请换用 H.264 MP4 或 WebM。','Cannot read this video. Try H.264 MP4 or WebM.');
      };
      let probing=false;
      function loaded(){
        if(loading!==v||v.readyState<1)return;
        if(v.duration===Infinity&&!probing){probing=true;v.currentTime=1e9;return;}
        if(!Number.isFinite(v.duration)||v.readyState<2)return;
        if(!v.videoWidth||!v.videoHeight||v.duration<.1){v.onerror();return;}
        clearTimeout(timeout);v.onloadedmetadata=v.onloadeddata=v.ondurationchange=v.onseeked=v.onerror=null;
        release(source);source=v;loading=null;box.replaceChildren(v);
        hint.textContent='';controls.hidden=save.disabled=toggle.disabled=controls.disabled=false;
        x=y=.5;start.value=0;length.max=10;length.value=Math.min(blob===clip?10:5,v.duration);
        zoom.step='.01';zoom.min=1;zoom.value=1;update(true);preview(true);
      }
      v.onloadedmetadata=v.onloadeddata=v.ondurationchange=v.onseeked=loaded;
      // File pickers may ignore accept. Do not hand external playlists to a native media engine.
      try{
        const header=new DataView(await blob.slice(0,12).arrayBuffer());
        if(loading!==v||signal.aborted)return;
        if(header.byteLength<12||!(header.getUint32(0)===0x1a45dfa3||header.getUint32(4)===0x66747970)){
          v.onerror();return;
        }
        timeout=setTimeout(v.onerror,15000);v.src=URL.createObjectURL(blob);v.load();
      }catch{if(loading===v)v.onerror();}
    }
    box.onpointerdown=e=>{
      if(!source||busy||!e.isPrimary||e.button!==0)return;
      drag={id:e.pointerId,a:e.clientX,b:e.clientY,x,y};box.setPointerCapture(e.pointerId);
    };
    box.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId||busy)return;
      const [w,h]=position();
      if(w>0)x=clamp(drag.x-(e.clientX-drag.a)*960/box.clientWidth/w,0,1);
      if(h>0)y=clamp(drag.y-(e.clientY-drag.b)*440/box.clientHeight/h,0,1);
      position();
    };
    box.onlostpointercapture=()=>{drag=null;};
    box.onkeydown=e=>{
      if(!source||busy||!e.key.startsWith('Arrow'))return;
      e.preventDefault();
      if(e.key==='ArrowLeft'||e.key==='ArrowRight')x=clamp(x+(e.key==='ArrowLeft'?-.05:.05),0,1);
      else y=clamp(y+(e.key==='ArrowUp'?-.05:.05),0,1);
      position();
    };
    controls.oninput=e=>update(e.target!==zoom);
    toggle.onclick=()=>preview(source.paused);
    pick.onclick=()=>file.click();
    file.onchange=()=>{const selected=file.files[0];file.value='';if(selected&&!busy)choose(selected);};
    async function commit(deleting){
      if(busy||!dialog.open||signal.aborted)return;
      preview(false);busy=save.disabled=controls.disabled=remove.disabled=toggle.disabled=pick.disabled=true;
      job=new AbortController();
      const work=AbortSignal.any([signal,job.signal,AbortSignal.timeout(16000)]);
      const progress=n=>{hint.textContent=t('正在处理 ','Processing ')+n+'%';};
      try{
        progress(0);
        const data=deleting?null:await encode(source,crop(source,+zoom.value,x,y),+start.value,+length.value,work,progress);
        work.throwIfAborted();
        await deviceClip(data,work);
        if(signal.aborted||!current()||!dialog.open)return;
        const first=!clip&&data;
        loadId++;clip=data;unmount();dialog.close();
        if(first)onFirstSave();
        render();
      }catch(error){
        if(signal.aborted)return;
        hint.textContent=error.name==='QuotaExceededError'?t('本机空间不足，原视频已保留。','Not enough space. Your previous clip is unchanged.'):
          error.name==='Error'&&error.message||t('未能保存，请保持页面打开，或换一个短视频再试。','Could not save. Keep the page open or try a shorter clip.');
        busy=remove.disabled=pick.disabled=false;save.disabled=controls.disabled=toggle.disabled=!source;
      }
    }
    save.onclick=()=>commit(false);
    remove.hidden=!clip;
    remove.onclick=async()=>{
      if(await phoneDialogs.confirm(t('移除此设备上的视频片段？','Remove this clip from the device?')))void commit(true);
    };
    q('[data-dv-cancel]').onclick=()=>{life.abort();dialog.close();};
    dialog.addEventListener('cancel',e=>{if(busy){e.preventDefault();life.abort();dialog.close();}});
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){job?.abort();preview(false);}
    },{signal});
    dialog.onclose=()=>{
      life.abort();clearTimeout(timeout);cancelAnimationFrame(frame);release(source);release(loading);
      dialog.remove();editor=null;sync();
    };
    document.body.append(dialog);phoneDialogs.show(dialog);sync();
    if(clip)choose(clip);
  }
  return {ready,hasVideo:()=>Boolean(clip&&current()),mount,edit};
}

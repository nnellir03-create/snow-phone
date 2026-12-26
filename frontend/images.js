function createImages({legacyStore,state,pageWrites,systemLocale,pic,messages,eligibleChatContext,
    archiveModelOutput,toolBindingApi,appToolGranted,modelClient,requestGlobalText,
    coreModelRequest,imageAPI,forumText,imageSignature,uuid}){
let messageImageScenes=new WeakMap();
const sceneRowIds=new WeakMap();
window.addEventListener('pagehide',()=>{messageImageScenes=new WeakMap();});
function messageImageContext(message){
  legacyStore.requireVersion(pageWrites.saveVersion);
  const char=state.roles.find(item=>item.id===message.role);
  if(!char||pageWrites.rolePermissionCommit)throw Error('request_cancelled');
  const thread=messages(message.role),index=thread.indexOf(message);
  const allowed=item=>eligibleChatContext(item)&&!legacyStore.isHistoryOnly?.(message.role,item.id)&&
    ['char','user'].includes(item.author)&&!item.kind&&!item.shopOrderId&&!item.deliveryOrderId&&
    typeof item.text==='string'&&item.text.trim();
  if(index<0||!allowed(message))throw Error(systemLocale()==='en'?'Select a text message.':'请选择文字消息。');
  const selected=[],identity=[];
  for(const item of thread.slice(0,index+1).filter(allowed).slice(-9).reverse()){
    const line={speaker:item.author==='char'?'Character':'User',text:item.text};
    if(JSON.stringify([line,...selected]).length>12000)break;
    if(!sceneRowIds.has(item))sceneRowIds.set(item,uuid());
    identity.unshift([sceneRowIds.get(item),item.editedAt,item.revision]);
    selected.unshift(line);
  }
  if(!selected.length)throw Error(systemLocale()==='en'?'Message is too long.':'消息过长。');
  const grants=[...appToolGranted].filter(([,until])=>until>Date.now());
  const signature=JSON.stringify([message.role,identity,selected,char.permissions,toolBindingApi.appToolEpoch,
    toolBindingApi.appToolBinding?.bindingId,toolBindingApi.appToolBinding?.revision,grants,state.settings.behavior4,state.user?.shareAvatar]);
  return {char,selected,signature};
}
function validateMessageScene(raw,selected){
  let scene;
  try{scene=JSON.parse(raw.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi,'')).description;}catch{}
  const compact=value=>value.normalize('NFKC').toLowerCase().replace(/[\s\p{Cf}]/gu,'');
  const visual=typeof scene==='string'?compact(scene):'';
  if(!visual||scene.length>1200||
    /https?:\/\/|[\w.+-]+@[\w.-]+\.\w+|(?:\p{Nd}[\p{P}\p{S}]*){4,}|验证码|密码|口令|verificationcode|passcode|password|apikey/iu.test(visual)||
    selected.some(row=>{
      const source=compact(row.text);
      if(!source)return false;
      if(visual===source)return true;
      if(/^[a-z]+$/.test(source))return source.length>=2&&scene.normalize('NFKC').toLowerCase().split(/[^a-z]+/).includes(source);
      return source.length>=2&&visual.includes(source);
    }))throw Error('invalid_structured_output');
  return scene;
}
async function generateMessageImage(message,signal){
  const cache=messageImageScenes,client=modelClient(),user=state.user;
  const {char,selected,signature}=messageImageContext(message);
  const check=()=>{
    signal.throwIfAborted();
    const context=messageImageContext(message);
    if(cache!==messageImageScenes||modelClient()!==client||char!==context.char||user!==state.user||signature!==context.signature)
      throw Error('request_cancelled');
  };
  signal.throwIfAborted();
  const [image,language]=await Promise.all([imageAPI('/settings',{signal}),coreModelRequest('/settings',{signal})]);
  if(!image.activeId)throw Error('image_not_configured');
  const material=JSON.stringify([signature,image.activeId,image.revision,language.activeId,language.revision]);
  const fingerprint=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(material))).join('.');
  check();
  const entry=cache.get(message);
  let scene;
  if(entry?.fingerprint===fingerprint&&entry.client===client&&entry.char===char&&entry.user===user&&entry.permissions===char.permissions)scene=entry.scene;
  else{
    cache.delete(message);
    let result;
    const raw=await requestGlobalText('chat-image-scene',{
      current:{text:'Describe the visible scene at the last line of the dialogue.'},history:[],
      app:{dialogue:JSON.stringify(selected)}
    },signal,value=>{result=value;},{role:message.role});
    check();
    scene=validateMessageScene(raw,selected);
    await archiveModelOutput('chat-image-scene','text',raw,result.requestId,message.role,result.attemptId);
    check();
    if(language.activeId&&Number.isSafeInteger(language.revision)&&Number.isSafeInteger(image.revision))
      cache.set(message,{fingerprint,client,char,user,permissions:char.permissions,scene});
  }
  return generateAppImage('Create an original image of this scene without captions or chat interfaces. Visual description: '+scene,
    signal,'private-chat-image',undefined,{role:message.role,check,expectedRevision:image.revision});
}
function generateChatScene(description,signal,id,role){
  return generateAppImage('Generate an original scene for this fictional conversation. Do not include captions or private information. Description: '+
    description,signal,'private-chat-auto-image',id,{role});
}
async function generateAppImage(prompt,signal,feature,attemptId,options){
  return (await requestAppImage(prompt,signal,feature,attemptId,options)).image;
}
async function requestAppImage(prompt,signal,feature='image-preview',attemptId=crypto.randomUUID(),{autoConnect,check,role,source,expectedRevision,maxEdge}={}){
  const chatImage=feature==='private-chat-image'||feature==='private-chat-auto-image';
  const char=chatImage&&role?state.roles.find(item=>item.id===role):undefined;
  const picture=char?.references?.[0],description=char?.prompt;
  if(expectedRevision===undefined)expectedRevision=(await imageAPI('/settings',{signal,autoConnect})).revision;
  signal?.throwIfAborted();
  check?.();
  if(chatImage&&!char)throw Error('request_cancelled');
  let reference;
  if(char){
    const current=()=>char.id===role&&state.roles.includes(char)&&char.references?.[0]===picture&&char.prompt===description;
    if(!current())throw Error('request_cancelled');
    if(picture){
      if(!pic(picture))throw Error('image_invalid_format');
      const data=picture.startsWith('data:')?picture:await imageDataUrl(await legacyStore.media.blob(picture));
      reference=await compactAppImage(data,768);
      if(reference.length>900000)throw Error('image_too_large');
      prompt='Use the reference image as the primary guide to the character’s identity, appearance and overall styling. Apply the requested scene changes. '+prompt;
    }
    if(description)prompt+='\nSupplementary character description:\n'+description;
    signal?.throwIfAborted();
    check?.();
    if(!current())throw Error('request_cancelled');
  }
  const result=await imageAPI('/generate',{
    method:'POST',signal,autoConnect,body:{prompt,attemptId,expectedRevision,...(reference&&{reference})},
    bill:{role,purpose:feature,source:source??(feature==='image-preview'?'test':feature.startsWith('private-chat-')?'chat':'app')}
  });
  const {image}=result;
  if(!pic(image))throw Error('生图服务没有返回有效图片。');
  const decoded=new Image();
  decoded.src=image;
  await decoded.decode();
  signal?.throwIfAborted();
  check?.();
  await archiveModelOutput(feature,'image',image,result.detail?.requestId,role,feature==='private-chat-auto-image'?undefined:attemptId);
  check?.();
  if(maxEdge)return {...result,image:await compactAppImage(decoded,maxEdge)};
  return result;
}
async function compactAppImage(source,maxEdge){
  const image=typeof source==='string'?new Image():source;
  if(image!==source){image.src=source;await image.decode();}
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,maxEdge/Math.max(image.naturalWidth,image.naturalHeight));
  canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
  canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  return canvas.toDataURL('image/webp',.76);
}
function imageDataUrl(file){
  return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('无法读取图片。'));reader.readAsDataURL(file);});
}
function readImage(file,{roleImage=false}={}){
  if(roleImage&&!file?.size)return Promise.reject(Error(forumText('图片为空，请重新选择。','Empty image. Please choose another file.')));
  if(!file?.size)return Promise.resolve('');
  if(!roleImage&&!/^image\/(png|jpeg|webp|gif)$/.test(file.type))return Promise.reject(Error(forumText(
    '请使用 PNG、JPEG、WebP 或 GIF 图片。','Choose a PNG, JPEG, WebP or GIF image.')));
  if(file.size>(roleImage?3*1024*1024:1500000)){
    const limit=roleImage?'3 MB':'1.5 MB';
    return Promise.reject(Error(forumText('每张图片不能超过 '+limit+'。','Each image must be '+limit+' or smaller.')));
  }
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    const unreadable=()=>reject(Error(forumText('无法读取图片，请重新选择本机图片。','Could not read the image. Choose a file stored on this device.')));
    reader.onload=()=>{
      if(!reader.result)return unreadable();
      if(!roleImage)return resolve(reader.result);
      // A mobile file picker may return a JPEG label for a PNG or WebP. Keep the original bytes.
      const data=reader.result.slice(reader.result.indexOf(',')+1);
      let mime;
      try{mime=imageSignature(atob(data.slice(0,24)));}catch{return unreadable();}
      if(!mime)return reject(Error(forumText(
        '无法识别图片格式，请从相册导出为 JPEG、PNG、WebP 或 GIF 后重选。',
        'Unknown image format. Export as JPEG, PNG, WebP or GIF and select it again.')));
      resolve('data:'+mime+';base64,'+data);
    };
    reader.onerror=reader.onabort=unreadable;
    try{reader.readAsDataURL(file);}catch{unreadable();}
  });
}

  return {sceneRowIds,generateMessageImage,generateChatScene,generateAppImage,requestAppImage,
    compactAppImage,imageDataUrl,readImage,
    get messageImageScenes(){return messageImageScenes;}};
}

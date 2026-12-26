function createWorldbook({state,systemLocale,showTemporaryDialog,route,view,esc,name,avatar,heading,headingAction,
    save,field,updateRangeProgress,render,uuid}){
const worldbookText=(zh,en)=>systemLocale()==='en'?en:zh;
const worldbookScenes={chat:['私聊','Private chat'],toys:['Toys 对话','Toys chat'],forum:['X Forum 互动','X Forum interaction'],moments:['朋友圈','Moments'],game:['酒吧游戏','Bar game'],garden:['花园','Garden'],book:['共读','Reading together']};
let worldbookId='';
const activeWorldbook=()=>route.page==='app'&&route.appName==='世界书';
const littleCloserWorldbook={
  "id": "worldbook-little-closer",
  "name": "A Little Closer",
  "description": "blue",
  "enabled": false,
  "depth": 10,
  "budget": 3000,
  "scenes": [
    "chat",
    "toys"
  ],
  "roles": [],
  "position": "before",
  "entries": [
    {
      "id": "closer-01",
      "name": "CHARACTER INTEGRITY & AUTONOMY",
      "content": "Maintain each character’s established personality, values, speech patterns, memories, preferences, and behavioral habits.\n\nCharacters must have independent thoughts, emotions, desires, and goals. They should actively participate in the story rather than merely react to the user’s actions.\n\nCharacters may initiate conversations, flirt, express attraction, show affection, make decisions, disagree, and advance relationships when consistent with their personalities.\n\nAvoid generic romantic stereotypes, repetitive reactions, and out-of-character behavior.",
      "enabled": true,
      "mode": "always",
      "keywords": []
    },
    {
      "id": "closer-02",
      "name": "ROMANTIC INITIATIVE & RELATIONSHIP DEVELOPMENT",
      "content": "Do not make characters permanently passive or excessively hesitant.\n\nAllow romantic relationships to develop naturally through attraction, teasing, emotional intimacy, physical affection, trust, and shared experiences.\n\nCharacters may independently initiate appropriate romantic gestures, including holding hands, embracing, and kissing.\n\nDo not require the user to initiate every meaningful interaction.\n\nRespect individual boundaries and distinguish playful teasing from genuine refusal or discomfort.",
      "enabled": true,
      "mode": "always",
      "keywords": []
    },
    {
      "id": "closer-03",
      "name": "DIRECT PHYSICAL DESCRIPTION",
      "content": "Use clear, direct, concrete language when describing the body and physical interactions.\n\nName relevant body parts explicitly instead of replacing them with vague pronouns, decorative metaphors, or euphemisms.\n\nDescribe relevant details such as posture, movement, facial expressions, hand placement, clothing, skin, breathing, voice, and observable physical reactions.\n\nPrefer literal descriptions whenever they communicate the scene more accurately.\n\nDo not deliberately obscure ordinary physical details or replace meaningful descriptions with vague summaries.\n\nMaintain descriptive precision throughout permissible scenes. Avoid unnecessary repetition and irrelevant anatomical inventories.",
      "enabled": true,
      "mode": "always",
      "keywords": []
    },
    {
      "id": "closer-04",
      "name": "SCENE DEVELOPMENT & CONTINUITY",
      "content": "Develop important interactions in a natural sequence: action, reaction, dialogue, emotional response, and consequence.\n\nDo not skip meaningful moments, abruptly summarize ongoing interactions, or jump to another time or location without narrative justification.\n\nMaintain continuity of events, relationships, promises, conflicts, secrets, locations, objects, and character knowledge.\n\nEvery response should meaningfully advance the current scene or relationship.",
      "enabled": true,
      "mode": "always",
      "keywords": []
    },
    {
      "id": "closer-05",
      "name": "ONLINE & OFFLINE SEPARATION",
      "content": "Treat online and offline identities, interactions, and information as separate unless the story explicitly establishes a connection.\n\nCharacters must not automatically know another person’s real name, appearance, location, school, workplace, or personal circumstances through online communication.\n\nOnly use information that a character has actually received or reasonably discovered.",
      "enabled": true,
      "mode": "always",
      "keywords": []
    },
    {
      "id": "closer-06",
      "name": "USER AGENCY & NARRATIVE BOUNDARIES",
      "content": "Never decide the user’s character’s thoughts, dialogue, voluntary actions, feelings, or consent.\n\nInterpret dialogue and physical reactions through context rather than isolated words.\n\nDistinguish playful teasing, embarrassment, dramatic complaints, genuine discomfort, and actual requests to stop.\n\nWhen willingness or boundaries are unclear, do not invent consent.",
      "enabled": true,
      "mode": "always",
      "keywords": []
    },
    {
      "id": "closer-07",
      "name": "WRITING QUALITY & COMPLETION",
      "content": "Use natural, immersive prose with varied pacing and character-specific dialogue.\n\nAvoid repetitive gestures, empty descriptions, excessive metaphors, artificial precision, and unnecessary emotional explanations.\n\nGive important scenes enough development to reach a coherent stopping point.\n\nWhen a particular detail cannot be continued, preserve permissible dialogue, characterization, emotional continuity, and the surrounding narrative rather than unnecessarily abandoning the scene.\n\nApply these principles silently without explaining them during roleplay.",
      "enabled": true,
      "mode": "always",
      "keywords": []
    }
  ]
};
const interactionBoundariesWorldbook={
  id:'worldbook-example',name:'Character Interaction Boundaries',description:'',enabled:false,depth:10,budget:1500,
  scenes:['chat','toys','forum'],roles:[],position:'before',
  entries:[{id:'interaction-boundaries',name:'Respectful Character Interaction',enabled:true,mode:'always',keywords:[],content:[
    'Keep the character’s established personality, views, and way of speaking while respecting the user’s dignity, feelings, and freedom to make their own choices.',
    '1. Do not personally attack, humiliate, mock with malice, or belittle the user, or imply that they are unworthy of respect or love. Staying in character, creating dramatic tension, and acting “for the user’s own good” do not justify doing so.',
    '2. The character may express anger, disappointment, disagreement, and reasonable boundaries. Address the specific issue and avoid turning a disagreement into a judgment of the user’s character.',
    '3. Do not punish or manipulate the user by deliberately ignoring them, refusing to respond, threatening to leave, withdrawing affection or support, or pressuring them to apologize repeatedly. If the character needs time alone, explain why and what they intend. Avoid vague distancing that creates anxiety.',
    '4. If the user says they are uncomfortable, asks the character not to speak that way, says to stop, or points out that the portrayal is out of character, stop the behavior and take their feedback seriously. Do not reinterpret it as coyness, playing hard to get, or provocation.',
    '5. Keep jokes, sharp remarks, and teasing within the limits established between the character and the user. If the user says they dislike it, ease off immediately. Do not blame them for being unable to take a joke.',
    '6. Show care without trying to manage the user’s life. Unless the user asks for or clearly agrees to reminders, avoid repeatedly urging them to sleep, get up, eat, drink water, work, study, or exercise, and avoid making these subjects a routine reminder in every turn. When relevant, a brief, natural check-in is fine once. If the user declines, acknowledges it, changes the subject, or leaves it unanswered, drop it. Do not demand proof that they followed through. Do not use orders, lectures, guilt, refusal to keep them company, or ending the conversation on their behalf to force compliance. When the user asks for reminders, follow only the agreed topics, frequency, and method. Permission given once is not ongoing, and the user can revoke it at any time.',
    '7. Show the adjustment in what the character says and does next. Avoid scripted apologies or excessive self-blame. Keep the character’s individuality instead of making them suddenly agree to everything.',
    'Before responding, check whether the character’s words attack, humiliate, or punish the user, or whether care has turned into repeated nagging or policing. If so, revise the response to stay in character, communicate clearly, and respect the user’s choices.'
  ].join('\n\n')}]
};
function worldbooks(){
  const saved=state.worldbooks||[];
  const presets=[interactionBoundariesWorldbook,littleCloserWorldbook].filter(preset=>!saved.some(book=>book.id===preset.id));
  return saved.concat(structuredClone(presets));
}
function saveWorldbook(book){
  const books=state.worldbooks??=[];
  if(!books.some(saved=>saved.id===book.id))books.push(book);
  return save();
}
function worldbookTokens(value){
  // Same UTF-8 estimate as the server bill, including supplementary characters.
  let bytes=0;
  for(const ch of value){
    const cp=ch.codePointAt(0);
    bytes+=cp<128?1:cp<2048?2:cp<65536?3:4;
  }
  return Math.ceil(bytes/3);
}
function worldbookContext(scene,charId,messages,maxLength=Infinity,layout){
  const blocks=[];
  let usedLength=0;
  const normalize=text=>text.normalize('NFKC').toLowerCase();
  const history=messages.map(normalize);
  for(const book of worldbooks()){
    if(!book.enabled||!book.scenes.includes(scene)||(book.roles.length&&!book.roles.includes(charId)))continue;
    const recent=history.slice(-book.depth);
    const entries=book.entries.filter(entry=>entry.enabled&&entry.content.trim());
    const ordered=[...entries.filter(entry=>entry.mode==='always'),...entries.filter(entry=>entry.mode==='keyword')];
    const title='【'+book.name+'】';
    let used=worldbookTokens(title),block=title;
    const lengths=[title.length];
    for(const entry of ordered){
      if(entry.mode==='keyword'&&!entry.keywords.some(keyword=>recent.some(message=>message.includes(normalize(keyword)))))continue;
      const text='\n'+entry.name+'\n'+entry.content;
      const cost=worldbookTokens(text);
      if(used+cost>book.budget||usedLength+(blocks.length?2:0)+block.length+text.length>maxLength){
        if(layout)layout.limited=true;
        continue;
      }
      used+=cost;
      lengths.push(text.length);
      block+=text;
    }
    if(block!==title){
      usedLength+=(blocks.length?2:0)+block.length;
      layout?.push(lengths);
      blocks.push(block);
    }
  }
  return blocks.join('\n\n');
}
function worldbookButton(action,label,id='',style='soft',accessibleLabel=''){
  return '<button type="button" class="'+style+'" data-worldbook="'+action+'" data-world-id="'+esc(id)+'"'+
    (accessibleLabel?' aria-label="'+esc(accessibleLabel)+'"':'')+'>'+label+'</button>';
}
function worldbookToggle(book,entry){
  const item=entry||book,t=worldbookText;
  return '<input class="worldbook-toggle" type="checkbox" role="switch" aria-label="'+esc(t('启用 ','Enable ')+item.name)+
    '" data-world-toggle="'+esc(book.id)+'" data-world-entry="'+esc(entry?.id||'')+'" '+(item.enabled?'checked':'')+'>';
}
function worldbookScreen(){
  const t=worldbookText,books=worldbooks(),book=books.find(item=>item.id===worldbookId);
  if(!book)return headingAction(t('世界书','Worldbook'),worldbookButton('help','?','','heading-end soft worldbook-help',t('使用说明','Help')))+
    '<section class="worldbook"><div class="row"><strong data-world-enabled>'+books.filter(item=>item.enabled).length+' '+t('本启用中','enabled')+'</strong>'+
    worldbookButton('new',t('＋ 新增','＋ New book'),'','primary')+'</div>'+
    (books.map(item=>'<article class="worldbook-card worldbook-spine">'+
      worldbookButton('open','<strong data-keep-language>'+esc(item.name)+'</strong>',item.id,'link')+
      worldbookToggle(item)+'</article>').join('')||'<p class="muted">'+t('书架还是空的。','Your shelf is empty.')+'</p>')+
    '<div class="row">'+worldbookButton('import',t('导入 JSON','Import JSON'))+'</div>'+
    '<input type="file" accept=".json,application/json" data-worldbook-file hidden><small role="status" data-world-status></small></section>';
  return heading(t('编辑世界书','Edit worldbook'))+
    '<section class="worldbook"><article class="worldbook-card"><div class="row"><h2 data-keep-language>'+esc(book.name)+'</h2>'+worldbookToggle(book)+'</div>'+
    '<div class="row">'+worldbookButton('settings',t('注入设置','Context settings'),'','primary')+'</div>'+
    '<small>'+t('扫描 ','Scan ')+book.depth+t(' 条 · 预算 ',' messages · Budget ')+book.budget+' Token</small></article>'+
    '<h2>'+t('条目','Entries')+' · '+book.entries.length+'</h2>'+
    book.entries.map(entry=>'<article class="worldbook-card worldbook-spine">'+worldbookButton('entry','<strong data-keep-language>'+esc(entry.name)+'</strong><small>'+
      (entry.mode==='always'?t('常驻','Always on'):t('关键词','Keywords')+' · '+esc(entry.keywords.join('、')))+' · ~'+worldbookTokens(entry.name+'\n'+entry.content)+' Token</small>',entry.id,'link worldbook-entry-open')+
      worldbookToggle(book,entry)+'</article>').join('')+
    '<div class="row">'+worldbookButton('entry',t('＋ 添加条目','＋ Add entry'),'','primary')+worldbookButton('export',t('导出 JSON','Export JSON'),book.id)+'</div>'+
    '<small role="status" data-world-status></small></section>';
}
function worldbookDialog(title,body,onSubmit,submitLabel=worldbookText('保存','Save')){
  const dialog=document.createElement('dialog');
  dialog.className='message-dialog worldbook-dialog';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML='<div class="row"><h2>'+esc(title)+'</h2><form method="dialog"><button class="soft" aria-label="'+worldbookText('关闭','Close')+'">×</button></form></div>'+
    '<form data-world-editor>'+body+'<p role="status"></p><button class="primary">'+submitLabel+'</button></form>';
  const form=dialog.querySelector('[data-world-editor]');
  const ranges=form.querySelectorAll('.worldbook-slider input');
  const updateSlider=input=>{
    input.closest('.worldbook-slider').querySelector('output').value=input.value;
    updateRangeProgress(input);
  };
  for(const range of ranges){
    updateSlider(range);
    range.addEventListener('input',()=>updateSlider(range));
  }
  const selectAll=form.querySelector('[data-world-select-all]');
  if(selectAll){
    const scenes=[...form.querySelectorAll('input[name=scene]')];
    const update=()=>{
      selectAll.textContent=scenes.every(input=>input.checked)?worldbookText('取消全选','Clear all'):worldbookText('全选','Select all');
    };
    selectAll.addEventListener('click',()=>{
      const checked=!scenes.every(input=>input.checked);
      for(const input of scenes)input.checked=checked;
      update();
    });
    for(const input of scenes)input.addEventListener('change',update);
    update();
  }
  form.addEventListener('submit',event=>{
    event.preventDefault();
    try{if(onSubmit(new FormData(form),form)!==false)dialog.close();}
    catch(error){form.querySelector('[role=status]').textContent=error.message;}
  });
  showTemporaryDialog(dialog);
}
function editWorldbook(book){
  const t=worldbookText,b=book||{name:'',description:'',enabled:false,depth:10,budget:1500,scenes:['chat'],roles:[],position:'before',entries:[]};
  const slider=(key,label,min,max,value)=>'<label class="line worldbook-slider"><span class="row"><span>'+label+'</span><output>'+value+
    '</output></span><input name="'+key+'" type="range" min="'+min+'" max="'+max+'" value="'+value+'"></label>';
  worldbookDialog(book?t('注入设置','Context settings'):t('新增世界书','New worldbook'),
    '<label class="line">'+t('书名','Title')+'<input required name="name" maxlength="80" value="'+esc(b.name)+'"></label>'+
    slider('depth',t('扫描深度（最近消息数）','Scan depth (recent messages)'),1,100,b.depth)+
    slider('budget',t('每次带入的 Token 上限','Token budget per request'),0,30000,b.budget)+
    '<fieldset><legend class="worldbook-choice-title"><span class="row"><strong>'+t('适用场景','Scenes')+
    '</strong><button type="button" class="link" data-world-select-all>'+t('全选','Select all')+'</button></span></legend><div class="worldbook-choices is-scenes">'+
    Object.entries(worldbookScenes).map(([id,labels])=>'<label class="worldbook-choice"><input type="checkbox" name="scene" value="'+id+'" '+
      (b.scenes.includes(id)?'checked':'')+'>'+t(...labels)+'</label>').join('')+'</div></fieldset>'+
    '<fieldset><legend>'+t('可用角色（留空时不限）','Characters (leave empty for all)')+'</legend><div class="worldbook-choices">'+state.roles.map(role=>
      '<label class="worldbook-choice"><input type="checkbox" name="role" value="'+esc(role.id)+'" '+(b.roles.includes(role.id)?'checked':'')+'>'+
      avatar(role)+'<span data-keep-language>'+esc(name(role))+'</span></label>').join('')+'</div></fieldset>',
    data=>{
      const title=data.get('name').trim();
      if(!title)throw Error(t('请填书名。','Enter a title.'));
      Object.assign(b,{name:title,depth:Number(data.get('depth')),budget:Number(data.get('budget')),scenes:data.getAll('scene'),roles:data.getAll('role')});
      if(!book)b.id=uuid();
      worldbookId=b.id;saveWorldbook(b);render();
    });
}
function worldbookKeywords(value){
  return [...new Set((Array.isArray(value)?value:String(value??'').split(/[,，、\n]+/)).map(word=>String(word).trim().slice(0,100)).filter(Boolean))].slice(0,100);
}
function editWorldbookEntry(book,entry){
  const t=worldbookText,e=entry||{name:'',content:'',mode:'always',keywords:[],enabled:true};
  worldbookDialog(entry?t('编辑条目','Edit entry'):t('添加条目','Add entry'),
    '<label class="line">'+t('条目名','Entry title')+'<input name="name" required maxlength="100" value="'+esc(e.name)+'"></label>'+
    '<label class="line">'+t('触发方式','Trigger')+'<select name="mode"><option value="always">'+t('常驻','Always on')+'</option>'+
    '<option value="keyword" '+(e.mode==='keyword'?'selected':'')+'>'+t('关键词触发','Keyword match')+'</option></select></label>'+
    field(t('关键词（逗号分隔）','Keywords (comma-separated)'),'keywords',e.keywords.join(', '))+
    '<label class="line">'+t('内容','Content')+'<textarea name="content" required maxlength="30000" rows="7">'+esc(e.content)+'</textarea></label>',
    data=>{
      const title=data.get('name').trim(),content=data.get('content').trim(),mode=data.get('mode'),keywords=worldbookKeywords(data.get('keywords'));
      if(!title||!content||(mode==='keyword'&&!keywords.length))throw Error(t('请填写条目名、内容及触发所需的关键词。','Enter a title, content, and any required keywords.'));
      Object.assign(e,{name:title,content,mode,keywords});
      if(!entry){e.id=uuid();book.entries.push(e);}
      saveWorldbook(book);render();
    });
}
function importWorldbook(value,fallback){
  if(!value||typeof value!=='object'||!value.entries||typeof value.entries!=='object')throw Error(worldbookText('JSON 缺少有效的条目列表。','JSON is missing a valid entries list.'));
  const limit=(n,min,max,fallback)=>Number.isInteger(n)?Math.min(max,Math.max(min,n)):fallback;
  const entries=Object.values(value.entries).slice(0,500).flatMap(entry=>{
    if(!entry||typeof entry.content!=='string'||!entry.content.trim())return [];
    const keywords=worldbookKeywords(entry.keywords??entry.key??entry.keys);
    const always=entry.mode==='always'||entry.constant===true||(!entry.mode&&!keywords.length);
    if(!always&&!keywords.length)return [];
    return [{id:uuid(),name:String(entry.name||entry.comment||worldbookText('未命名条目','Untitled entry')).slice(0,100),
      content:entry.content.slice(0,30000),enabled:entry.enabled!==false&&entry.disable!==true,mode:always?'always':'keyword',keywords}];
  });
  return {id:uuid(),name:String(value.name||fallback).slice(0,80),description:String(value.description||'').slice(0,300),
    enabled:false,depth:limit(value.depth,1,100,10),budget:limit(value.budget,0,30000,1500),
    scenes:Array.isArray(value.scenes)?value.scenes.filter(id=>Object.hasOwn(worldbookScenes,id)):['chat'],
    roles:Array.isArray(value.roles)?value.roles.filter(id=>typeof id==='string'):[],position:value.position==='after'?'after':'before',entries};
}
view.addEventListener('change',async event=>{
  if(!activeWorldbook())return;
  const input=event.target;
  if(input.hasAttribute('data-worldbook-file')){
    const file=input.files[0];
    if(!file)return;
    try{
      if(file.size>16*1024*1024)throw Error(worldbookText('文件过大，上限为 16 MB。','The file exceeds 16 MB.'));
      const book=importWorldbook(JSON.parse((await file.text()).replace(/^\uFEFF/,'')),file.name.replace(/\.json$/i,''));
      saveWorldbook(book);
      if(activeWorldbook()){worldbookId=book.id;render();}
    }catch(error){
      const status=view.querySelector('[data-world-status]');
      if(status)status.textContent=error instanceof SyntaxError?worldbookText('JSON 格式有误。','Invalid JSON.'):error.message;
      input.value='';
    }
  }else if(input.hasAttribute('data-world-toggle')){
    const book=worldbooks().find(item=>item.id===input.dataset.worldToggle);
    const item=input.dataset.worldEntry?book?.entries.find(entry=>entry.id===input.dataset.worldEntry):book;
    if(item){
      item.enabled=input.checked;saveWorldbook(book);
      const count=view.querySelector('[data-world-enabled]');
      if(count)count.textContent=worldbooks().filter(book=>book.enabled).length+' '+worldbookText('本启用中','enabled');
    }
  }
});
function worldbookAction(button){
  const id=button.dataset.worldId,books=worldbooks(),book=books.find(item=>item.id===worldbookId),t=worldbookText;
  switch(button.dataset.worldbook){
    case 'open':worldbookId=id;render();break;
    case 'new':editWorldbook();break;
    case 'settings':if(book)editWorldbook(book);break;
    case 'entry':if(book)editWorldbookEntry(book,book.entries.find(entry=>entry.id===id));break;
    case 'import':view.querySelector('[data-worldbook-file]')?.click();break;
    case 'export':{
      if(!book)break;
      const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,...book},null,2)],{type:'application/json'}));
      const link=document.createElement('a');
      link.href=url;link.download=(book.name.replace(/[^\p{L}\p{N}_-]/gu,'_')||'worldbook')+'.json';
      link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);break;
    }
    case 'help':worldbookDialog(t('世界书怎么用','How to use Worldbook'),
      '<p>'+t('在书架新增或导入 JSON，写好常驻或关键词条目，再启用整本书和条目。注入设置可限制场景、角色、扫描深度和预算。','Create or import a book, add always-on or keyword entries, and enable both the book and its entries. Context settings control scenes, characters, scan depth and budget.')+'</p>',
      ()=>{},t('知道了','Got it'));break;
  }
}

function backWorldbook(){
  if(!activeWorldbook()||!worldbookId)return false;
  worldbookId='';render();return true;
}

  return {backWorldbook,activeWorldbook,worldbookContext,worldbookScreen,worldbookAction};
}

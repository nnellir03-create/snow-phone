/* global createPhoneFonts, desktopCardPage, setDesktopCardPage, desktopCompact */
function createPreferences({phoneDialogs,state,colors,optionGroups,systemLanguages,systemLocale,standardFontSize,
    systemFontSize,systemText,route,view,esc,pic,role,cachedPictures,button,heading,
    headingAction,infoBubble,save,accountMode,hasForegroundTools,restoreAppToolBinding,
    invalidateAppToolBinding,cancelAvatarChanges,modelClient,uiIcon,budgetText,settingsHub,
    reversePeekSettings,weatherSetting,coreGenerationKeys,textPanel,loadModels,
    modelSettingsApi,voiceAddressText,musicShareApi,applyAccent,render,readImage}){
const parameters=[['聊天温度','temperature',0,2,.7,.1],['选词范围 Top-p','topP',0,1,1,.05],['重复频率惩罚','frequency',-2,2,0,.1],['新话题惩罚参数','presence',-2,2,0,.1],['最大输出 Token','tokens',1,128000,4096,1],['对话读取轮数','history',0,1000,20,1],['最大回复条数','maxReplies',1,100,3,1],['主动唤醒间隔（分钟）','interval',1,1440,60,1],['通话读取轮数','callHistory',0,1000,10,1]];

function settingToggle(label,key,checked=state.settings[key]){
  return '<label class="check"><input type="checkbox" data-setting="'+key+'" '+(checked?'checked':'')+'><span class="check-label">'+esc(systemText(label))+'</span></label>';
}
const {chooseFont,applySystemFont,fontFamilyLabel,fontFamilySettings}=createPhoneFonts(()=>state.settings,heading,systemText);
function settings(){
  const icons={accent:'palette',font:'type',fontFamily:'type',language:'language',general:'tune',replies:'messages',behavior:'me'};
  const groups=[
    ['外观与排版',[...(accountMode?[]:[[systemLocale()==='en'?'Theme':'主题','accent',themeOptions().find(([id])=>id===currentTheme())[1]]]),['系统字体','fontFamily',fontFamilyLabel()],['字体大小','font',systemFontSize()+' px'],['语言偏好','language',esc(systemLanguages.find(([id])=>id===systemLocale())[1])]]],
    ['模型与连接',[['文字模型设定','textModel','配置'],['语音模型设定','voiceModel','配置'],['生图模型设定','imageModel','配置'],...(globalThis.SnowPhoneModelClient?.ownerBudget?[[budgetText('后台权限','Background permissions'),'ownerBudget',budgetText('管理','Manage')]]:[])]],
    ['通用与行为',[['通用设置','general','管理'],['回复表现','replies','调整'],['角色行为','behavior','开关']]]
  ];
  return (accountMode?headingAction('设置',settingsHub.menuButton()):heading('设置'))+groups.map(([title,items])=>
    '<section class="settings-group"><h2 class="section-label settings-section-title">'+title+'</h2><div class="glass settings-list">'+
    items.map(([label,target,badge])=>button('<span class="settings-item-label">'+uiIcon(icons[target]||'info')+'<span>'+label+'</span></span><span class="row-badge">'+badge+'</span>',target,'settings-item')).join('')+
    '</div></section>'
  ).join('')+((matchMedia('(display-mode: standalone)').matches||navigator.standalone)?'':'<div class="glass settings-list"><button type="button" class="settings-item" data-action="installSnowPhone">'+
    (systemLocale()==='en'?'Add to Home screen':'添加到手机桌面')+'</button><p id="snowPhoneInstallHelp" role="status" hidden></p></div>');
}
const currentTheme=()=>['light','dark'].includes(state.settings.appearanceMode)?state.settings.appearanceMode:'system';
const themeOptions=()=>systemLocale()==='en'?[['system','System'],['light','White'],['dark','Black']]:
  [['system','跟随系统'],['light','白色'],['dark','黑色']];
const themeMedia=matchMedia('(prefers-color-scheme: dark)');
function applyTheme(){
  const mode=currentTheme();
  document.documentElement.dataset.appearance=mode==='system'?(themeMedia.matches?'dark':'light'):mode;
}
themeMedia.addEventListener('change',applyTheme);
function desktopLayoutSettings(){
  const tr=voiceAddressText,s=state.settings,locked=s.desktopLayoutLocked;
  const row=(label,attrs,choices,current)=>'<label class="check"><span class="check-label">'+label+'</span>'+
    '<select style="width:auto;max-width:56%;min-width:0" '+attrs+'>'+choices.map(([value,text])=>
      '<option value="'+value+'"'+(current===value?' selected':'')+'>'+text+'</option>').join('')+'</select></label>';
  const cards=[['ourDays','Our Days'],['recent',tr('最近消息','Recent messages')],['board',tr('留言板','Message board')],
    ['music',tr('音乐卡片','Music')],['video',tr('视频卡片','Video')]];
  const disabled=locked?' disabled':'';
  return '<section data-keep-language data-desktop-layout><h2 class="section-label">'+tr('桌面布局','Home screen layout')+'</h2>'+
    '<div class="glass settings-list">'+settingToggle(tr('隐藏应用名称','Hide app names'),'desktopHideLabels')+
    row(tr('图标间距','Icon spacing'),'data-setting="desktopCompact"',
      [[true,tr('跟随手机','Phone')],[false,tr('原有间距','Original')]],desktopCompact(s))+
    settingToggle(tr('堆叠视频与纪念日','Stack video and Our Days'),'desktopCardStack',s.desktopCardStack!==false)+
    settingToggle(tr('锁定布局','Lock layout'),'desktopLayoutLocked')+
    '<details data-card-positions><summary>'+tr('卡片位置','Card positions')+'</summary>'+
    cards.map(([id,title])=>{
      const current=desktopCardPage(s,id);
      const choices=[[0,tr('第一页','Page 1')],[1,tr('第二页','Page 2')]];
      if(current>1)choices.push([current,tr('第 '+(current+1)+' 页','Page '+(current+1))]);
      choices.push([-1,tr('隐藏','Hidden')]);
      return row(title,'data-setting="desktopCardPages" data-desktop-card="'+id+'"'+disabled,choices,current);
    }).join('')+
    '<button type="button" class="settings-item" data-action="desktopRecommended"'+disabled+'>'+tr('应用推荐布局','Apply suggested layout')+'</button>'+
    '<p class="muted">'+tr('首页显示视频、Our Days 和最近消息，第二页显示音乐和留言板。','Page 1 shows Video, Our Days and Recent messages. Page 2 shows Music and Message board.')+'</p></details>'+
    '<button type="button" class="settings-item" data-action="desktopVideoSettings">'+tr('选择与管理视频','Choose or manage video')+'<span aria-hidden="true">›</span></button>'+
    '<small class="muted" style="padding:0 12px 10px">'+tr('视频仅保存在本机。选择视频后显示卡片，已隐藏的卡片除外。','Video stays on this device. Choosing a video shows the card unless it is hidden.')+'</small></div></section>';
}
function syncDesktopControls(){
  const spacing=view.querySelector('[data-setting="desktopCompact"]');
  if(!spacing)return;
  spacing.value=String(desktopCompact(state.settings));
  for(const el of view.querySelectorAll('[data-desktop-card],[data-action="desktopRecommended"]')){
    el.disabled=Boolean(state.settings.desktopLayoutLocked);
    if(el.dataset.desktopCard)el.value=String(desktopCardPage(state.settings,el.dataset.desktopCard));
  }
}
function appearance(kind){
  if(kind==='accent'){
    const current=(state.settings.accent||colors[0][1]).toUpperCase();
    return heading(systemLocale()==='en'?'Theme':'主题')+
      '<div class="glass settings-list theme-options" data-keep-language>'+themeOptions().map(([id,label])=>
        '<button class="settings-item" type="button" data-theme-choice="'+id+'" aria-pressed="'+(currentTheme()===id)+'">'+
        '<span>'+label+'</span>'+(currentTheme()===id?'<span aria-hidden="true">✓</span>':'')+'</button>').join('')+'</div>'+
      desktopLayoutSettings()+
      '<p class="section-label">主题强调色</p>'+
      '<div class="grouped-card" style="padding:14px 16px;gap:12px">'+
      '<div class="row"><span>当前强调色</span><span id="accentPreview" class="accent-dot" role="img" aria-label="'+esc(current)+'"></span></div>'+
      '<div class="palette" role="group" aria-label="预设颜色">'+colors.map(([label,hex])=>'<button type="button" class="swatch" data-accent-preset="'+hex+'" style="--swatch:'+hex+'" aria-label="'+label+'" aria-pressed="'+(current===hex.toUpperCase())+'"></button>').join('')+'</div>'+
      '<label class="line">自定义颜色<input class="color-picker" type="color" name="interfaceColor" value="'+esc(current)+'"></label>'+
      '</div>'+
      '<p class="section-label">磨砂透明度</p>'+
      '<div class="grouped-card" style="padding:14px 16px"><label class="line">界面透明度 <output id="transparencyValue">'+(state.settings.transparency??28)+'%</output><input type="range" name="transparency" min="0" max="85" value="'+(state.settings.transparency??28)+'"></label></div>';
  }
  const size=systemFontSize();
  const presets=[10,11,12,standardFontSize,14,15,16];
  const standardLabel=systemLocale()==='en'?'Standard':'标准';
  return heading('字体大小')+
    '<p class="section-label">快速档位</p>'+
    '<div class="grouped-card" style="padding:14px 16px;gap:12px">'+
    '<div class="segmented font-size-presets" role="group" aria-label="字号预设">'+presets.map(px=>'<button type="button" class="segmented-btn" data-font-preset="'+px+'" aria-label="'+
      (px===standardFontSize?standardLabel+' · ':'')+px+' px" aria-pressed="'+(size===px)+'" style="font-size:'+px+'px">A</button>').join('')+'</div>'+
    '<label class="line">精细调节 <output id="fontValue">'+size+' px</output><input type="range" name="fontSize" min="10" max="16" value="'+size+'"></label>'+
    '</div>'+
    '<p class="section-label">效果预览</p>'+
    '<div class="grouped-card" style="padding:16px"><div class="bubble" style="box-shadow:none">今天有想和我分享的小事吗？</div></div>';
}

function personalPreference(kind){
  if(kind==='language'){
    const current=state.settings.language||'跟随 User';
    const rule=systemLocale()==='en'?'Characters reply in English. Ask for another language for a specific reply or passage.':'角色默认使用英语。你可以要求角色在某次回复或某段内容中临时改用其他语言。';
    return headingAction('语言偏好',infoBubble(rule))+'<div class="grouped-card" style="padding:16px"><label class="line">系统语言<select data-setting="systemLanguage">'+
      systemLanguages.map(([id,label])=>'<option value="'+id+'" '+(id===systemLocale()?'selected':'')+'>'+label+'</option>').join('')+
      '</select></label><div class="line">角色回复语言<span>English</span></div><label class="line">'+(systemLocale()==='en'?'Forum stranger language':'论坛路人语言')+'<select data-setting="language">'+['跟随 User','简体中文','繁體中文','English','日本語','한국어'].map(language=>'<option value="'+language+'" '+(language===current?'selected':'')+'>'+language+'</option>').join('')+'</select></label></div>';
  }
  const currentBg=state.settings.background||'默认白色';
  return heading('聊天背景')+
    '<p class="section-label">预设底色</p>'+
    '<div class="grouped-card" style="padding:14px 16px;gap:12px">'+
    '<div class="segmented wallpaper-presets" role="group" aria-label="预设背景">'+['默认白色','暖杏色','浅紫色'].map(x=>'<button type="button" class="segmented-btn" data-bg-preset="'+x+'" aria-pressed="'+(currentBg===x)+'">'+x+'</button>').join('')+'</div>'+
    '<button type="button" class="black-pill-action" data-action="chooseWallpaper">'+(systemLocale()==='en'?'Choose file':'选择文件')+'</button>'+
    '<input hidden type="file" id="chatWallpaper" accept="image/png,image/jpeg,image/webp,image/gif">'+
    (pic(state.settings.chatWallpaper)?'<img class="photo" alt="聊天背景预览" src="'+pic(state.settings.chatWallpaper)+'"><button type="button" class="soft" data-action="clearWallpaper">移除自定义背景</button>':'')+
    '<p id="wallpaperStatus" role="status"></p></div>';
}
function stickerImportHint(){
  return voiceAddressText('请在消息 › 我的 › 表情包中导入。','Import stickers in Messages › Me › Stickers.');
}
function stickerPreviewHTML(){
  const alt=voiceAddressText('已导入的表情','Imported sticker');
  const label=voiceAddressText('表情名称','Sticker name');
  return (state.settings.stickers||[]).map((src,i)=>'<label><img class="ref" alt="'+alt+'" src="'+pic(src)+'">'+
    '<input type="text" data-sticker-name="'+i+'" maxlength="32" aria-label="'+label+' '+(i+1)+'" placeholder="'+label+
    '" value="'+esc(state.settings.stickerNames?.[i]||'')+'"></label>').join('');
}
function stickerManagement(){
  return heading('表情包')+'<div class="grouped-card" style="padding:14px 16px;gap:12px">'+
    '<button type="button" class="black-pill-action" data-action="chooseStickers">导入表情包</button>'+
    '<input id="stickers" type="file" hidden multiple accept="image/png,image/jpeg,image/webp,image/gif">'+
    '<small>'+voiceAddressText('开启「允许发起 App 功能」后，私聊模型可按名称选用表情。留空仅自己使用。',
      'With tools enabled, the chat model can choose stickers by name. Leave a name blank to keep it private.')+'</small>'+
    '<small id="stickerStatus" role="status"></small><div id="stickerPreview">'+stickerPreviewHTML()+'</div></div>';
}
function general(){
  if(!textPanel.data&&!textPanel.loading&&!textPanel.error)queueMicrotask(()=>loadModels(textPanel));
  const active=textPanel.data?.configs.find(item=>item.id===textPanel.data.activeId);
  const draft=modelSettingsApi.parameterDraft?.id===active?.id?modelSettingsApi.parameterDraft:null;
  const contextWindow=draft&&Object.hasOwn(draft.values,'contextWindow')?draft.values.contextWindow:active?.parameters.contextWindow;
  const parameterField=([label,key,min,max,initial,step])=>{
    if(accountMode&&key==='interval')label=budgetText('固定间隔（分钟）','Fixed interval (minutes)');
    const serverParameter=coreGenerationKeys.includes(key);
    const stored=Number((serverParameter?draft?.values[key]??active?.parameters[key]:state.settings[key])??initial);
    const value=Number.isFinite(stored)?Math.max(min,Math.min(max,stored)):initial;
    return '<label class="line"><span class="parameter-label"><span>'+label+'</span><output for="parameter-'+key+'">'+value+'</output></span>'+
      '<input id="parameter-'+key+'" '+(serverParameter?'data-core-parameter="'+key+'" '+(!active?'disabled':''):'data-setting="'+key+'"')+
      (accountMode&&key==='interval'&&!state.settings.toggle0?' disabled':'')+' data-parameter-range type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'" aria-label="'+label+'"></label>';
  };
  const sections=[
    ['反查手机',reversePeekSettings()],
    ['界面动画','<label class="check"><input type="checkbox" data-setting="interfaceMotion" '+(state.settings.interfaceMotion!==false?'checked':'')+'>开启页面与选项动画</label>'],
    ['文字模型参数','<form id="coreGeneralParameters" data-model-id="'+esc(active?.id||'')+'">'+parameters.filter(([,key])=>coreGenerationKeys.includes(key)).filter(([,key])=>!active||active.protocol==='openai-compatible'||!['frequency','presence'].includes(key)).map(parameterField).join('')+
      (accountMode?'':'<label class="line">上下文窗口（Token，可选）<input type="number" min="1024" max="100000000" step="1" data-core-window placeholder="未知时留空" value="'+
        (contextWindow??'')+'" '+(!active?'disabled':'')+'></label>')+'<p role="status">'+
      esc(draft?.error||(active?'当前配置 · '+active.label+' · '+active.protocol+(active.protocol==='openai-compatible'?'':'。原生协议不使用频率和话题惩罚；Anthropic 的 Temperature 与 Top P 仅支持设置一项。'):textPanel.error||'请先激活文字模型。'))+'</p></form>'+parameters.filter(([,key])=>['history','maxReplies'].includes(key)).map(parameterField).join('')],
    ['主动唤醒',explainedToggle(accountMode?budgetText('开启固定间隔唤醒','Enable fixed-interval wake'):'开启主动唤醒','toggle0',systemLocale()==='en'?
      (accountMode?'This interval applies only to characters without natural rhythm. You can enable natural rhythm separately below.':'Let Char reach out while you are away, guided by the wake-up interval.'):
      (accountMode?'仅对未使用自然节律的角色生效。关闭固定间隔不影响自然节律。':'允许 Char 在你离开时主动发消息，唤醒间隔用于控制频率。'))+parameterField(parameters.find(([,key])=>key==='interval'))+
      (accountMode?button(budgetText('自然节律与角色权限 ›','Natural rhythm & permissions ›'),'wakeSettings','settings-item'):'')],
    ['语音与通话',settingToggle('语音自动播放','toggle1')+parameterField(parameters.find(([,key])=>key==='callHistory'))]
  ];
  return heading('通用设置')+'<div class="glass settings-list">'+sections.map(([label,body])=>'<details><summary>'+label+'</summary>'+body+'</details>').join('')+'</div>';
}
function explainedToggle(label,key,description,checked){
  return '<div class="reply-setting-row">'+infoBubble(description,systemText(label))+settingToggle(label,key,checked)+'</div>';
}
let adaptiveSession;
function adaptiveEnabled(){
  return Boolean(accountMode&&adaptiveSession&&!adaptiveSession.aborted&&adaptiveSession===globalThis.snowAccount?.signal);
}
function adaptiveSetting(){
  if(!accountMode)return '';
  const en=systemLocale()==='en';
  return '<label class="check"><input type="checkbox" data-adaptive '+(adaptiveEnabled()?'checked':'')+'><span class="check-label">'+
    (en?'Enhanced private replies · this session':'增强私聊推理 · 本次会话')+'</span></label><p>'+
    (en?'Applies to all characters until reload. An authorized lookup may add one billed model request. Each character keeps its own access.':
      '对所有角色生效，刷新后关闭。查询后可能多调用一次模型并额外计费。只使用各角色已获准的数据。')+'</p>';
}
function behavior(kind){
  const en=systemLocale()==='en';
  if(kind==='replies'){
    const descriptions=en?
      ['Offer optional replies in RP private and group chats.','Tell Char the conversation is happening over text.','Send each paragraph of the model’s reply in a separate chat bubble.']:
      ['为 RP 私聊和群聊提供可选接话。','让 Char 知道当前是在发线上短信。','将模型回复按段落拆开，每段用一个气泡发回。'];
    return heading('回复表现')+'<div class="grouped-card">'+optionGroups.replies.map(([key,label],i)=>
      explainedToggle(label,key,descriptions[i])).join('')+adaptiveSetting()+'</div>';
  }
  const descriptions=en?[
    'Let Char draw on saved memories while replying in private chat.',
    'Allow Char to form long-term memories and update what it has learned from conversations.',
    accountMode?'Let the character check your local date and time in private chat, proactive messages and observation decisions.':'Let Char use the current date, time and message timestamps when replying.',
    'Allow Char to proactively use features across all Snow Phone apps.',
    'Allow Char to use current weather information in conversation.',
    'Allow Char to change its own avatar.',
    'While listening together, Char may share popular song comments in private chat. The decision can use a model call even when nothing is shared.',
    'Let Char occasionally react to your messages with emoji. Turning this off keeps existing reactions and your own reactions.'
  ]:[
    '允许 Char 在私聊回复时参考已保存的记忆。',
    '允许 Char 从对话中形成长期记忆，并更新已经记住的内容。',
    accountMode?'允许角色在私聊、主动联系和感知判断时查询你的本地日期和时间。':'让 Char 在聊天时参考当前日期、时间和消息发送时间。',
    '允许 Char 主动使用 Snow Phone 各个 App 的功能。',
    '允许 Char 在聊天中参考当前天气。',
    '允许 Char 自行更换自己的头像。',
    '一起听歌时，Char 偶尔会把歌曲热评和感想发到私聊。判断是否分享也可能调用模型。',
    '允许 Char 偶尔给你的消息贴表情。关闭后会保留已有回应，你也仍可手动贴表情。'
  ];
  return heading('角色行为')+'<div class="grouped-card">'+optionGroups.behavior.map(([key,label],i)=>
    accountMode&&key==='behavior4'?button(en?'App tools · choose a character ›':'App 工具与权限 · 选择角色 ›','contacts','settings-item'):
    key==='behavior5'?(accountMode?'':weatherSetting()):explainedToggle(label,key,descriptions[i])).join('')+
    explainedToggle(en?'Proactive voice':'主动语音','charAutoVoice',en?'Let Char occasionally send audio in private chat.':'允许 Char 偶尔在私聊中使用角色音色发语音。')+
    explainedToggle(en?'Proactive images':'主动配图','charAutoImage',en?'Let Char occasionally attach an image to a private reply.':'允许 Char 偶尔为私聊回复生成配图。')+
    explainedToggle(en?'Moments images':'朋友圈配图','momentsImages',en?'Include an image when Char chooses one during a Moments refresh.':'手动刷新朋友圈时，允许 Char 为合适的动态配图。',state.settings.momentsImages!==false)+'</div>';
}
function clickWallpaper(action){
  if(action==='clearWallpaper'){delete state.settings.chatWallpaper;save();render();return;}
  if(action==='chooseWallpaper'){view.querySelector('#chatWallpaper')?.click();return;}
  if(action==='chooseStickers'){view.querySelector('#stickers')?.click();return;}
  return false;
}
function clickAppearance(b){
  if(b.dataset.themeChoice){
    state.settings.appearanceMode=b.dataset.themeChoice;save();render();return;
  }
  if(b.dataset.accentPreset){
    state.settings.accent=b.dataset.accentPreset;save();render();return;
  }
  if(b.dataset.fontPreset){
    state.settings.font=Number(b.dataset.fontPreset);save();render();return;
  }
  const selectedFont=chooseFont(b);
  if(selectedFont){
    save();render();
    view.querySelector(selectedFont)?.focus({preventScroll:true});
    return;
  }
  if(b.dataset.bgPreset){
    state.settings.background=b.dataset.bgPreset;save();render();return;
  }
  return false;
}
async function changeWallpaper(t){
  if(t.id==='chatWallpaper'&&t.files[0]){
    const status=document.querySelector('#wallpaperStatus');
    try{const photo=await readImage(t.files[0]);if(photo){state.settings.chatWallpaper=photo;save();if(t.isConnected)render();}}
    catch(error){status.textContent=error.message;t.value='';}
    return;
  }
}
async function changePreference(t){
  if(t.dataset.adaptive!==undefined){
    adaptiveSession=accountMode&&t.checked?globalThis.snowAccount?.signal:undefined;
    t.checked=adaptiveEnabled();
    return;
  }
  if(t.dataset.stickerName!==undefined){
    const index=Number(t.dataset.stickerName),stickers=state.settings.stickers;
    if(!Number.isSafeInteger(index)||!stickers?.[index])return;
    t.value=t.value.trim().slice(0,32);
    state.settings.stickerNames=stickers.map((_,i)=>i===index?t.value:state.settings.stickerNames?.[i]||'');
    const status=view.querySelector('#stickerStatus');
    status.textContent='';
    const persisted=await save();
    status.textContent=persisted?voiceAddressText('名称已保存','Name saved'):voiceAddressText('名称待保存','Name pending save');
    return;
  }
  if(t.dataset.setting!==undefined){
    if(t.checkValidity()){
      if(t.dataset.setting==='desktopCardPages'){
        if(!state.settings.desktopLayoutLocked&&t.dataset.desktopCard&&t.value!==''){
          setDesktopCardPage(state.settings,t.dataset.desktopCard,Number(t.value));
          save();
        }
        syncDesktopControls();
        return;
      }
      if(accountMode&&t.dataset.setting==='toggle0'){
        state.settings.splitFixed=true;
        const interval=view.querySelector('#parameter-interval');
        if(interval)interval.disabled=!t.checked;
      }
      state.settings[t.dataset.setting]=t.dataset.setting==='desktopCompact'?t.value==='true':
        t.type==='checkbox'?t.checked:(t.type==='number'||t.type==='range')?t.valueAsNumber:t.value;
      if(['desktopHideLabels','desktopLayoutLocked'].includes(t.dataset.setting))syncDesktopControls();
      if(['behavior4','behavior6'].includes(t.dataset.setting)&&!t.checked)cancelAvatarChanges();
      if(['behavior4','behavior7'].includes(t.dataset.setting)&&!t.checked)musicShareApi.musicShareEpoch++;
      let revocation;
      if(t.dataset.setting==='behavior4'&&!t.checked){
        invalidateAppToolBinding();
        revocation=modelClient().modelSettings('/app-tools/enabled',{method:'PUT',body:{enabled:false},signal:AbortSignal.timeout(8000)}).then(()=>true,()=>false);
      }
      if(t.dataset.setting==='interfaceMotion')document.body.dataset.snowPhoneMotion=t.checked?'on':'off';
      if(t.dataset.setting==='behavior4'){
        t.disabled=true;
        const controls=view.querySelectorAll('[data-app-permission]');
        for(const control of controls)control.disabled=true;
        const [saved,revoked]=await Promise.all([save(),revocation]);
        if(saved&&t.checked&&role()&&hasForegroundTools())await restoreAppToolBinding(route.roleId,true);
        if(revoked===false)phoneDialogs.alert(voiceAddressText('服务端撤权未确认，请检查网络并重新登录核对。','Server revocation was not confirmed. Check your connection and sign in again to verify.'));
        if(!saved){
          state.settings.behavior4=false;
          t.checked=false;
          phoneDialogs.alert(voiceAddressText('全局开关未确认保存，请刷新核对。','Global setting not confirmed. Reload to check.'));
        }
        t.disabled=false;
        for(const control of controls){
          control.disabled=!saved||state.settings.behavior4!==true;
          if(control.disabled)control.checked=false;
        }
        return;
      }
      save();
      if(t.dataset.setting==='systemLanguage')render();
    }
    else t.reportValidity();
    return;
  }
  if(t.name==='interfaceColor'){state.settings.accent=t.value;applyAccent(t.value);save();return;}
  if(t.name==='transparency'){state.settings.transparency=Number(t.value);save();return;}
  if(t.name==='fontSize'){state.settings.font=Number(t.value);save();return;}
  if(t.id==='stickers'){
    const status=document.querySelector('#stickerStatus');
    try{
      const incoming=await Promise.all([...t.files].map(readImage));
      state.settings.stickers=[...new Set([...(state.settings.stickers||[]),...incoming.filter(Boolean)])];
      const persisted=await save();
      if(t.isConnected){
        document.querySelector('#stickerPreview').innerHTML=cachedPictures(stickerPreviewHTML());
        const count=state.settings.stickers.length;
        status.textContent=voiceAddressText((persisted?'已保存 ':'暂存 ')+count+' 张表情。',
          (persisted?'Saved':'Pending save')+' · '+count+(count===1?' sticker':' stickers'));
      }
    }catch(error){status.textContent=error.message;}
    t.value='';
    return;
  }
}

  return {settingToggle,applySystemFont,fontFamilySettings,settings,applyTheme,appearance,
    personalPreference,stickerImportHint,stickerManagement,general,behavior,clickWallpaper,
    clickAppearance,changeWallpaper,changePreference,adaptiveEnabled,adaptiveSetting};
}

function createWakeSettings({heartSettings,phoneDialogs,state,systemLocale,route,view,esc,role,name,heading,budgetText,coreModelRequest}){
function wakePage(){
  return heading(route.page==='wakeRole'?budgetText('角色唤醒','Character wake'):budgetText('自主唤醒','Autonomous wake'))+
    '<div class="wake-page" data-keep-language aria-busy="true"><p role="status">'+budgetText('正在读取…','Loading…')+'</p></div>';
}
let unmount;
function mountWakePage(){
  unmount?.();
  unmount=undefined;
  const root=view.querySelector('.wake-page'),t=budgetText;
  if(!root)return;
  const char=route.page==='wakeRole'?role():null;
  const current=()=>root.isConnected&&(!char||state.roles.includes(char)&&role()===char);
  const toggle=(key,label,on)=>'<label class="check"><span class="check-label">'+label+'</span><input type="checkbox" name="'+key+'"'+(on?' checked':'')+'></label>';
  const field=(key,label,type,value,attrs='')=>'<label class="line">'+label+'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';
  const section=(title,body)=>'<section class="glass settings-list"><details><summary>'+title+'</summary>'+body+'</details></section>';
  const muted=text=>'<p class="muted">'+text+'</p>';
  const row=(left,right)=>'<div class="wake-row"><span>'+left+'</span><span>'+right+'</span></div>';
  const form=body=>'<form class="glass wake-box" autocomplete="off">'+body+
    '<div class="row"><button type="submit" class="black-pill-action">'+t('保存设置','Save settings')+'</button><output role="status"></output></div></form>';
  const keyErrors={
    upstream_authentication_failed:['后台模型认证失败（401），请检查密钥。','Background authentication failed (401). Check the key.'],
    upstream_permission_denied:['后台模型拒绝访问（403），请检查密钥权限。','Background access denied (403). Check key permissions.'],
    upstream_payment_required:['后台模型余额不足或需要付费（402）。','Background model payment required (402).'],
    upstream_endpoint_or_model_unknown:['后台模型或接口不存在（404）。','Background endpoint or model not found (404).'],
    upstream_model_not_found:['找不到后台模型（404）。','Background model not found (404).'],
    upstream_endpoint_not_found:['找不到后台接口（404）。','Background endpoint not found (404).'],
    upstream_rate_limited:['后台模型请求过多（429），请稍后再试。','Background model rate limited (429). Try again later.'],
    upstream_timeout:['后台模型验证超时。','Background model verification timed out.'],
    upstream_connection_failed:['无法连接后台模型，请检查服务地址。','Could not connect to the background model. Check the endpoint.'],
    new_key_required:['请先在本设备设置当前文字模型的 API Key。','Set the active text model API key on this device first.']
  };
  function globalPage({settings:s,hasKey,keyStored,configured,keyMode,keyFailure}){

    const zone=configured?s.zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
    const pair=(a,b)=>'<div class="wake-pair">'+a+b+'</div>';
    return form(toggle('enabled',t('启用自然节律','Enable natural rhythm'),s.enabled)+
      muted(t('与固定间隔独立。已授权的角色优先使用自然节律。唤醒后即使保持沉默，模型也可能计费。','Natural rhythm takes priority for authorized characters and works with fixed intervals off. Even a silent decision can incur model charges.'))+
      '<h2>'+t('勿扰时段','Quiet hours')+'</h2>'+
      pair(field('quietStart',t('开始','From'),'time',s.quietStart),field('quietEnd',t('结束','Until'),'time',s.quietEnd))+
      muted(t('两项留空即关闭。','Leave both empty to disable.'))+
      '<label class="line">'+t('计时时区','Scheduling time zone')+'<select name="zone">'+
        [...new Set([zone,Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC','UTC'])].map(id=>'<option>'+esc(id)+'</option>').join('')+'</select></label>'+
      toggle('background',t('关闭所有页面后继续运行','Run after all pages close'),s.background)+
      muted(t('后台共用当前文字模型 API Key。授权时会发送一次测试请求，验证成功后将密钥副本加密保存在服务器。验证和关页运行均可能计费。更换本机密钥后需重新授权。','Background runs use the current text model API key. Authorization sends a test request and stores an encrypted copy on the server after verification. Testing and background runs may incur charges. Authorize again after changing your device key.'))+
      (keyStored?muted(keyMode==='shared'?t('已保存共用密钥副本。','Shared key copy saved.'):
        t('已保留旧版独立密钥。原授权仍有效时可继续使用，关闭后重新启用须授权共用当前文字模型密钥。你也可以直接移除旧密钥。','Legacy separate key retained. Existing authorization can continue. After disabling it, authorize the current text model key to restart. You can also remove the old key.')):'')+
      (keyFailure?muted(esc(new Date(keyFailure.at).toLocaleString())+' · '+t(...keyErrors[keyFailure.code])+
        t(' 后台已暂停，请重新验证并授权。',' Background runs paused. Verify and authorize again.')):'')+
      toggle('authorizeKey',keyStored?t('验证并授权用当前文字模型密钥替换已保存的副本','Verify and replace the saved copy with the current text model key'):t('验证并授权加密保存当前文字模型密钥副本','Verify and authorize encrypted storage of the current text model key'),false)+
      (keyStored&&!hasKey?muted(t('文字模型已变化。后台已暂停，请重新设置或移除原密钥。','The model has changed. Background runs are paused. Replace or remove the old key.')):'')+
      (keyStored?toggle('removeKey',t('移除已保存的后台密钥','Remove saved key'),false):'')) +
      '<h2 class="section-label">'+t('角色权限与记录','Permissions & history')+'</h2><section class="glass settings-list">'+
      (state.roles.map(r=>'<button type="button" class="settings-item" data-go="wakeRole" data-role="'+esc(r.id)+'"><span class="settings-item-label"><span>'+esc(name(r))+
        '</span></span><span class="row-badge">'+(r.permissions?.[0]===true?t('管理','Manage'):t('主动联系已关','Contact off'))+' ›</span></button>').join('')||
        muted(t('暂无角色。','No characters yet.')))+'</section>';
  }
  function rolePage(data){
    const {settings,grants:g}=data;
    return '<section class="glass wake-box"><h2>'+esc(name(char))+'</h2>'+
      muted(char.permissions?.[0]!==true?t('请先在角色权限中开启主动联系。','Allow proactive contact in character permissions first.'):
        !settings.enabled||!g.enabled?(state.settings.toggle0?t('当前沿用固定间隔。','Using the fixed interval.'):t('当前未启用唤醒。','Wake is off.')):t('自然节律已启用。','Natural rhythm is on.'))+'</section>'+
      form(toggle('enabled',t('允许自主唤醒','Allow autonomous wake'),g.enabled)+
        toggle('rhythm',t('允许角色调整节律和来源','Let the character adjust rhythm and sources'),g.rhythm)+
        toggle('plan',t('允许角色安排未来唤醒','Let the character schedule future wakes'),g.plan))+roleRecords(data);
  }
  function roleRecords({settings,view:v,available,now}){
    if(!v)return '';
    const titles={normal:['正常','Normal'],low:['低频','Low'],silent:['静默','Silent'],custom:['自定义','Custom'],
      schedule:['日程','Schedule'],memory:['记忆','Memory'],interaction:['互动','Interaction'],activity:['活动','Activity'],mood:['心情','Mood'],inclination:['角色当前意愿','Current inclination'],
      calendar:['日历','Calendar'],sense:['现实感知','Reality sense'],reminder:['提醒','Reminder'],mode:['节律','Rhythm'],factor:['调整影响','Influence'],
      source:['事件来源','Event source'],extend:['延长','Extended'],end:['提前结束','Ended'],reset:['重置','Reset'],cancel:['取消','Cancelled'],
      expired:['已到期','Expired'],natural:['自然唤醒','Natural wake'],self:['定时唤醒','Scheduled wake'],missed:['错过','Missed'],
      policy_suppressed:['已拦截','Suppressed'],acknowledged:['已告知角色','Acknowledged'],result:['运行结果','Result']};
    const title=k=>Object.hasOwn(titles,k)?t(...titles[k]):esc(k);
    const when=at=>esc(new Date(at).toLocaleString(systemLocale()==='en'?'en-GB':'zh-CN',{dateStyle:'short',timeStyle:'short',timeZone:settings.zone}));
    const until=at=>at?' · '+t('至 ','until ')+when(at):'';
    const blank=muted(t('暂无记录','No entries'));
    const controls=(ids,items,initial)=>ids.map(id=>{
      const item=items?.[id],value=item?.value??initial;
      return row(title(id),(typeof value==='boolean'?value?available?.[id]===false?t('当前不可用','Unavailable'):t('开启','On'):t('关闭','Off'):'× '+esc(value))+until(item?.expiresAt))+
        (item?.reason?muted(esc(item.reason)):'');
    }).join('');
    const outcomes={...keyErrors,unknown:['已派发，结果未知','Dispatched, result unknown'],not_sent:['未派发','Not dispatched'],send:['已生成消息','Message prepared'],skip:['决定保持沉默','Chose silence'],saved:['消息已保存','Message saved'],
      failed:['运行失败','Run failed'],discarded:['状态已变化，结果已丢弃','State changed, result discarded'],
      invalid:['模型返回无效','Invalid model response'],missed:['未能按时运行','Missed'],save_failed:['保存失败','Save failed']};
    const detail=item=>{
      const value=item.detail||'';
      if(item.kind!=='result')return value;
      const key=value.split(' · ').at(-1);
      return Object.hasOwn(outcomes,key)?t(...outcomes[key]):value;
    };
    const entry=(at,text,action='')=>'<div class="wake-entry">'+row('<time>'+when(at)+'</time>',action)+esc(text)+'</div>';
    const profile={rate:['每小时唤醒率','Rate per hour'],gapMinutes:['最短间隔（分钟）','Minimum gap (min)'],quiet:['短期安静幅度','Quiet strength'],
      recoveryMinutes:['恢复时间（分钟）','Recovery (min)'],slowHours:['慢状态（小时）','Slow period (h)'],slowAmplitude:['慢状态波动','Slow variation'],
      fastMinutes:['短状态（分钟）','Fast period (min)'],fastAmplitude:['短状态波动','Fast variation'],minRate:['最低唤醒率','Minimum rate'],maxRate:['最高唤醒率','Maximum rate']};
    return '<section class="glass wake-box">'+row(t('当前节律','Current rhythm'),title(v.mode)+until(v.modeExpiresAt))+
      (v.modeReason?muted(esc(v.modeReason)):'')+muted(t('记录时区','Time zone')+' · '+esc(settings.zone))+'</section>'+
      section(t('影响与事件来源','Influences and events'),(v.inclination?controls(['inclination'],v,1):'')+
        controls(['schedule','memory','interaction','activity','mood'],v.factors,1)+
        muted(t('以下事件独立于自然节律，仍需相应授权。','These events are independent of natural rhythm and still require permission.'))+
        controls(['calendar','sense','reminder'],v.sources,true))+
      (v.custom?section(t('自定义节律','Custom rhythm'),Object.entries(profile).map(([key,label])=>row(t(...label),esc(v.custom[key]))).join('')):'')+
      section(t('已安排唤醒','Upcoming wakes')+' · '+v.pending.length,v.pending.map(item=>entry(item.at,item.note,
        item.at<=now?t('已到时，等待处理','Due'):'<button type="button" class="soft" data-wake-cancel="'+esc(item.id)+'">'+t('取消','Cancel')+'</button>')).join('')||blank)+
      section(t('错过的安排','Missed wakes')+' · '+v.missed.length,v.missed.map(item=>entry(item.at,item.note)).join('')||blank)+
      (v.evaluation?row(t('最近评估','Last evaluation'),when(v.evaluation.at)+' · '+(v.evaluation.kind==='selected'?t('已选中','Selected'):v.evaluation.kind==='suppressed'?t('已暂停','Paused'):t('未选中','Not selected'))):'')+
      (v.dispatch?row(t('最近派发','Last dispatch'),when(v.dispatch.at)+' · '+(v.dispatch.kind==='background'?t('后台','Background'):t('前台','Foreground'))):'')+
      section(t('唤醒记录','Wake history'),v.history.map(item=>entry(item.at,detail(item),title(item.kind))).join('')||blank)+
      '<output role="status" data-wake-status></output>';
  }

  let refresh,refreshing=false;
  function scheduleRecords({view:v,now}){
    clearTimeout(refresh);
    if(!char||!v)return;
    const next=Math.min(...[v.modeExpiresAt,v.inclination?.expiresAt,...Object.values({...v.factors,...v.sources}).map(x=>x.expiresAt),
      ...v.pending.flatMap(x=>[x.at,x.at+120001])].filter(at=>at>now));
    if(next-now<2147483000)refresh=setTimeout(refreshRecords,next-now+100);
  }
  async function refreshRecords(){
    const form=root.querySelector('form');
    if(!current()||!form||document.hidden||refreshing||root.getAttribute('aria-busy')==='true')return;
    refreshing=true;
    try{
      const data=await coreModelRequest('/wake-v2',{method:'POST',body:{role:char.id},signal:AbortSignal.timeout(15000)});
      if(!current()||!form.isConnected||root.getAttribute('aria-busy')==='true')return;
      // Keep the focused form and the revision that its submit handler originally read.
      heartSettings?.(char?.id,data);
      const open=[...root.querySelectorAll('details')].map(item=>item.open);
      const records=roleRecords(data);
      while(form.nextElementSibling)form.nextElementSibling.remove();
      form.insertAdjacentHTML('afterend',records);
      root.querySelectorAll('details').forEach((item,i)=>item.open=!!open[i]);
      scheduleRecords(data);
    }catch{
      const status=root.querySelector('[data-wake-status]');
      if(current()&&form.isConnected&&status)status.textContent=t('记录更新失败，重新进入可重试。','Could not update history. Reopen to retry.');
    }finally{refreshing=false;}
  }
  if(char){
    root.addEventListener('wake-resume',refreshRecords);
    unmount=()=>{
      clearTimeout(refresh);
      root.removeEventListener('wake-resume',refreshRecords);
    };
  }
  async function request(change={}){
    if(!current())return;
    const read=!Object.keys(change).length;
    if(!read&&root.getAttribute('aria-busy')==='true')return;
    const controls=root.querySelectorAll('input,select,button');
    const status=root.querySelector(change.cancel?'[data-wake-status]':'[role=status]');
    root.setAttribute('aria-busy','true');
    for(const el of controls)el.disabled=true;
    status.textContent=read?t('正在读取…','Loading…'):t('正在保存…','Saving…');
    try{
      const data=await coreModelRequest('/wake-v2',{method:'POST',body:{...char&&{role:char.id},...change},signal:AbortSignal.timeout(15000)});
      if(!current())return;
      heartSettings?.(char?.id,data);
      const open=[...root.querySelectorAll('details')].map(item=>item.open);
      root.innerHTML=char?rolePage(data):globalPage(data);
      scheduleRecords(data);
      root.querySelectorAll('details').forEach((item,i)=>item.open=!!open[i]);
      if(!read)root.querySelector(change.cancel?'[data-wake-status]':'[role=status]').textContent=
        change.cancel?t('已取消安排','Wake cancelled'):t('已保存','Saved');
      const form=root.querySelector('form');
      if(!char)form.elements.authorizeKey.checked=false;
      form.onsubmit=async event=>{
        event.preventDefault();
        event.stopPropagation();
        if(!event.isTrusted||!current())return;
        const f=form.elements,enabled=f.enabled.checked;
        if(char){
          const rhythm=f.rhythm.checked,plan=f.plan.checked;
          if(!plan&&data.grants.plan&&(data.view?.pending.length||data.view?.missed.length)&&
             !await phoneDialogs.confirm(t('撤销安排权限将清除已安排和错过的唤醒。继续吗？','Revoking scheduling clears pending and missed wakes. Continue?')))return;
          if(form.isConnected)void request({roleRevision:data.roleRevision,grants:{enabled,rhythm,plan}});
          return;
        }
        const quietStart=f.quietStart.value,quietEnd=f.quietEnd.value,background=f.background.checked;
        const error=msg=>{form.querySelector('output').textContent=msg;};
        if(!!quietStart!==!!quietEnd||quietStart&&quietStart===quietEnd)return error(t('请填写不同的起止时间，或同时留空。','Enter two different times or leave both empty.'));
        const remove=f.removeKey?.checked,authorize=f.authorizeKey.checked;
        if(authorize&&remove)return error(t('不能同时替换和移除密钥。','Choose either replacement or removal.'));
        if(remove&&background)return error(t('请先关闭关页运行再移除密钥。','Turn off background runs to remove the key.'));
        const restarting=data.keyMode==='independent'&&(!data.settings.background||enabled&&!data.settings.enabled);
        if(!authorize&&background&&(!data.hasKey||data.keyFailure||restarting))
          return error(t('请先授权共用当前文字模型密钥。','Authorize the current text model key first.'));
        const zone=f.zone.value;
        f.authorizeKey.checked=false;
        void request({revision:data.revision,settings:{enabled,background,quietStart,quietEnd,zone},
          ...(remove?{key:''}:authorize?{authorizeKey:'shared'}:{})});
      };
    }catch(error){
      if(!current())return;
      if(!read&&error.message==='wake_changed'){
        await request();
        const notice=root.querySelector('form output');
        if(notice)notice.textContent=t('其他页面或角色已更新设置或计划，请核对后再保存。','Settings or plans changed. Review them before saving.');
        return;
      }
      status.textContent=read?t('读取失败，请重试。','Could not load settings.'):
        Object.hasOwn(keyErrors,error.message)?t(...keyErrors[error.message]):
        error.message==='llm_not_configured'?t('请先启用并确认文字模型。','Set up and approve the text model first.'):
        ['background_key_required','background_authorization_required'].includes(error.message)?t('请先授权共用当前文字模型密钥。','Authorize the current text model key first.'):
        error.message==='wake_not_pending'?t('此安排已失效，请返回后重新查看。','This wake is no longer pending. Reopen to refresh.'):
        change.authorizeKey?t('后台模型验证未确认，请检查连接和模型设置后重新读取。','Verification unconfirmed. Check the connection and model settings, then reload.'):
        t('未确认保存，请重新读取后核对。','Save not confirmed. Reload to verify.');
      if(read)root.innerHTML='<p role="status">'+status.textContent+'</p><button type="button" class="soft" data-wake-retry>'+t('重新读取','Reload')+'</button>';
    }finally{
      for(const el of controls)el.disabled=false;
      root.setAttribute('aria-busy','false');
    }
  }
  root.onclick=async event=>{
    if(!event.isTrusted)return;
    if(event.target.closest('[data-wake-retry]'))return request();
    const button=event.target.closest('[data-wake-cancel]');
    if(button&&await phoneDialogs.confirm(t('取消这次唤醒安排？','Cancel this scheduled wake?'))&&button.isConnected)
      void request({cancel:button.dataset.wakeCancel});
  };
  void request();
}

  return {wakePage,mountWakePage};
}

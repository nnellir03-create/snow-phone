/* global createPhoneFonts */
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
function appearance(kind){
  if(kind==='accent'){
    const current=(state.settings.accent||colors[0][1]).toUpperCase();
    return heading(systemLocale()==='en'?'Theme':'主题')+
      '<div class="glass settings-list theme-options" data-keep-language>'+themeOptions().map(([id,label])=>
        '<button class="settings-item" type="button" data-theme-choice="'+id+'" aria-pressed="'+(currentTheme()===id)+'">'+
        '<span>'+label+'</span>'+(currentTheme()===id?'<span aria-hidden="true">✓</span>':'')+'</button>').join('')+'</div>'+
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
    const serverParameter=coreGenerationKeys.includes(key);
    const stored=Number((serverParameter?draft?.values[key]??active?.parameters[key]:state.settings[key])??initial);
    const value=Number.isFinite(stored)?Math.max(min,Math.min(max,stored)):initial;
    return '<label class="line"><span class="parameter-label"><span>'+label+'</span><output for="parameter-'+key+'">'+value+'</output></span>'+
      '<input id="parameter-'+key+'" '+(serverParameter?'data-core-parameter="'+key+'" '+(!active?'disabled':''):'data-setting="'+key+'"')+
      ' data-parameter-range type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'" aria-label="'+label+'"></label>';
  };
  const sections=[
    ['反查手机',reversePeekSettings()],
    ['界面动画','<label class="check"><input type="checkbox" data-setting="interfaceMotion" '+(state.settings.interfaceMotion!==false?'checked':'')+'>开启页面与选项动画</label>'],
    ['文字模型参数','<form id="coreGeneralParameters" data-model-id="'+esc(active?.id||'')+'">'+parameters.filter(([,key])=>coreGenerationKeys.includes(key)).filter(([,key])=>!active||active.protocol==='openai-compatible'||!['frequency','presence'].includes(key)).map(parameterField).join('')+
      (accountMode?'':'<label class="line">上下文窗口（Token，可选）<input type="number" min="1024" max="100000000" step="1" data-core-window placeholder="未知时留空" value="'+
        (contextWindow??'')+'" '+(!active?'disabled':'')+'></label>')+'<p role="status">'+
      esc(draft?.error||(active?'当前配置 · '+active.label+' · '+active.protocol+(active.protocol==='openai-compatible'?'':'。原生协议不使用频率和话题惩罚；Anthropic 的 Temperature 与 Top P 仅支持设置一项。'):textPanel.error||'请先激活文字模型。'))+'</p></form>'+parameters.filter(([,key])=>['history','maxReplies'].includes(key)).map(parameterField).join('')],
    ['主动唤醒',explainedToggle('开启主动唤醒','toggle0',systemLocale()==='en'?
      (accountMode?'Check for messages and voice invitations from enabled characters while this page is visible and online. Checks resume when you return.':'Let Char reach out while you are away, guided by the wake-up interval.'):
      (accountMode?'网页在前台且联网时，已开启主动联系的角色会按间隔判断是否发消息或来电。回到网页会恢复检查。':'允许 Char 在你离开时主动发消息，唤醒间隔用于控制频率。'))+parameterField(parameters.find(([,key])=>key==='interval'))],
    ['语音与通话',settingToggle('语音自动播放','toggle1')+parameterField(parameters.find(([,key])=>key==='callHistory'))]
  ];
  return heading('通用设置')+'<div class="glass settings-list">'+sections.map(([label,body])=>'<details><summary>'+label+'</summary>'+body+'</details>').join('')+'</div>';
}
function explainedToggle(label,key,description,checked){
  return '<div class="reply-setting-row">'+infoBubble(description,systemText(label))+settingToggle(label,key,checked)+'</div>';
}
function behavior(kind){
  const en=systemLocale()==='en';
  if(kind==='replies'){
    const descriptions=en?
      ['Offer optional replies in RP private and group chats.','Tell Char the conversation is happening over text.','Send each paragraph of the model’s reply in a separate chat bubble.']:
      ['为 RP 私聊和群聊提供可选接话。','让 Char 知道当前是在发线上短信。','将模型回复按段落拆开，每段用一个气泡发回。'];
    return heading('回复表现')+'<div class="grouped-card">'+optionGroups.replies.map(([key,label],i)=>
      explainedToggle(label,key,descriptions[i])).join('')+'</div>';
  }
  const descriptions=en?[
    'Let Char draw on saved memories while replying in private chat.',
    'Allow Char to form long-term memories and update what it has learned from conversations.',
    accountMode?'Let the character check your local date and time in private chat, proactive messages and observation decisions.':'Let Char use the current date, time and message timestamps when replying.',
    accountMode?'Manage app tools such as shared reading and shopping. Chat reactions, in-app calls and bar invitations are separate chat features.':'Allow Char to proactively use features across all Snow Phone apps.',
    'Allow Char to use current weather information in conversation.',
    'Allow Char to change its own avatar.',
    'While listening together, Char may share popular song comments in private chat. The decision can use a model call even when nothing is shared.',
    'Let Char occasionally react to your messages with emoji. Turning this off keeps existing reactions and your own reactions.'
  ]:[
    '允许 Char 在私聊回复时参考已保存的记忆。',
    '允许 Char 从对话中形成长期记忆，并更新已经记住的内容。',
    accountMode?'允许角色在私聊、主动联系和感知判断时查询你的本地日期和时间。':'让 Char 在聊天时参考当前日期、时间和消息发送时间。',
    accountMode?'管理共读、购物等应用工具。私聊表情回应、应用内来电和酒局邀请由聊天功能单独处理。':'允许 Char 主动使用 Snow Phone 各个 App 的功能。',
    '允许 Char 在聊天中参考当前天气。',
    '允许 Char 自行更换自己的头像。',
    '一起听歌时，Char 偶尔会把歌曲热评和感想发到私聊。判断是否分享也可能调用模型。',
    '允许 Char 偶尔给你的消息贴表情。关闭后会保留已有回应，你也仍可手动贴表情。'
  ];
  return heading('角色行为')+'<div class="grouped-card">'+optionGroups.behavior.map(([key,label],i)=>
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
      state.settings[t.dataset.setting]=t.type==='checkbox'?t.checked:(t.type==='number'||t.type==='range')?t.valueAsNumber:t.value;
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
    clickAppearance,changeWallpaper,changePreference};
}

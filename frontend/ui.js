/* global createPhoneCatalog, createPhoneLocalization, createPhoneClock */
function createUi({phoneDialogs,legacyStore,state,modelClient}){
const {apps,extras,colors,optionGroups}=createPhoneCatalog();
// Stable feature IDs and immutable legacy archive slots. Display order is independent.
const permissionNames = [
  ['contact.send',0,'主动联系 User'],
  ['moments.publish',1,'自主发朋友圈'],
  ['playlist.manage',2,'管理专属歌单'],
  ['phone.legacy',3,'允许查看 User 手机'],
  ['theme.change',4,'更换通讯主题'],
  ['moments.user.publish',5,'以 User 身份发朋友圈'],
  ['moments.user.reply',6,'以 User 身份回复朋友圈'],
  ['notes.legacy',7,'查看备忘录'],
  ['shopping.read',8,'查看购物'],
  ['delivery.read',9,'查看外卖'],
  ['listening.read',10,'查看听歌'],
  ['schedule.generate',11,'后台生成日程'],
  ['diary.generate',12,'后台写日记'],
  ['memory.organize',13,'后台整理回忆与自主收藏消息'],
  ...(document.querySelector('meta[name="snow-account"]')?[['sense.read',14,'现实感知（身体、睡眠、运动、详细位置和天气）']]:[])
];
const systemLanguages=[['en','English'],['zh-CN','简体中文']];
const systemLocale=()=>state.settings.systemLanguage==='zh-CN'?'zh-CN':'en';
const standardFontSize=13;
const systemFontSize=()=>Math.max(10,Math.min(16,Math.round(Number(state.settings.font)||standardFontSize)));
const {systemEnglish,systemText,localizeUI,syncLanguage}=createPhoneLocalization(systemLocale);
function showTemporaryDialog(dialog,translate=false){
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  if(translate)localizeUI(dialog);
  phoneDialogs.show(dialog);
}
const view=document.querySelector('#view'), dock=document.querySelector('#dock');
const esc=(s='')=>String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pic=(s)=>legacyStore.readBook&&/^(?:snow-phone|nellie)-media:[a-f0-9]{64}$/.test(s)?modelClient().libraryStore({source:'sqlite'}).mediaUrl(s.slice(s.indexOf(':')+1)):/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(s || '') ? esc(s) : '';
const name=r=>r?.nickname || r?.name || 'Char';
const cachedPictures=html=>legacyStore.media?.pictures(html)??html;
const avatar=r=>pic(r?.avatar) ? cachedPictures('<img class="avatar" alt="" src="'+pic(r.avatar)+'">') : '<span class="avatar" aria-hidden="true">✿</span>';
const button=(text,target,cls='soft')=>'<button type="button" class="'+cls+'" data-go="'+target+'">'+text+'</button>';
const backIcon='<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M10 4 6 8l4 4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
const heading=text=>'<div class="row page-heading"><button type="button" class="soft back-key" data-action="back" aria-label="返回">'+backIcon+'</button><h1>'+text+'</h1></div>';
const headingAction=(title,action)=>heading(title).replace(/<\/div>$/,action+'</div>');
function infoBubble(text,label=systemLocale()==='en'?'Information':'说明'){
  return '<details class="ui-help"><summary aria-label="'+esc(label)+'">'+
    uiIcon('info')+'</summary><p>'+esc(text)+'</p></details>';
}
const menuKey=(id,label)=>'<button type="button" class="soft icon-key heading-end" data-menu="'+id+'" aria-controls="'+id+'" aria-expanded="false" aria-label="'+label+'">⋯</button>';
const roleMenu=()=>'<div id="roleMenu" class="glass overflow-menu" hidden>'+button('Char 角色设定','editRole')+button('语音配置','roleVoice')+'<button type="button" class="soft" data-action="exportRole">导出角色</button></div>';
const localDay=(d=new Date())=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const {sampleLocalTime,clockTime:peekClock,paintClock,archiveClock,accountWork}=createPhoneClock(localDay);
const accountMode=Boolean(document.querySelector('meta[name="snow-account"]'));
const field=(label,key,value='',type='text')=>'<label class="line">'+label+(type==='textarea'?'<textarea name="'+key+'">'+esc(value)+'</textarea>':'<input type="'+type+'" name="'+key+'" value="'+esc(value)+'">')+'</label>';


function downloadBlob(blob,filename){
  const link=document.createElement('a'), url=URL.createObjectURL(blob);
  link.href=url;link.download=filename;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}
function uiIcon(key){
  const paths={
    chatQuote:'<path d="M10 5 3 12l7 7v-5c6 0 9 2 11 5-1-8-5-10-11-10Z"/>',
    chatWithdraw:'<path d="M9 4 3 10l6 6M3 10h12a6 6 0 0 1 0 12h-4"/>',
    plus:'<path d="M4 12h16M12 4v16"/>',
    diaryBook:'<path d="M5 3h14v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM4 19a2 2 0 0 1 2-2h13M10 3v8l2.5-2L15 11V3"/>',
    diaryDate:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M7 14h2m3 0h1m3 0h1M7 17h2m3 0h1"/>',
    memVault:'<ellipse cx="12" cy="5" rx="7" ry="3"/><path d="M5 5v14a7 3 0 0 0 14 0V5M5 12a7 3 0 0 0 14 0"/>',
    memHidden:'<path d="M3 3l18 18M9 5.4A11 11 0 0 1 12 5c6 0 10 7 10 7a19 19 0 0 1-3.2 4.1M6.1 7A17 17 0 0 0 2 12s4 7 10 7c1.8 0 3.4-.6 4.8-1.4M10 10a3 3 0 0 0 4 4"/>',
    memAnchor:'<circle cx="12" cy="5" r="3"/><path d="M12 8v13M2 13c2 5 5 7 10 8 5-1 8-3 10-8M2 17v-4h4m12 0h4v4"/>',
    memNetwork:'<circle cx="12" cy="5" r="3"/><circle cx="5" cy="18" r="3"/><circle cx="19" cy="18" r="3"/><path d="M12 8v3M5 15v-2a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v2"/>',
    memPulse:'<rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 12h5l3-5 4 10 3-5h5"/>',
    layers:'<path d="m2 7 10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5"/>',
    extraPicks:'<path fill="currentColor" stroke="none" d="M4 10h3v10H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Zm5 0 5-6a1.6 1.6 0 0 1 2.7 1.4L16 10h4a2 2 0 0 1 2 2.4l-1.6 6A2 2 0 0 1 18.5 20H9Z"/>',
    extraToys:apps.find(([label])=>label==='玩具')[1],
    togetherPlant:'<path d="M12 21v-8m0 3c-5 0-8-3-8-8 5 0 8 3 8 8Zm0-3c0-5 3-8 8-8 0 5-3 8-8 8Z"/>',
    togetherTrophy:'<path d="M8 4h8v7a4 4 0 1 1-8 0V4Zm0 2H4v2a4 4 0 0 0 4 4m8-6h4v2a4 4 0 0 1-4 4m-4 3v4m-4 1h8"/>',
    walletCard:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-14 5h4"/>',
    stickerSheet:'<path d="M4 4h16v10l-6 6H4zM14 20v-6h6M9 9h.1M15 9h.1M9 12q2 2 4 0"/>',
    identity:'<rect x="2" y="4" width="20" height="16" rx="3"/><circle cx="9" cy="10" r="2.4"/><path d="M5 17q4-7 8 0m2-8h4m-4 4h3"/>',
    copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M5 16H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v1"/>',
    pencil:'<path d="m4 16-1 5 5-1L20 8l-4-4Z M14 6l4 4"/>',
    notesFile:'<path d="M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h6"/>',
    info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
    palette:'<path d="M12 3a9 9 0 1 0 0 18h1.6a2 2 0 0 0 1.3-3.4 1.2 1.2 0 0 1 .9-2h2a3 3 0 0 0 3.2-3.2A9 9 0 0 0 12 3Z"/><path d="M7.5 10.5h.01m3-3h.01m4 0h.01m3 3h.01" stroke-width="2.4"/>',
    type:'<path d="M4 7h16M12 7v12m-3 0h6M4 7v3m16-3v3"/>',
    language:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/>',
    tune:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="1.5" fill="white"/><circle cx="15" cy="12" r="1.5" fill="white"/><circle cx="10" cy="18" r="1.5" fill="white"/>',
    search:'<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    searchSubmit:'<path d="m3 10 18-7-7 18-2.5-8.5Z"/>',
    camera:'<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="3"/>',
    refresh:'<path d="M20 10a8 8 0 1 0-2 8m2-14v6h-6"/>',
    photoMore:'<path d="M5 12h.1M12 12h.1M19 12h.1" stroke-width="3"/>',
    shopHome:'<path d="m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9"/>',
    shopCart:'<path d="M2.5 4h2l2.2 10h11.8l2.2-7H5.3"/><circle cx="8" cy="19" r="1.3"/><circle cx="18" cy="19" r="1.3"/>',
    shopReceipt:'<path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3zM8.5 8h7m-7 4h7m-7 4h4"/>',
    storefront:'<path d="M4 10v10h16V10M3 10l2-6h14l2 6M3 10c0 3 4 3 4.5 0 .5 3 4 3 4.5 0 .5 3 4 3 4.5 0 .5 3 4.5 3 4.5 0M10 20v-5h4v5"/>',
    messages:'<path d="M20 11a8 8 0 0 1-8 8h-2l-5 2 1-4a8 8 0 1 1 14-6z"/>',
    momentHeart:'<path d="M20.6 8.9c0 4.2-8.6 9.7-8.6 9.7S3.4 13.1 3.4 8.9a4.4 4.4 0 0 1 8.6-1.3 4.4 4.4 0 0 1 8.6 1.3Z"/>',
    momentMore:'<circle cx="8" cy="12" r="1" fill="currentColor"/><circle cx="16" cy="12" r="1" fill="currentColor"/>',
    contacts:'<path d="M3 3h18v18H3zm3 14c0-4 8-4 8 0m3-9h2m-2 4h2"/><circle cx="10" cy="9" r="2"/>',
    feed:'<circle cx="12" cy="12" r="9"/><path d="m15 9-2 4-4 2 2-4z"/>',
    me:'<circle cx="12" cy="8" r="4"/><path d="M4 21c0-8 16-8 16 0"/>',
    extraPhone:'<path fill="currentColor" stroke="none" d="M6.6 3h2.1l1.2 4.7-2.2 2a14 14 0 0 0 6.6 6.6l2-2.2 4.7 1.2v2.1c0 2-1.5 3.5-3.4 3.5C9.6 20.9 3.1 14.4 3.1 6.4 3.1 4.5 4.6 3 6.6 3Z"/>',
    extraGift:'<path d="M4 10h16v11H4zM3 6h18v4H3zM12 6v15m0-15C8 6 6 5 7 3c1-2 4 0 5 3Zm0 0c4 0 6-1 5-3-1-2-4 0-5 3Z"/>',
    forumEmoji:'<circle cx="12" cy="12" r="9"/><path d="M8 14a4 4 0 0 0 8 0M9 9h.01m6 0h.01"/>',
    forumMail:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>',
    forumRepost:'<path d="m2 7 4-4 4 4M6 3v13a2 2 0 0 0 2 2h5m9-1-4 4-4-4m4 4V8a2 2 0 0 0-2-2h-5"/>',
    forumViews:'<path d="M4 4v16h16M9 16v-4m5 4V7m5 9v-6"/>',
    forumShare:'<path d="M12 15V3m-4 4 4-4 4 4M5 12v8h14v-8"/>',
    forumPoll:'<path d="m3 6 2 2 3-4m-5 9 2 2 3-4m4-5h9m-9 7h9m-9 6h9"/>',
    forumCheck:'<path d="m5 12 4 4 10-9"/>',
    forumLocation:'<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
    forumMention:'<circle cx="12" cy="12" r="3.5"/><path d="M15.5 8.5v5.7a2 2 0 0 0 3.6 1.2A8 8 0 1 0 16 19"/>',
    forumClose:'<path d="m6 6 12 12M18 6 6 18"/>',
    extraHeartOutline:'<path d="M12 20.5 4.3 13C-.4 8.3 6 2 12 7.5 18 2 24.4 8.3 19.7 13Z"/>',
    extraDelete:'<path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7"/>',
    extraDownload:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
    extraCalendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4m8-4v4m-7 8h6m-3-3v6"/>',
    reelShare:'<path fill="currentColor" stroke="none" d="M22 10 13 2v5C7 7 3 11 2 20c3-4 6-6 11-6v5z"/>',
    reelBookmark:'<path d="M6 3h12v18l-6-4-6 4z"/>',
    reelUp:'<path d="M12 20V4m-7 7 7-7 7 7"/>',
    reelDown:'<path d="M12 4v16m-7-7 7 7 7-7"/>',
    reelSound:'<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12"/>',
    extraHeart:'<path fill="currentColor" stroke="none" d="M12 21 3.8 12.8C-1.4 7.5 6.2.9 12 6.5c5.8-5.6 13.4 1 8.2 6.3Z"/>',
    extraGame:'<path d="M7.3 7h9.4a4 4 0 0 1 3.8 3l1.2 4.8a2.5 2.5 0 0 1-4 2.6L15 15H9l-2.7 2.4a2.5 2.5 0 0 1-4-2.6L3.5 10a4 4 0 0 1 3.8-3ZM8 9.5v4m-2-2h4m5.5-.7h.1m2.4 2h.1"/>',
    extraPin:'<path d="M12 22c-2-3.2-8-8.5-8-12a8 8 0 1 1 16 0c0 3.5-6 8.8-8 12Z"/><circle cx="12" cy="10" r="2.5" fill="currentColor"/>',
    extraFolder:'<path fill="currentColor" stroke="none" d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/>',
    image:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m4 17 6-5 4 4 3-3 4 4"/><circle cx="8" cy="8" r="1"/>'
  };
  return '<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+paths[key]+'</svg>';
}
const uuid=()=>globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);

function voiceAddressText(zh,en){return systemLocale()==='en'?en:zh;}

  return {voiceAddressText,apps,extras,colors,optionGroups,permissionNames,systemLanguages,systemLocale,
    standardFontSize,systemFontSize,systemEnglish,systemText,localizeUI,syncLanguage,
    showTemporaryDialog,view,dock,esc,pic,name,cachedPictures,avatar,button,backIcon,heading,
    headingAction,infoBubble,menuKey,roleMenu,localDay,sampleLocalTime,peekClock,paintClock,
    archiveClock,accountWork,accountMode,field,downloadBlob,uiIcon,uuid};
}

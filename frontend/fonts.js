// Older saves stored one key for a Chinese/English pair.
function phoneEnglishFont(settings){
  switch(settings.englishFont){
    case 'roboto':case 'orbitron':case 'robotomono':case 'manrope':return settings.englishFont;
  }
  switch(settings.systemFont){
    case 'qingke':return 'orbitron';
    case 'smiley':return 'robotomono';
    case 'manrope':return 'manrope';
    default:return 'roboto';
  }
}
function createPhoneFonts(getSettings,heading,systemText) {
  const chinese={xihei:'霞鹜新晰黑',qingke:'站酷庆科黄油体',smiley:'得意黑',sans:'系统黑体'};
  const english={roboto:'Roboto',orbitron:'Orbitron',robotomono:'Roboto Mono',manrope:'Manrope'};
  function chineseFont(){
    const key=getSettings().systemFont;
    if(key==='manrope')return 'sans';
    return Object.hasOwn(chinese,key)?key:'xihei';
  }
  function applySystemFont(){
    document.documentElement.dataset.systemFont=chineseFont();
    document.documentElement.dataset.englishFont=phoneEnglishFont(getSettings());
  }
  function fontFamilyLabel(){
    return systemText(chinese[chineseFont()])+' / '+english[phoneEnglishFont(getSettings())];
  }
  function chooseFont(button){
    const {systemFontChoice,englishFontChoice}=button.dataset;
    const settings=getSettings();
    if(Object.hasOwn(chinese,systemFontChoice)){
      settings.englishFont=phoneEnglishFont(settings);
      settings.systemFont=systemFontChoice;
      return '[data-system-font-choice="'+systemFontChoice+'"]';
    }
    if(Object.hasOwn(english,englishFontChoice)){
      settings.englishFont=englishFontChoice;
      return '[data-english-font-choice="'+englishFontChoice+'"]';
    }
  }
  function picker(title,choices,attribute,current){
    return '<section class="settings-group"><h2 class="section-label settings-section-title">'+title+'</h2>'+
      '<div class="glass settings-list font-family-picker">'+Object.entries(choices).map(([key,label])=>
        '<button type="button" class="settings-item" data-'+attribute+'-font-choice="'+key+'" aria-pressed="'+(key===current)+'">'+
        '<span class="settings-item-label"><span>'+label+'</span></span>'+
        (key===current?'<span class="row-badge">当前字体</span>':'')+'</button>'
      ).join('')+'</div></section>';
  }
  function fontFamilySettings(){
    return heading('系统字体')+picker('中文字体',chinese,'system',chineseFont())+
      picker('英文与数字',english,'english',phoneEnglishFont(getSettings()));
  }
  return {chooseFont,applySystemFont,fontFamilyLabel,fontFamilySettings};
}

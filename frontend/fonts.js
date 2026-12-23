function createPhoneFonts(getSettings,heading) {
  const systemFonts={
    xihei:{label:'01 · 霞鹜新晰黑 / Roboto'},
    qingke:{label:'02 · 站酷庆科黄油体 / Orbitron'},
    smiley:{label:'03 · 得意黑 / Roboto Mono'}
  };
  function currentSystemFont(){
    return Object.hasOwn(systemFonts,getSettings().systemFont)?getSettings().systemFont:'xihei';
  }
  function applySystemFont(){
    document.documentElement.dataset.systemFont=currentSystemFont();
  }
  function fontFamilySettings(){
    const current=currentSystemFont();
    return heading('系统字体')+'<div class="glass settings-list font-family-picker">'+Object.entries(systemFonts).map(([key,{label}])=>
      '<button type="button" class="settings-item" data-system-font-choice="'+key+'" aria-pressed="'+(key===current)+'">'+
      '<span class="settings-item-label"><span>'+label+'</span></span>'+
      (key===current?'<span class="row-badge">当前字体</span>':'')+'</button>'
    ).join('')+'</div>';
  }
  return {systemFonts,currentSystemFont,applySystemFont,fontFamilySettings};
}

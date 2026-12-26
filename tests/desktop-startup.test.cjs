const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const test=require('node:test');
const {runInNewContext}=require('node:vm');

test('one desktop preview selects its author once, and an empty board never needs a role lookup',()=>{
  const html=readFileSync(require.resolve('../小手机.html'),'utf8');
  const source=html.slice(html.indexOf('function desktopNotePreview()'),html.indexOf('let desktopPlanBusy'));
  let id='a',lookups=0;
  const state={};
  const preview=runInNewContext(source+'\ndesktopNotePreview',{state,esc:String,gardenText:zh=>zh,
    desktopChar(){lookups++;return {id};}});
  assert.match(preview(),/暂时没有留言/);
  assert.equal(lookups,0);
  const notes=Array.from({length:28},()=>({roleId:'b',text:'Other',author:'B'}));
  state.desktopNotes=Object.freeze([...notes,{roleId:'a',text:'First',author:'A'},{roleId:'a',text:'Older',author:'A'}]);
  assert.match(preview(),/>First<\/p>.*— A/);
  assert.equal(lookups,1);
  id='b';
  assert.match(preview(),/>Other<\/p>.*— B/);
  assert.equal(lookups,2);
  id='c';
  assert.match(preview(),/暂时没有留言/);
  assert.equal(lookups,3);
});

test('Chinese startup skips English initialization but invitation wording and later language switches still work',()=>{
  const source=readFileSync(require.resolve('../frontend/localization.js'),'utf8');
  let dictionaries=0,observers=0,locale='zh-CN';
  class Dictionary extends Map {
    constructor(entries){super(entries);dictionaries++;}
  }
  class Observer {
    constructor(){observers++;}
    disconnect(){}
    observe(){}
  }
  const create=runInNewContext(source+'\ncreatePhoneLocalization',{Map:Dictionary,MutationObserver:Observer,
    Node:{ELEMENT_NODE:1,TEXT_NODE:3},document:{body:{nodeType:11}}});
  const {systemText,systemEnglish,syncLanguage}=create(()=>locale);
  syncLanguage();
  assert.equal(systemText('消息'),'消息');
  assert.deepEqual([dictionaries,observers],[0,0]);
  assert.equal(systemEnglish.get('安静地散步'),'Go for a quiet walk');
  assert.deepEqual([dictionaries,observers],[1,0]);
  for(const next of ['en','zh-CN','en']){
    locale=next;
    syncLanguage();
    assert.equal(systemText('消息'),locale==='en'?'Messages':'消息');
  }
  assert.deepEqual([dictionaries,observers],[1,1]);
});

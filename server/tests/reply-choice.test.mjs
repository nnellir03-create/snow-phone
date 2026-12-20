import test from 'node:test';
import assert from 'node:assert/strict';
import {chatMediaKinds} from '../dist/core/private-chat.js';
test('PRIVATE voice choice follows access, clear objections and clause boundaries',()=>{
  const available=(text,kinds='voice,image')=>chatMediaKinds(kinds,text).has('voice');
  for(const text of ['我特别想听你的声音','别打字，给我发语音吧','我想听你说晚安。','最近想听歌','我想你了','I would love to hear your voice.']){
    assert.equal(available(text),true,text);
    assert.equal(available(text,'image'),false);
  }
  for(const text of ['请不要发语音','别再录音了','请只打字','不方便听语音','打字就好','Please do not send a voice message','No audio','Text only please.']){
    assert.equal(available(text),false,text);
  }
  assert.equal(chatMediaKinds(undefined,'我想听听你说话').size,0);
});

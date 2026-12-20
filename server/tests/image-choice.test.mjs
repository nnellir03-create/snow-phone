import test from 'node:test';
import assert from 'node:assert/strict';
import {chatMediaKinds,safeSceneDescription} from '../dist/core/private-chat.js';
test('PRIVATE image choice respects objections and keeps descriptions separate from private source data',()=>{
  const enabled=text=>chatMediaKinds('voice,image',text).has('image');
  for(const text of ['我特别想看看窗边的花','别打字，发张图吧','I would love to see it','我想你了'])assert.ok(enabled(text));
  for(const text of ['不要发图','别再发照片了','不用画图','只用文字','No photos please','Do not send a picture','Text only'])assert.ok(!enabled(text),text);
  assert.equal(chatMediaKinds('voice','窗边那盆花呢').has('image'),false);
  for(const s of ['user@example.invalid','https://example.invalid/p.jpg','data:image/jpeg;base64,x','password is secret','我的手机号是12345678901','User: hello\nAssistant: bye']){
    assert.equal(safeSceneDescription(s),false,s);
  }
  assert.ok(safeSceneDescription('A tiny, yellow bird perched on a dark branch.'));
});

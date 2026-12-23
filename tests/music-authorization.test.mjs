import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const phone=fs.readFileSync(new URL('../小手机.html',import.meta.url),'utf8');
test('shared playback context and handler bind after pending memory work',()=>{
 const snapshot=phone.indexOf("const playback=restricted||job.listening&&!job.listening.choices.includes('manage')?undefined:sharedPlaybackContext(id)");
 const bind=phone.indexOf('const handlers=',snapshot);
 const memory=phone.indexOf('await memoryPreview.binding(id,Boolean(message.musicShare))');
 assert.ok(memory>0&&snapshot>memory&&bind>snapshot);
 assert.doesNotMatch(phone.slice(snapshot,bind),/\bawait\b/);
});
test('delayed music source cannot start after authorization expires',async()=>{
 let allowed=true,played=false;
 const ctx=vm.createContext({musicInviteRole:'a',musicTracks:()=>[{}, {originalId:'123'}],state:{},musicIndex:0,
   hasForegroundTools:()=>false,musicRequest:0,musicAudio:null,musicStatus:'',page:'chat',stopMusic(){},musicModes:[{}],musicMode:0,
   neteaseQueue:[{}],applyNeteaseLyrics(){},updateMusicStatus(){},musicAPI:async()=>{allowed=false;return {url:'fixture'};},
   Audio:class {addEventListener(){}play(){played=true;}},updateMusic(){},appToolText:x=>x});
 vm.runInContext(phone.slice(phone.indexOf('async function applySharedMusic('),phone.indexOf('function updateMusicStatus(){')),ctx);
 await assert.rejects(ctx.applySharedMusic('a',{action:'next'},new AbortController().signal,()=>{if(!allowed)throw Error('expired');}),/expired/);
 assert.equal(played,false);
});

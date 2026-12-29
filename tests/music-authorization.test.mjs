import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
const source=file=>fs.readFileSync(new URL('../frontend/'+file+'.js',import.meta.url),'utf8');
test('shared playback context and handler bind after pending memory work',()=>{
 const createReply=vm.runInNewContext(source('private-reply')+'\ncreatePrivateReply');
 const phone=createReply({}).replyToPrivateMessage.toString();
 const snapshot=phone.indexOf("const playback=restricted||job.listening&&!job.listening.choices.includes('manage')?undefined:sharedPlaybackContext(id)");
 const bind=phone.indexOf('const handlers=',snapshot);
 const memory=phone.indexOf('await memoryPreview.binding(id,Boolean(message.musicShare))');
 assert.ok(memory>0&&snapshot>memory&&bind>snapshot);
 assert.doesNotMatch(phone.slice(snapshot,bind),/\bawait\b/);
});
test('delayed music source cannot start after authorization expires',async()=>{
 let allowed=true,played=false;
 const createPlayer=vm.runInNewContext(source('player')+'\ncreatePlayer',{
   Audio:class {addEventListener(){}play(){played=true;}}
 });
 const player=createPlayer({
   route:{page:'chat'},view:{addEventListener(){},querySelector(){},querySelectorAll:()=>[]},
   musicAPI:async path=>{
     if(path.startsWith('lyrics?'))return {};
     assert.equal(path,'netease-audio?id=123');
     allowed=false;
     return {url:'fixture'};
   }
 },{musicViewApi:{musicApp:{showStatus(){}}}});
 player.musicInviteRole='a';
 player.neteaseQueue=[{}, {originalId:'123'}];
 const createListening=vm.runInNewContext(source('listening')+'\ncreateListening');
 const {applySharedMusic}=createListening({state:{},player,musicTracks:player.musicTracks,
   performMusicAction:player.performMusicAction,hasForegroundTools:()=>false,appToolText:x=>x});
 await assert.rejects(applySharedMusic('a',{action:'next'},new AbortController().signal,()=>{if(!allowed)throw Error('expired');}),/expired/);
 assert.equal(played,false);
 assert.equal(player.musicAudio,null);
});

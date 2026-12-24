import {oncePhoneDialog} from '../../tests/phone-dialogs.cjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {chromium} from 'playwright';

const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
test('account listening tools use strict song inputs and explicit results',async()=>{
  assert.ok(html.includes('function registerMusicChatTools('),'account listening tools are not registered');
  const {musicChatTools}=await import('../dist/core/music-chat-tools.js');
  const byName=new Map(musicChatTools.map(tool=>[tool.name,tool]));
  assert.equal(byName.size,5);
  for(const [name,args] of Object.entries({listen_invite:{title:'合成歌',artist:'合成歌手'},song_share:{},song_like:{},
    song_comment:{text:'喜欢这首歌'},share_music_comment:{commentId:'1',reflection:'合成感想'}})){
    const tool=byName.get(name);
    assert.equal(tool.permission,'music.control');
    assert.equal(tool.pack,'music');
    assert.ok(tool.input.safeParse(args).success);
    assert.ok(!tool.input.safeParse({...args,roleId:'other'}).success);
    assert.ok(tool.output.safeParse({status:'unavailable'}).success);
  }
  assert.ok(!byName.get('listen_invite').input.safeParse({title:'https://example.org'}).success);
  assert.ok(!byName.get('share_music_comment').input.safeParse({commentId:'5',reflection:'invalid'}).success);
  assert.ok(!byName.get('song_comment').input.safeParse({text:'x'.repeat(401)}).success);
});

test('the browser stages a single listening card, checks the active track and verifies real likes after consent',async t=>{
  const browser=await chromium.launch();
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const source=(first,next)=>{
    const from=html.indexOf(first),to=html.indexOf(next,from);
    assert.ok(from>=0&&to>from);
    return html.slice(from,to);
  };
  // Synthetic playback, a local catalog and an in-memory account. No external requests.
  await page.addScriptTag({content:readFileSync(new URL('../../frontend/dialogs.js',import.meta.url),'utf8')});
  await page.addScriptTag({content:`(()=>{
    const phoneDialogs=globalThis.SnowPhoneDialogs;
    const char={id:'a',name:'Synthetic'},role=()=>char,name=char=>char.name,voiceAddressText=(_,en)=>en;
    const track={title:'Sample',artist:'Test',originalId:'8'},musicCardSong=track=>({...track});
    const musicApp={invalidateLikes(){}},chatJobs=new Map(),likeUpdates=new Set(),state={messages:[]};
    let likedSongs,writes=0,checks=0,liked=false;
    const hasMusicJudgment=()=>false;
    const commitAppToolFields=async(data,guard)=>{guard();await guard.permit();guard();Object.assign(state,data);};
    const musicAPI=async(path,write)=>{
      if(path==='likes')return {ids:liked?['8']:[]};
      if(!write||path!=='like?id=8&liked=true')throw Error('unexpected request');
      writes++;liked=true;return {liked:true};
    };
    ${source('async function likeSharedSong(','async function acceptListeningCard(')}
    ${source('async function saveMusicShare(','async function getNeteaseSong(')}
    globalThis.runMusic=async(tool,args,invalid=false)=>{
      const actions=new Map(),signal=new AbortController().signal;
      const check=()=>{if(invalid)throw Error('track_changed');};
      const listening={choices:['invite','like','share','comment','manage'],track,check,
        choose:async args=>{check();return {...track,title:args.title};},permit:async()=>check()};
      const guard=()=>signal.throwIfAborted();guard.permit=async()=>{checks++};
      const job={message:{turnId:'turn'},notices:[],listening,musicOffer:{key:'quote',id:'a',current:()=>true,listening,
        offer:{songId:'8',title:track.title,comments:[{id:'1',text:'original'}]}}};
      chatJobs.set(char.id,job);
      registerMusicChatTools(actions,char.id,'turn',listening);
      const invoke=()=>actions.get(tool)[1](args,signal,guard);
      const receipt=await invoke(),duplicate=await invoke(),replies=[{}];
      job.actions=[{tool,outcome:'pending'}];
      attachListeningChoice(replies,job);
      if(job.musicQuoteChoice)await saveMusicShare(job.musicOffer,job.musicQuoteChoice);
      return {outcome:job.actions[0].outcome,receipt,duplicate,writes,checks,reply:replies[0],messages:state.messages};
    };
  })()`});
  const run=(tool,args={},invalid=false)=>page.evaluate(params=>globalThis.runMusic(...params),[tool,args,invalid]);
  const invite=await run('listen_invite',{title:'Sample'});
  assert.equal(invite.receipt.status,'pending_delivery');
  assert.equal(invite.reply.listenInvite.title,'Sample');
  assert.equal(invite.outcome,'saved');
  assert.equal(invite.duplicate.status,'unavailable');
  assert.ok(invite.checks>0);
  assert.equal((await run('song_share')).reply.musicShare.song.originalId,'8');
  assert.equal((await run('song_comment',{text:'合成乐评'})).reply.songComment.text,'合成乐评');
  await assert.rejects(run('song_share',{},true),/track_changed/);
  const quote=await run('share_music_comment',{commentId:'1',reflection:'合成文字'});
  assert.equal(quote.messages.length,1);
  assert.equal(quote.messages[0].musicQuote.text,'original');
  assert.equal(quote.messages[0].text,'合成文字');
  assert.equal((await run('share_music_comment',{commentId:'2',reflection:'invalid'})).receipt.status,'unavailable');
  await oncePhoneDialog(page,dialog=>dialog.dismiss());
  const declined=await run('song_like');
  assert.equal(declined.receipt.status,'declined');
  assert.equal(declined.writes,0);
  await oncePhoneDialog(page,dialog=>dialog.accept());
  const liked=await run('song_like');
  assert.equal(liked.receipt.status,'ok');
  assert.equal(liked.duplicate.status,'unavailable');
  assert.equal(liked.writes,1);
  await oncePhoneDialog(page,dialog=>dialog.accept());
  assert.equal((await run('song_like')).writes,1);
});

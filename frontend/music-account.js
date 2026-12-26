function createMusicAccount({systemLocale,systemText,musicLibraryApi,remoteMusic,musicAPI,musicApp}){
function setupNeteaseAccount(dialog){
  const qr=dialog.querySelector('[data-music-qr]');
  const login=dialog.querySelector('[data-qr-login]');
  const logout=dialog.querySelector('[data-qr-logout]');
  if(!qr||!login||!logout)return;
  let pollTimer;
  function showStatus(loggedIn){
    dialog.closest('.stage').querySelector('h1').textContent=systemText(loggedIn?'网易云账号':'登录网易云');
    dialog.querySelector('[data-qr-heading]').textContent=systemText(loggedIn?'已登录网易云':'扫码登录');
    dialog.querySelector('.profile-note').hidden=!loggedIn;
    dialog.querySelector('[data-open-library]').hidden=!loggedIn;
    login.hidden=loggedIn;
    login.disabled=false;
    login.textContent='网易云扫码登录';
    logout.hidden=!loggedIn;
    logout.disabled=false;
    qr.textContent=systemText(loggedIn?'可在音乐库查看创建和收藏的歌单。':'未登录网易云。');
  }
  musicAPI('account/status').then(({loggedIn})=>{
    if(!dialog.isConnected)return;
    musicApp.session(loggedIn);
    if(musicApp.expired())loggedIn=false;
    showStatus(loggedIn);
    if(!loggedIn)login.click();
  }).catch(error=>{
    if(!dialog.isConnected)return;
    showStatus(false);
    qr.textContent=error.message;
  });
  logout.addEventListener('click',async ()=>{
    logout.disabled=true;
    musicLibraryApi.likedSongs=undefined;
    try{
      await musicAPI('account/logout',true);
      musicApp.session(false,true);
      if(dialog.isConnected)showStatus(false);
    }catch(error){
      if(dialog.isConnected){qr.textContent=error.message;logout.disabled=false;}
    }
  });
  let disposeChallenge;
  login.addEventListener('click',async ()=>{
    login.disabled=true;
    qr.textContent='正在获取二维码…';
    try{
      const { id,image }=await musicAPI('qr/new',true);
      if(!dialog.isConnected)return;
      const img=document.createElement('img');
      img.src=image;
      img.alt='网易云音乐登录二维码';
      img.style.cssText='display:block;max-width:100%;margin:8px auto';
      const message=document.createElement('p');
      message.textContent='请用网易云音乐 App 扫码。';
      const download=document.createElement('a');
      download.className='soft';
      download.href=image;
      download.download='netease-login.gif';
      download.textContent=systemLocale()==='en'?'Save QR code':'保存二维码';
      qr.replaceChildren(message,img,download);
      let failures=0;
      const poll=async verification=>{
        try{
          const endpoint=verification?'qr/verify':'qr/check';
          const { code }=await musicAPI(endpoint+'?id='+encodeURIComponent(id),true,verification);
          if(!dialog.isConnected){if(code===803)musicApp.session(true,true);return;}
          failures=0;
          if(code===803||code===800||code===8830){
            if(code===803){
              showStatus(true);
              musicApp.session(true,true);
              return;
            }
            qr.textContent=code===8830?'网易云要求进一步验证，请在网易云 App 或官网完成后重新扫码。':'二维码已过期，请重新扫码。';
            login.textContent='获取新二维码';
            login.disabled=false;
            return;
          }
          if(code===8821){
            offerChallenge(verification?'网易云仍要求安全验证，请重新开始验证。':'网易云要求额外安全验证。完成后会继续这次扫码登录。');
            return;
          }
          qr.replaceChildren(message,img,download);
          message.textContent=code===802?'已扫码，请在网易云音乐 App 上确认。':'请用网易云音乐 App 扫码。';
          pollTimer=setTimeout(poll,2000);
        }catch(error){
          if(!dialog.isConnected)return;
          if(verification){offerChallenge(error.message);return;}
          if(error.retryable!==false&&++failures<=3){
            message.textContent='确认请求暂时中断，正在重试…';
            pollTimer=setTimeout(poll,2500);
            return;
          }
          message.textContent=error.message;
          login.textContent='获取新二维码';
          login.disabled=false;
        }
      };
      function offerChallenge(label){
        message.textContent=label;
        const button=document.createElement('button');
        button.type='button';
        button.className='soft';
        button.textContent='开始安全验证';
        qr.replaceChildren(message,button);
        button.addEventListener('click',()=>{
          const frame=document.createElement('iframe');
          frame.title='网易安全验证';
          const isolated=remoteMusic()&&SnowPhoneModelClient.musicChallengeOrigin;
          const nonce=isolated?crypto.randomUUID():'';
          frame.referrerPolicy='no-referrer';
          frame.setAttribute('sandbox',remoteMusic()&&!isolated?'allow-scripts':'allow-scripts allow-same-origin');
          const challengeOrigin=isolated?isolated:remoteMusic()?'null':location.protocol==='https:'?'https://'+location.hostname+':8443':'http://localhost:'+location.port;
          const verificationPath=location.origin==='https://private.snowphone.app'?'/private-challenge.html#':'/challenge.html#';
          frame.src=isolated?isolated+verificationPath+nonce:remoteMusic()?'/api/v1/b2/music/qr/challenge':challengeOrigin+'/api/music/qr/challenge';
          frame.style.cssText='display:block;width:100%;height:350px;border:0';
          const close=document.createElement('button');
          close.type='button';
          close.className='soft';
          close.textContent='关闭验证';
          const receive=event=>{
            if((isolated&&event.data?.nonce!==nonce)||event.source!==frame.contentWindow||event.origin!==challengeOrigin||event.data?.source!=='snow-phone-netease-challenge')return;
            if(event.data.ready){clearTimeout(frameTimer);return;}
            if(event.data.closed){disposeChallenge();offerChallenge(label);return;}
            if(event.data.failed){
              const reasons={script:'网易验证脚本加载失败',missing:'网易验证脚本缺少接口',timeout:'网易验证初始化超时',init:'网易验证初始化失败',runtime:'网易验证组件运行失败'};
              const code=/^[a-zA-Z0-9_-]{1,32}$/.test(event.data.code||'')?'（'+event.data.code+'）':'';
              disposeChallenge();
              offerChallenge((reasons[event.data.reason]||'网易验证无法启动')+code+'，请重试。');
              return;
            }
            if(typeof event.data.proof!=='string'||!event.data.proof)return;
            disposeChallenge();
            message.textContent='正在提交网易安全验证…';
            qr.replaceChildren(message);
            poll({proof:event.data.proof,deviceToken:event.data.deviceToken});
          };
          const frameTimer=setTimeout(()=>{
            disposeChallenge?.();
            offerChallenge('未能连接本地网易验证页面，请重试。');
          },7000);
          disposeChallenge=()=>{clearTimeout(frameTimer);window.removeEventListener('message',receive);frame.remove();disposeChallenge=undefined;};
          close.addEventListener('click',()=>{disposeChallenge?.();offerChallenge(label);});
          window.addEventListener('message',receive);
          qr.replaceChildren(message,frame,close);
        });
      }
      pollTimer=setTimeout(poll,2000);
    }catch(error){
      if(!dialog.isConnected)return;
      qr.textContent=error.message;
      login.disabled=false;
    }
  });
  return ()=>{clearTimeout(pollTimer);disposeChallenge?.();};
}

  return {setupNeteaseAccount};
}

// A single garden owns its mix. Scene redraws replace the panel, never the audio graph.
function createDreamAudio(){
  const files={music:'frontend/garden/moonlight.mp3',effects:'frontend/garden/touches.mp3'};
  const clips=['drop','water','dust','prune','jelly','paper','glow'];
  const settings={music:true,effects:true},buffers={},voices=new Map();
  let panel,context,music,running=false,away=false,round=0,nextDrop=0;

  async function decode(url){
    let bytes;
    if(url.startsWith('data:')){
      // The standalone preview embeds both files and disallows network requests.
      const encoded=atob(url.slice(url.indexOf(',')+1));
      const data=new Uint8Array(encoded.length);
      for(let i=0;i<data.length;i++)data[i]=encoded.charCodeAt(i);
      bytes=data.buffer;
    }else{
      const response=await fetch(url);
      if(!response.ok)throw Error('Garden audio unavailable');
      bytes=await response.arrayBuffer();
    }
    return context.decodeAudioData(bytes);
  }
  function load(key){
    return buffers[key]??=decode(files[key]).catch(()=>{
      delete buffers[key]; // A later gesture can retry without interrupting the garden.
      return null;
    });
  }
  function voice(buffer,volume){
    const source=context.createBufferSource(),gain=context.createGain();
    source.buffer=buffer;
    gain.gain.value=volume;
    source.connect(gain).connect(context.destination);
    return {source,gain:gain.gain};
  }
  async function loop(){
    const buffer=await load('music');
    if(!buffer||!running||!settings.music||music)return;
    music=voice(buffer,.28);
    music.source.loop=true;
    music.source.start();
  }
  async function play(key){
    const index=clips.indexOf(key);
    if(index<0||!running||!settings.effects)return;
    if(key==='drop'){
      if(context.currentTime<nextDrop)return;
      nextDrop=context.currentTime+.32;
    }
    const ticket=round,buffer=await load('effects');
    if(!buffer||ticket!==round)return;
    const {source,gain}=voice(buffer,0),now=context.currentTime;
    // Make room for the latest gesture, even if earlier clips are in their silent tails.
    if(voices.size>=4){
      const [first,envelope]=voices.entries().next().value;
      envelope.cancelScheduledValues(now);
      envelope.setTargetAtTime(0,now,.006);
      first.stop(now+.03);
      voices.delete(first);
    }
    const level=key==='drop' ? .2 : .36;
    gain.linearRampToValueAtTime(level,now+.008);
    gain.setValueAtTime(level,now+1.85);
    gain.linearRampToValueAtTime(0,now+1.98);
    voices.set(source,gain);
    source.onended=()=>voices.delete(source);
    source.start(now,index*2,1.98);
  }
  function sync(){
    if(!context)return;
    const audible=Boolean(panel&&!away&&!document.hidden&&(settings.music||settings.effects));
    if(!audible||!settings.effects){
      round++;
      nextDrop=0;
      for(const source of voices.keys())source.stop();
      voices.clear();
    }
    // Suspend this context alone, keeping the loop position across visibility changes.
    if(audible!==running||audible&&context.state!=='running'){
      running=audible;
      void (running?context.resume():context.suspend()).catch(()=>{});
    }
    if(!settings.music&&music){
      music.source.stop();
      music=null;
    }
    if(running&&settings.music&&!music)void loop();
  }
  function activate(){
    if(!panel||away||document.hidden||!settings.music&&!settings.effects)return;
    try{context??=new (window.AudioContext||window.webkitAudioContext)();}
    catch{return;}
    sync();
    if(settings.effects)void load('effects');
  }
  function hide(){away=true;sync();}
  function show(){away=false;sync();}
  function mount(next){
    if(panel===next)return;
    for(const event of ['pointerdown','pointerup','keydown']){
      panel?.removeEventListener(event,activate,true);
      next?.addEventListener(event,activate,true);
    }
    if(next&&!panel){
      document.addEventListener('visibilitychange',sync);
      window.addEventListener('pagehide',hide);
      window.addEventListener('pageshow',show);
    }else if(!next&&panel){
      document.removeEventListener('visibilitychange',sync);
      window.removeEventListener('pagehide',hide);
      window.removeEventListener('pageshow',show);
      away=false;
    }
    panel=next;
    sync();
  }
  function toggle(key){
    if(!Object.hasOwn(settings,key))return false;
    settings[key]=!settings[key];
    if(context)sync();
    else activate();
    return settings[key];
  }
  return {mount,activate,play,toggle,enabled:key=>settings[key]===true};
}

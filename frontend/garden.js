function createGarden({state,plants,dream,systemLocale,localizeUI,view,esc,pic,name,cachedPictures,save,localDay,openedAt,
    requestGlobalText,textResponseLanguage,harvestSharedPlant,characterPersona,
    generateAppImage,couplePanel,render},linked){
const legacyPlants={
  lemon:['柠檬树','Lemon tree'],rose:['玫瑰','Rose'],begonia:['秋海棠','Begonia'],
  monstera:['龟背竹','Monstera'],lavender:['薰衣草','Lavender'],orchid:['蝴蝶兰','Moth orchid'],
  fern:['波士顿蕨','Boston fern'],jasmine:['茉莉','Jasmine'],gardenia:['栀子','Gardenia']
};
const gardenPlants={...legacyPlants,...plants.flowers};
const gardenJobs=new Set();
const gardenTasks={
  water:['浇水','Water the plant'],sun:['晒太阳','Give it sunlight'],
  dust:['擦灰尘','Dust the leaves'],prune:['修剪枝叶','Prune the plant']
};
const gardenTaskIds=Object.keys(gardenTasks);
const gardenHour=3600000, gardenCycle=3*gardenHour, gardenWindow=20*60000, gardenGoal=8;
const gardenNeeds=['water','sun','dust'];
function gardenRandom(key){
  let hash=2166136261;
  for(const letter of String(key))hash=Math.imul(hash^letter.charCodeAt(0),16777619);
  return hash>>>0;
}
function gardenNeed(plant){
  return gardenNeeds[gardenRandom(plant.started+'/'+plant.slot)%gardenNeeds.length];
}
function gardenStart(plant){
  return (plant.careEpoch??plant.started)+plant.slot*gardenCycle;
}
const gardenText=(zh,en)=>systemLocale()==='en'?en:zh;
function growGarden(garden,now){
  const plant=garden?.active;
  if(!plant||plant.health<20||plant.care>=gardenGoal)return false;
  let changed=false;
  if(plant.careEpoch===undefined){
    plant.careEpoch=now;
    plant.slot=0;
    plant.done='';
    delete plant.bonusSlot;
    changed=true;
  }
  while(plant.health>=20&&plant.care<gardenGoal){
    const start=gardenStart(plant);
    const age=now-start;
    if(age<0)break;
    const task=gardenNeed(plant);
    const charCareAt=start+gardenWindow/2;
    const charDay=localDay(new Date(charCareAt));
    const lastCharCare=(garden.careHistory||plant.careLog||[]).findLast(entry=>entry.who==='char');
    if(!plant.done&&now>=charCareAt&&new Date(charCareAt).getHours()>=9&&
      (!lastCharCare||localDay(new Date(lastCharCare.at))!==charDay)){
      tendGarden(garden,'char',task,charCareAt);
      const bonus=gardenDailyTasks(charCareAt).find(entry=>entry.task!==task&&plant.careSlots?.[entry.task]!==plant.slot);
      if(bonus&&plant.care<gardenGoal){
        plant.careSlots[bonus.task]=plant.slot;
        recordGardenCare(garden,'char',bonus.task,charCareAt);
      }
      changed=true;
    }
    if(!plant.done){
      const due=age<gardenWindow?0:Math.min(3,1+Math.floor((age-gardenWindow)/gardenHour));
      const paid=plant.missedLoss||0;
      if(due>paid){
        plant.health=Math.max(0,plant.health-(due-paid));
        plant.missedLoss=due;
        changed=true;
      }
    }
    if(age<gardenCycle||plant.health<20||plant.care>=gardenGoal)break;
    plant.slot++;
    plant.done='';
    plant.missedLoss=0;
    changed=true;
  }
  return changed;
}
function tendGarden(garden,who,task,at,message){
  const plant=garden.active;
  plant.done=who;
  plant.care++;
  plant.health=Math.min(100,plant.health+5);
  garden.cared??={};
  garden.cared[task]=true;
  recordGardenCare(garden,who,task,at);
  if(who==='char'){(plant.careSlots??={})[task]=plant.slot;plant.note={task,at,...(message&&{text:message})};}
}
function gardenArt(species,condition){
  return '<div class="garden-plant" data-species="'+species+'" data-condition="'+condition+'" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>';
}
function gardenCountdown(ms){
  const seconds=Math.max(0,Math.ceil(ms/1000));
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function gardenStamp(plant,now){
  return plant?[plant.slot,plant.done,plant.health,plant.care,plant.note?.text||'',now>=gardenStart(plant)+gardenWindow].join(':')+':'+localDay(new Date(now)):'empty:'+localDay(new Date(now));
}
function gardenDeadline(now){
  const midnight=new Date(now);
  midnight.setHours(24,0,0,0);
  return midnight.getTime();
}
function gardenDailyTasks(at){
  const day=localDay(new Date(at));
  const omitted=gardenRandom(day)%gardenTaskIds.length;
  return gardenTaskIds.filter((_,index)=>index!==omitted).map(task=>({task,goal:1+gardenRandom(day+task)%2}));
}
function readGardenTasks(garden,now){
  const today=localDay(new Date(now));
  if(garden.dream?.active&&!garden.active){
    const plant=garden.dream.active;
    if(plant.days.length>=plants.goal)return [];
    return [{task:'care',goal:1,completed:Number(!!plants.today(plant,today))}];
  }
  const recent=(garden.careHistory||garden.active?.careLog||[]).filter(entry=>localDay(new Date(entry.at))===today);
  return gardenDailyTasks(now).map(({task,goal})=>({
    task,goal,completed:Math.min(recent.filter(entry=>entry.task===task).length,goal)
  }));
}
function gardenDaily(garden,now){
  const tasks=readGardenTasks(garden,now).map(({task,goal,completed})=>
    '<li><span>'+gardenText(...gardenTasks[task])+'</span><strong>'+completed+' / '+goal+'</strong></li>').join('');
  const deadline=gardenDeadline(now);
  return '<div class="garden-task garden-daily"><div class="row"><b>'+gardenText('每日任务','Daily tasks')+'</b><small data-garden-countdown="'+deadline+'">'+gardenCountdown(deadline-now)+'</small></div><ul>'+tasks+'</ul></div>';
}
function recordGardenCare(garden,who,task,at){
  const plant=garden.active, record={who,task,at};
  const history=garden.careHistory??=[...(plant.careLog||[])];
  const daily=gardenDailyTasks(at).find(entry=>entry.task===task);
  const day=localDay(new Date(at));
  if(daily&&history.filter(entry=>entry.task===task&&localDay(new Date(entry.at))===day).length===daily.goal-1){
    plant.care=Math.min(gardenGoal,plant.care+1);
  }
  history.push(record);
  (plant.careLog??=[]).push(record);
}
function gardenPlant(garden){
  const plant=garden?.dream?.active;
  return garden?.active||(plant&&{species:plant.species,health:100,care:plant.days.length,careGoal:plants.goal});
}
// Project elapsed slots on a copy until the next live change or explicit care.
const openingGardens=new WeakMap();
function gardenView(garden){
  if(!garden?.active)return garden;
  if(!openingGardens.has(garden)){
    const copy=structuredClone(garden);
    openingGardens.set(garden,growGarden(copy,openedAt)?copy:garden);
  }
  return openingGardens.get(garden);
}
function gardenScreen(space,char,now=Date.now()){
  if(!space.garden?.active){
    const oldEntries=Object.entries(space.garden?.journal||{}).filter(([id])=>Object.hasOwn(legacyPlants,id));
    const old=oldEntries.map(([id,entry])=>'<details><summary>'+gardenText(...legacyPlants[id])+'</summary>'+
      '<div data-garden-output="'+id+'">'+gardenJournalOutput(id,entry,char)+'</div>'+
      '<form data-garden-journal="'+id+'"><textarea aria-label="'+gardenText('我的评语','My note')+'" name="comment" maxlength="400" data-keep-language>'+esc(entry.user||'')+'</textarea>'+
      '<button type="submit" class="soft">'+gardenText('保存评语','Save note')+'</button></form></details>').join('');
    const history=(space.garden?.careHistory||[]).slice(-12).reverse().map(row=>{
      const actor=row.who==='char'?esc(name(char)):gardenText('我','Me');
      const label=Object.hasOwn(gardenTasks,row.task)?gardenText(...gardenTasks[row.task]):gardenText('照料','Care');
      return '<li><time>'+esc(new Date(row.at).toLocaleDateString(systemLocale()))+'</time><span data-keep-language>'+
        actor+' · '+label+'</span></li>';
    });
    const previous=history.length?'<details data-old-care><summary>'+gardenText('最近的旧花照料记录','Recent care in your earlier garden')+
      '</summary><ul>'+history.join('')+'</ul></details>':'';
    return dream.screen(space,char,old+previous);
  }
  const garden=gardenView(space.garden)||{}, plant=gardenPlant(garden), species=plant?.species;
  const wilted=plant&&plant.health<20, ripe=plant&&plant.care>=gardenGoal;
  const words=pair=>gardenText(...pair);
  const task=plant&&gardenNeed(plant);
  const available=plant&&!wilted&&!ripe&&!plant.done;
  const careIcons={water:'💧',prune:'✂',sun:'☀',dust:'✧'};
  const care='<div class="garden-care-icons">'+Object.entries(careIcons).map(([id,icon])=>{
    const needed=available&&task===id;
    const label=words(gardenTasks[id]);
    return '<button type="button" data-garden-action="care" data-care-task="'+id+'" class="'+((id==='prune'||id==='dust')?'is-highlighted':'')+'" aria-label="'+label+'" title="'+label+'" '+(!plant||wilted||ripe||plant.careSlots?.[id]===plant.slot||(!needed&&id!=='prune'&&!gardenDailyTasks(now).some(entry=>entry.task===id))?'disabled':'')+'>'+icon+'</button>';
  }).join('')+'</div>';
  const action=ripe?'<button type="button" class="primary" data-garden-action="harvest">'+gardenText('收获并解锁图鉴','Harvest and unlock journal entry')+'</button>':
    wilted?'<button type="button" class="soft" data-garden-action="clear">'+gardenText('清理花盆','Clear the pot')+'</button>':'';
  const bag='<p>'+gardenText('旧图鉴会保留。下一株花只需照料七天，错过几天也不会枯萎。盛开后可以移到水池两岸。','Your earlier journal will stay available. The next flower blooms after seven care days. Missed days are fine. Move your blooms to the banks of the pool.')+'</p>';
  const entries=Object.entries(garden.journal||{}).filter(([id])=>Object.hasOwn(gardenPlants,id));
  const journal=entries.length?'<div class="saved-carousel" tabindex="0">'+entries.map(([id,entry],index)=>
    '<section class="garden-journal together-block" data-saved-slide '+(index?'hidden':'')+'><h3>'+words(gardenPlants[id])+'</h3>'+
    '<div data-garden-output="'+id+'">'+gardenJournalOutput(id,entry,char)+'</div>'+
    '<form data-garden-journal="'+id+'"><label>'+gardenText('我的评语','My note')+'<textarea name="comment" maxlength="400" rows="3" data-keep-language>'+esc(entry.user||'')+'</textarea></label><button class="soft">'+gardenText('保存评语','Save note')+'</button></form></section>').join('')+
    (entries.length>1?'<div class="saved-carousel-nav"><button type="button" class="soft" data-saved-step="-1" aria-label="'+gardenText('上一页','Previous')+'" disabled>‹</button><span data-saved-position>1 / '+entries.length+'</span><button type="button" class="soft" data-saved-step="1" aria-label="'+gardenText('下一页','Next')+'">›</button></div>':'')+'</div>':
    '<p>'+gardenText('收获后会在这里生成你的第一张图鉴。','Harvest a plant to start your journal.')+'</p>';
  return '<section class="garden" data-garden-screen data-stamp="'+gardenStamp(plant,now)+'"><div class="garden-toolbar"><button type="button" data-couple-panel="garden-bag">'+gardenText('梦境花园','Dream garden')+'</button>'+
    '<button type="button" data-couple-panel="garden-journal">'+gardenText('种植图鉴','Plant journal')+'</button></div>'+
    '<small>'+gardenText('这盆花收获或清理后，将开启梦境花园。','The dream garden opens after harvesting or clearing this pot.')+'</small>'+
    '<div class="garden-stage">'+care+'<div class="garden-specimen">'+(plant?'<button type="button" data-garden-action="touch" aria-label="'+gardenText('轻触盆栽','Touch the plant')+'">'+gardenArt(species,wilted?'wilted':ripe?'ripe':'growing')+'</button>':gardenArt('lemon','empty'))+
    '<b>'+ (species?words(gardenPlants[species]):gardenText('空花盆','Empty pot'))+'</b></div>'+
    (plant&&plant.health>=20&&plant.care<gardenGoal&&!plant.done?'<button type="button" class="soft" data-garden-action="char-care">'+gardenText('手动请 Char 照料','Ask Char manually')+'</button>':'')+
    (plant?.note?'<details class="garden-thought"><summary aria-label="'+gardenText('查看 Char 的便签','Read Char’s note')+'">💭</summary><aside class="garden-note"><b data-keep-language>'+esc(name(char))+'</b><div data-garden-note>'+gardenNoteOutput(plant.note)+'</div></aside></details>':'')+'</div>'+
    '<div class="garden-metrics"><div class="garden-metric">'+gardenText('健康值','Health')+'<strong data-garden-health>'+(plant?plant.health+' / 100':'—')+'</strong></div>'+
    '<div class="garden-metric">'+gardenText('成长进度','Growth')+'<strong>'+(plant?plant.care+' / '+gardenGoal:'—')+'</strong></div></div>'+
    action+gardenDaily(garden,now)+'</section><section class="garden-task garden-log"><b>'+gardenText('照顾记录','Care history')+'</b>'+((garden.careHistory||plant?.careLog||[]).length?'<ul>'+ (garden.careHistory||plant.careLog).slice(-12).reverse().map(entry=>'<li><span>'+words(gardenTasks[entry.task]||['照顾植物','Care for the plant'])+'</span><time>'+esc(new Date(entry.at).toLocaleTimeString(systemLocale(),{hour:'2-digit',minute:'2-digit',hour12:false}))+'</time><small class="garden-log-name" data-keep-language>'+(entry.who==='char'?esc(name(char)):gardenText('你','You'))+'</small></li>').join('')+'</ul>':'<small>'+gardenText('暂无照顾记录','No care history yet')+'</small>')+'</section>'+
    couplePanel('garden-bag',gardenText('梦境花园','Dream garden'),bag)+couplePanel('garden-journal',gardenText('种植图鉴','Plant journal'),journal);
}
function refreshGarden(now){
  const space=state.couples?.[state.togetherRoleId];
  if(!space)return;
  if(!space.garden?.active){dream.refreshDay(now);return;}
  const garden=gardenView(space.garden);
  if(growGarden(garden,now)){space.garden=garden;save();}
  const char=state.roles.find(role=>role.id===state.togetherRoleId);
  const panel=view.querySelector('[data-garden-screen]');
  if(!panel||!char)return;
  const plant=garden?.active;
  const stamp=gardenStamp(plant,now);
  for(const timer of panel.querySelectorAll('[data-garden-countdown]'))timer.textContent=gardenCountdown(Number(timer.dataset.gardenCountdown)-now);
  if(panel.dataset.stamp===stamp||view.querySelector('dialog[open]'))return;
  const body=panel.parentElement;
  const scroll=body.scrollTop,thoughtOpen=panel.querySelector('.garden-thought')?.open;
  body.innerHTML=cachedPictures(gardenScreen(space,char,now));
  const thought=body.querySelector('.garden-thought');
  if(thought&&thoughtOpen)thought.open=true;
  localizeUI(body);
  body.scrollTop=scroll;
}
function gardenAction(button){
  const space=state.couples?.[state.togetherRoleId];
  if(!space?.acceptedAt)return;
  const garden=space.garden=gardenView(space.garden)||{},now=Date.now();
  if(growGarden(garden,now))save();
  const plant=garden.active;
  const action=button.dataset.gardenAction, char=state.roles.find(role=>role.id===state.togetherRoleId);
  if(action==='touch'&&plant){touchGarden(button,plant,now);return;}
  if(button.dataset.gardenGenerate&&char){
    const entry=garden.journal?.[button.dataset.gardenGenerate];
    if(entry&&Object.hasOwn(legacyPlants,button.dataset.gardenGenerate))generateGardenEntry(char,button.dataset.gardenGenerate,entry);
    return;
  }
  if(plant&&action==='char-care'&&char&&plant.health>=20&&plant.care<gardenGoal&&!plant.done){
    tendGarden(garden,'char',gardenNeed(plant),now);
    save();render();
    const thought=view.querySelector('.garden-thought');if(thought)thought.open=true;
    return;
  }else if(plant&&action==='care'&&plant.health>=20&&plant.care<gardenGoal){
    const task=button.dataset.careTask;
    const slots=plant.careSlots??={};
    const needed=!plant.done&&task===gardenNeed(plant);
    if(!Object.hasOwn(gardenTasks,task)||slots[task]===plant.slot||
      (!needed&&task!=='prune'&&!gardenDailyTasks(now).some(entry=>entry.task===task)))return;
    slots[task]=plant.slot;
    if(needed)tendGarden(garden,'user',task,now);
    else recordGardenCare(garden,'user',task,now);
  }else if(plant&&button.dataset.gardenAction==='harvest'&&plant.care>=gardenGoal){
    const entry=harvestSharedPlant(garden);
    if(char)generateGardenEntry(char,plant.species,entry);
  }else if(plant&&button.dataset.gardenAction==='clear'&&plant.health<20){
    garden.careHistory??=[...(plant.careLog||[])];
    delete garden.active;
    garden.bagRefreshed=false;
  }else return;
  linked.togetherSpace.closeCouplePanel();
  save();render();
}
function gardenNoteOutput(note){
  return note.text?'<p data-keep-language>'+esc(note.text)+'</p>':
    '<p>'+gardenText('暂无留言','No note yet')+'</p>';
}
function gardenJournalOutput(id,entry,char){
  const image=pic(entry.image);
  return (image?'<img class="garden-journal-image" src="'+image+'" alt="'+esc(gardenText(...gardenPlants[id]))+'">':'')+
    '<p>'+gardenText('收获次数','Harvests')+' · '+entry.count+'</p>'+
    (typeof entry.charNote==='string'?'<p><b data-keep-language>'+esc(name(char))+'</b><br><span data-keep-language>'+esc(entry.charNote)+'</span></p>':'')+
    (!image||typeof entry.charNote!=='string'?'<button type="button" class="soft" data-garden-generate="'+id+'">'+gardenText('生成图片和评语','Generate image and note')+'</button>':'')+
    '<small role="status"></small>';
}
function updateGardenNote(note,message){
  if(state.couples?.[state.togetherRoleId]?.garden?.active?.note!==note)return;
  const output=view.querySelector('[data-garden-note]');
  if(!output)return;
  output.innerHTML=gardenNoteOutput(note);
  if(message){
    const status=document.createElement('p');
    status.setAttribute('role','status');
    status.textContent=message;
    output.append(status);
  }
}
async function gardenModelText(char,context){
  const text=await requestGlobalText('garden-note',{
    current:{text:'Write a note about the supplied garden record.'},history:[],
    persona:characterPersona(char),
    app:{gardenRecord:JSON.stringify(context),...textResponseLanguage()}
  },AbortSignal.timeout(30000),undefined,{role:char.id});
  if(typeof text!=='string'||!text.trim())throw Error(gardenText('文字模型没有返回正文。','The text model returned no text.'));
  return text.trim().slice(0,400);
}
async function writeGardenText(char,plant,note){
  if(gardenJobs.has(note)||note.text||note.requestedAt)return;
  note.requestedAt=Date.now();
  gardenJobs.add(note);
  updateGardenNote(note,gardenText('Char 正在写便签…','Char is writing…'));
  try{
    if(!await save())return;
    const task=gardenTasks[note.task]||['轻抚叶片','Stroke the leaves'];
    const text=await gardenModelText(char,{purpose:'Care note',species:gardenPlants[plant.species]?.[1],localSpecies:gardenPlants[plant.species]?.[0],health:plant.health,
      completedTask:task[1],completedAt:new Date(note.at).toISOString()});
    if(state.couples?.[char.id]?.garden?.active?.note!==note)return;
    note.text=text;
    save();updateGardenNote(note);
  }catch(error){updateGardenNote(note,error.message);}
  finally{gardenJobs.delete(note);}
}
async function generateGardenEntry(char,id,entry){
  if(gardenJobs.has(entry))return;
  gardenJobs.add(entry);
  const harvest=entry.harvest;
  const output=()=>state.togetherRoleId===char.id?view.querySelector('[data-garden-output="'+id+'"]'):null;
  const initial=output()?.querySelector('[role=status]');
  if(initial)initial.textContent=gardenText('正在生成…','Generating…');
  const errors=[];
  try{
    await Promise.all([
      (async()=>{
        if(typeof entry.charNote==='string')return;
        try{
          const note=await gardenModelText(char,{purpose:'Harvest journal comment',species:gardenPlants[id]?.[1],localSpecies:gardenPlants[id]?.[0],harvest:harvest||{count:entry.count}});
          if(entry.harvest===harvest)entry.charNote=note;
        }catch(error){errors.push(error.message);}
      })(),
      (async()=>{
        if(entry.image)return;
        try{
          entry.image=await generateAppImage('Square botanical journal photograph of one mature potted '+gardenPlants[id][1]+'. Entire stem, foliage and pot visible. Centered, natural soft light, light sage studio backdrop, no labels, no text.',AbortSignal.timeout(60000),'garden-image',undefined,{maxEdge:600});
        }catch{errors.push(gardenText('图片生成失败，请检查设置中的生图模型。','Image generation failed. Check the image model in Settings.'));}
      })()
    ]);
    save();
    const target=output();
    if(target&&state.couples?.[char.id]?.garden?.journal?.[id]===entry){
      target.innerHTML=cachedPictures(gardenJournalOutput(id,entry,char));
      target.querySelector('[role=status]').textContent=errors.join(' ');
    }
    if(entry.harvest!==harvest&&typeof entry.charNote!=='string'){
      gardenJobs.delete(entry);
      generateGardenEntry(char,id,entry);
    }
  }finally{if(entry.harvest===harvest)gardenJobs.delete(entry);}
}
function touchGarden(button,plant,now){
  const consecutive=now-(Number(button.dataset.lastTouch)||0)<650;
  const taps=consecutive?(Number(button.dataset.taps)||0)+1:1;
  button.dataset.lastTouch=now;
  button.dataset.taps=taps;
  const animate=state.settings.interfaceMotion!==false&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(animate)button.firstElementChild.animate([{transform:'scale(1)'},{transform:'scale(.92) rotate(-4deg)'},{transform:'scale(1)'}],{duration:240});
  if(taps<3)return;
  button.dataset.taps=0;
  for(let index=0;index<3;index++){
    const star=document.createElement('span');
    star.className='garden-star';
    star.textContent='✦';
    star.setAttribute('aria-hidden','true');
    star.style.left=(18+index*30)+'%';
    star.style.top=(16+index%2*27)+'%';
    button.append(star);
    if(animate)star.animate([{opacity:1,transform:'translateY(6px) scale(.75)'},{opacity:0,transform:'translateY(-28px) scale(1.2)'}],{duration:550}).onfinish=()=>star.remove();
    else setTimeout(()=>star.remove(),350);
  }
  if(plant.health<20||plant.health>=100||plant.bonusSlot===plant.slot||plant.care>=gardenGoal)return;
  plant.bonusSlot=plant.slot;
  plant.health=Math.min(100,plant.health+1+plant.slot%2);
  save();
  const panel=button.closest('[data-garden-screen]');
  panel.querySelector('[data-garden-health]').textContent=plant.health+' / 100';
  panel.dataset.stamp=gardenStamp(plant,now);
}
function submitJournal(e){
  if(e.target.dataset.gardenJournal){
    e.preventDefault();
    const entry=state.couples?.[state.togetherRoleId]?.garden?.journal?.[e.target.dataset.gardenJournal];
    if(entry){
      entry.user=e.target.elements.comment.value.trim();
      save();
      e.target.closest('dialog').close();
    }
    return;
  }
}

  return {gardenPlants,gardenJobs,gardenTasks,gardenWindow,gardenGoal,gardenNeed,
    gardenStart,gardenText,tendGarden,readGardenTasks,recordGardenCare,gardenPlant,
    gardenScreen,refreshGarden,gardenAction,submitJournal};
}

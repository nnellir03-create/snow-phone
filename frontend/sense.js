function createSense({phoneDialogs,state,systemLocale,systemText,route,view,esc,backIcon,save,localDay,
    habitWidgets,habitIds,habitsApi,habitRecord,habitButton,locationRequest,coreModelRequest,
    voiceAddressText}){
// Owner-only readings live in this page, never in the business archive or habit queue.
let senseData,senseFailure=false,senseFetched=0,sensePending,senseMounted=false;
function senseToday(at=Date.now()){
  return new Date(at+8*3600000).toISOString().slice(0,10);
}
function senseRows(group){
  const now=Date.now(),midnight=senseToday(now);
  return (senseData?.records?.[group]||[]).filter(row=>{
    const at=Date.parse(row.measuredAt);
    return at>now-86400000&&(group!=='activity'||senseToday(at)===midnight);
  });
}
function senseSteps(){
  return senseRows('activity').find(row=>row.source==='xiaomi'&&row.data.steps!=null)?.data.steps;
}
function senseTime(at){
  if(!at)return '—';
  const date=new Date(at);
  return (localDay(date)===localDay()?'':voiceAddressText('昨天 ','Yesterday '))+
    date.toLocaleTimeString(systemLocale(),{hour:'2-digit',minute:'2-digit',hour12:false});
}
function senseIcon(path,size=22){
  return '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24">'+path+'</svg>';
}
function senseHeader(settings=false){
  const tr=voiceAddressText,label=tr('功能设置','Settings');
  return '<div class="sense-head"><button data-action="back" aria-label="'+tr('返回','Back')+'">'+
    backIcon+'</button><b>'+(settings?label:tr('感知','Sense'))+'</b>'+
    (settings?'':'<button data-go="senseSettings" aria-label="'+label+'">'+
      senseIcon('<path d="m10 2-.7 2.5-2.1 1.2L4.7 5l-2.1 3.6L4.5 11v2l-1.9 2.4L4.7 19l2.5-.7 2.1 1.2L10 22h4l.7-2.5 2.1-1.2 2.5.7 2.1-3.6-1.9-2.4v-2l1.9-2.4L19.3 5l-2.5.7-2.1-1.2L14 2Z"/><circle cx="12" cy="12" r="3.6"/>')+'</button>')+'</div>';
}
function senseHabit(id){
  const tr=voiceAddressText,widget=habitWidgets[id],steps=id==='habit-steps';
  const value=steps?senseSteps():habitRecord()[id]??0,amount=value?.toLocaleString('en-US')??'—';
  const unit=tr(widget.unit,steps?'steps':id==='habit-water'?'cups':'meals');
  const label=systemText(widget.label),complete=id==='habit-meals'&&value>=widget.goal;
  const progress=Math.min(100,(value??0)*100/widget.goal);
  const caption=value==null?tr('等待同步','Waiting for sync'):label+(steps?'':complete?' ✓':' ＋');
  const tag=steps?'div':'button';
  return '<'+tag+' data-habit="'+id+'" '+(steps?'data-sense-steps':complete?'aria-disabled="true"':'')+
    ' aria-label="'+label+' · '+(value==null?caption:amount+' '+unit)+'">'+
    '<svg aria-hidden="true" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" opacity=".18"/>'+
    (progress?'<circle cx="50" cy="50" r="46" transform="rotate(-90 50 50)" pathLength="100" stroke-dasharray="'+progress+' 100"/>':'')+
    '<path transform="translate(40 17) scale(.21)" d="'+widget.icon+'"/>'+
    '<text x="50" y="62" font-size="'+(amount.length>5?17:21)+'" font-weight="600" text-anchor="middle">'+amount+'</text>'+
    '<text x="50" y="78" font-size="10" opacity=".8" text-anchor="middle">/ '+widget.goal.toLocaleString('en-US')+' '+unit+'</text></svg>'+
    '<span>'+caption+'</span></'+tag+'>';
}
function senseLine(title,detail=''){
  return '<div class="sense-line"><b>'+title+'</b><small>'+detail+'</small></div>';
}
function senseValue(number,unit=''){
  return '<span><strong>'+(number??'—')+'</strong> '+(number==null?'':unit)+'</span>';
}
function senseHeart(rows){
  const tr=voiceAddressText,values=rows.filter(r=>r.data.heartRate!=null),latest=values[0];
  const rates=values.map(r=>r.data.heartRate),lo=Math.min(...rates),hi=Math.max(...rates);
  const first=Date.parse(values.at(-1)?.measuredAt),span=Date.parse(latest?.measuredAt)-first;
  let chart='';
  if(span>0&&rates.length>=3){
    const points=values.map((r,i)=>[4+166*(Date.parse(r.measuredAt)-first)/span,28-40*(rates[i]-(lo+hi)/2)/Math.max(hi-lo,10)]);
    chart='<svg width="52%" viewBox="0 0 176 56" aria-hidden="true"><polyline stroke-width="2.5" points="'+points.join(' ')+'"/>'+
      '<circle cx="170" cy="'+points[0][1]+'" r="3.5" fill="currentColor"/></svg>';
  }
  const source=latest?.source==='ble'?tr('蓝牙','Bluetooth'):latest?.source==='xiaomi'?tr('小米运动健康','Mi Fitness'):tr('手机','Phone');
  return '<div class="sense-box">'+senseLine('<span class="sense-heart">♥</span>'+tr('心率','Heart rate'),latest?source+' · '+senseTime(latest.measuredAt):'—')+
    '<div class="sense-value">'+senseValue(rates[0],'bpm')+chart+'</div>'+
    (rates.length>1?'<div class="sense-line sense-rule"><small>'+tr('近 24 小时','Last 24 hours')+'</small><small>'+lo+' – '+hi+' bpm</small></div>':'')+'</div>';
}
function senseDuration(minutes){
  if(minutes==null)return '—';
  const tr=voiceAddressText,n=Math.round(minutes);
  return (n>=60?Math.floor(n/60)+' '+tr('小时','h')+' ':'')+n%60+' '+tr('分钟','min');
}
function senseRest(rows,body){
  const tr=voiceAddressText,sleep=rows.find(r=>r.data.sleepMinutes!=null)?.data;
  const nap=rows.find(r=>r.data.napMinutes!=null),hrv=body.find(r=>r.data.hrv!=null);
  const interval=[sleep?.sleepStart,sleep?.sleepEnd].every(Boolean)?[sleep.sleepStart,sleep.sleepEnd].map(v=>
    new Date(v).toLocaleTimeString(systemLocale(),{hour:'2-digit',minute:'2-digit',hour12:false})).join(' – '):'';
  const score=sleep?.sleepScore;
  const minutes=sleep?.sleepMinutes==null?null:Math.round(sleep.sleepMinutes);
  return '<div class="sense-box ink sense-night"><svg viewBox="0 0 160 150" preserveAspectRatio="none" aria-hidden="true">'+
    '<path fill="white" d="M108 25a22 22 0 1 0 23 31 26 26 0 0 1-23-31"/><path fill="#494949" d="M0 150Q32 105 62 96T160 63V150"/>'+
    '<path fill="#303030" d="M0 150Q60 68 105 96T160 90V150"/><path fill="#222" d="M0 150Q110 120 160 83V150"/>'+
    '<path fill="#ccc" d="M35 24h2v2h-2zM61 69h2v2h-2zM80 12h2v2h-2zM133 8h2v2h-2zM18 94h2v2h-2z"/></svg>'+
    '<b>'+tr('最近睡眠','Latest sleep')+'</b><div class="sense-value">'+
    (minutes==null?'—':senseValue(Math.floor(minutes/60),tr('小时','h'))+' '+senseValue(minutes%60,tr('分钟','min')))+'</div>'+
    '<small>'+[interval,score==null?'':tr('评分 ','Score ')+score].filter(Boolean).join(' · ')+'</small></div>'+
    '<div class="sense-box">'+senseLine(tr('夜间平均 HRV','Nightly HRV'),hrv?hrv.data.hrv+' ms':'—')+
    '<div class="sense-rule">'+senseLine(tr('午睡','Nap'),senseDuration(nap?.data.napMinutes))+'</div></div>';
}
function senseActivity(rows){
  const tr=voiceAddressText,steps=rows.filter(r=>r.source==='xiaomi'&&r.data.steps!=null);
  const metric=key=>rows.find(r=>r.data[key]!=null)?.data[key];
  const distance=metric('distanceMeters'),workout=rows.find(r=>r.data.workout||r.data.workoutMinutes!=null);
  // Cumulative reports are not an hourly breakdown. Show only observed totals.
  const hours=new Map();
  for(const row of steps){
    const hour=(new Date(row.measuredAt).getUTCHours()+8)%24;
    if(!hours.has(hour))hours.set(hour,row.data.steps);
  }
  const peak=Math.max(1,...hours.values());
  const chart=hours.size>=2?'<div class="sense-bars" aria-hidden="true">'+Array.from({length:24},(_,hour)=>
    '<i style="height:'+((hours.get(hour)||0)/peak*100)+'%"></i>').join('')+
    '</div><div class="sense-line"><small>00</small><small>06</small><small>12</small><small>18</small><small>24</small></div>'+
    '<small>'+tr('各时段累计步数 · 北京时间','Cumulative steps · UTC+8')+'</small>':'';
  const cell=(value,label)=>'<div><b>'+(value??'—')+'</b><small>'+label+'</small></div>';
  return '<div class="sense-box">'+senseLine(tr('今日活动','Today’s activity'),steps.length?tr('小米运动健康','Mi Fitness')+' · '+senseTime(steps[0].measuredAt):tr('等待同步','Waiting for sync'))+
    '<div class="sense-value">'+senseValue(steps[0]?.data.steps.toLocaleString('en-US'),tr('步','steps'))+'</div>'+chart+
    '<div class="sense-metrics sense-rule">'+cell(distance==null?null:(distance/1000).toFixed(2),tr('距离 km','Distance km'))+
    cell(metric('calories'),tr('消耗 kcal','Energy kcal'))+cell(metric('workoutMinutes'),tr('锻炼 min','Workout min'))+'</div></div>'+
    (workout?'<div class="sense-box">'+senseLine(esc(workout.data.workout||tr('最近锻炼','Workout')),senseTime(workout.measuredAt)+' · '+senseDuration(workout.data.workoutMinutes))+'</div>':'');
}
function senseConditions(place,weather){
  const tr=voiceAddressText,w=weather?.data,p=place?.data;
  const names={'Clear sky':'晴','Mainly clear':'晴间多云','Partly cloudy':'多云',Overcast:'阴',Fog:'雾','Depositing rime fog':'雾凇',
    'Light drizzle':'毛毛雨','Moderate drizzle':'细雨','Dense drizzle':'浓毛毛雨','Light freezing drizzle':'冻毛雨','Dense freezing drizzle':'冻毛雨',
    'Light rain':'小雨','Moderate rain':'中雨','Heavy rain':'大雨','Light freezing rain':'冻雨','Heavy freezing rain':'强冻雨',
    'Light snow':'小雪','Moderate snow':'中雪','Heavy snow':'大雪','Snow grains':'米雪','Light rain showers':'阵雨',
    'Moderate rain showers':'阵雨','Violent rain showers':'强阵雨','Light snow showers':'阵雪','Heavy snow showers':'强阵雪',
    Thunderstorm:'雷雨','Thunderstorm with light hail':'雷雨伴冰雹','Thunderstorm with heavy hail':'强雷雨伴冰雹',Unknown:'天气未知'};
  const text=w?esc(tr(Object.hasOwn(names,w.condition)?names[w.condition]:w.condition,w.condition)):tr('等待同步','Waiting for sync');
  const details=[esc(p?.place),p?.home==null?'':p.home?tr('在家','Home'):tr('外出','Away'),p?.moving?tr('移动中','Moving'):''].filter(Boolean);
  const rain=w?.precipitationProbabilityPercent;
  const art=!w||w.condition==='Unknown'?'':'<svg width="72" viewBox="0 0 90 74" aria-hidden="true" style="stroke:none">'+
    (/clear/i.test(w.condition)?'<circle cx="49" cy="34" r="21" fill="white"/>':'<circle cx="61" cy="25" r="18" fill="#888"/><path fill="white" d="M20 53a13 13 0 0 1 0-26 20 20 0 0 1 39-2 14 14 0 1 1 5 28Z"/>')+
    (/rain|drizzle|storm/i.test(w.condition)?'<path stroke="white" stroke-width="3" d="m26 60-3 6m21-6-3 6m21-6-3 6"/>':'')+'</svg>';
  return '<div class="sense-box ink">'+senseLine(tr('地点与天气','Location & weather'),senseTime(weather?.measuredAt))+
    '<div class="sense-value">'+senseValue(w?.temperatureC==null?null:Math.round(w.temperatureC)+'°')+'<span>'+text+'</span>'+art+'</div>'+
    (rain==null?'':'<small>'+tr('降水概率 ','Precipitation ')+rain+'%</small>')+
    '<div class="sense-line sense-rule"><span data-keep-language>'+ (details.join(' · ')||tr('暂无位置','Location unavailable'))+'</span>'+
    '<small>'+senseTime(place?.measuredAt)+'</small></div></div>';
}
function senseDashboard(){
  const tr=voiceAddressText;
  habitsApi.habitDisplayDay=localDay();
  const date=new Date().toLocaleDateString(systemLocale(),{month:'long',day:'numeric',weekday:'long'});
  const body=senseRows('body');
  const mini=(key,label,unit)=>{
    const row=body.find(r=>r.data[key]!=null);
    return '<div class="sense-box">'+senseLine(label,senseTime(row?.measuredAt))+
      '<div class="sense-value">'+senseValue(row?.data[key],unit)+'</div></div>';
  };
  const status=senseFailure?tr('读取失败，点击重试','Read failed. Retry'):!senseData?tr('正在读取…','Loading…'):
    !senseData.paired?tr('尚未配对，请在右上角设置中连接设备','Pair your device in Settings above'):'';
  return '<section class="sense-ui" data-sense-dashboard>'+senseHeader()+
    '<div class="sense-box ink">'+senseLine(tr('今日习惯','Today’s habits'),date)+
    '<div class="sense-rings">'+habitIds.map(senseHabit).join('')+'</div></div>'+
    (status?'<div class="sense-box sense-empty">'+(senseFailure?'<button data-action="senseRetry">'+status+'</button>':status)+'</div>':
      senseHeart(body)+'<div class="sense-pair">'+mini('spo2',tr('血氧','SpO₂'),'%')+mini('stress',tr('压力','Stress'),tr('分',''))+'</div>'+
      senseRest(senseRows('sleep'),body)+senseActivity(senseRows('activity'))+
      senseConditions(senseRows('location')[0],senseRows('weather')[0]))+'</section>';
}
function senseSetting(){
  const tr=voiceAddressText;
  return '<section class="sense-ui" data-sense-panel>'+senseHeader(true)+
    '<div class="sense-box ink sense-device-row"><div class="sense-line">'+
    '<div data-sense-state></div><svg class="sense-device-art" viewBox="0 0 110 110" aria-hidden="true">'+
    '<circle cx="55" cy="55" r="52" opacity=".14"/><circle cx="55" cy="55" r="42" opacity=".27"/><circle cx="55" cy="55" r="32" opacity=".48"/>'+
    '<rect x="36" y="19" width="38" height="72" rx="8" fill="#121212" stroke-width="2.5"/>'+
    '<path d="M50 25h10M50 85h10M42 56h7l4-10 5 18 4-10h6" stroke-width="2.2"/>'+
    '<g class="sense-tick"><circle cx="74" cy="79" r="12" fill="white" stroke="#121212" stroke-width="3"/>'+
    '<path d="m69.5 79 3.2 3.2 6-6.4" stroke="#121212" stroke-width="2.3"/></g></svg></div>'+
    '<button data-action="senseStatus">'+senseIcon('<path d="M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6M4 14a8 8 0 0 0 14 4l3-3m0 6v-6h-6"/>',18)+tr('检查连接','Check connection')+'</button>'+
    '<output data-sense-feedback role="status"></output></div><div class="sense-box sense-actions">'+
    '<button data-action="sensePair">'+senseIcon('<path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h3v3h-3zm7 0v4m-7 3h4m3 0h.1"/>',18)+tr('生成配对码','Get pairing code')+'</button>'+
    '<button data-action="senseUnpair" hidden>'+senseIcon('<path d="m15 4 2-2m2 6 3-2M9 20l-2 2m-2-6-3 2M9 9l-3 3a4.3 4.3 0 0 0 6 6l3-3M15 15l3-3a4.3 4.3 0 0 0-6-6L9 9M3 3l18 18"/>',18)+tr('解除配对','Disconnect')+'</button>'+
    '<button data-action="senseClearLegacy" hidden>'+tr('清除旧天气定位和城市','Clear previous weather location and city')+'</button></div>'+
    '<div class="sense-box sense-role-note"><b>'+senseIcon('<path d="M12 2 3.8 5.5V12c0 4.4 3.7 8.2 8.2 10 4.5-1.8 8.2-5.6 8.2-10V5.5L12 2Z"/><path d="m8.5 12 2.3 2.3 4.7-5"/>',18)+
    tr('角色权限','Character permissions')+'</b><p>'+tr('在「角色资料 → 角色权限」中，为每个角色单独开启「现实感知」。','Turn on Reality sense for each character under Profile → Character permissions.')+'</p></div></section>';
}
function showSenseState(result){
  const box=view.querySelector('[data-sense-state]'),tr=voiceAddressText;
  if(!box)return;
  const title=!result?(senseFailure?tr('连接失败','Unavailable'):tr('正在连接','Connecting')):
    result.paired?tr('已配对','Paired'):tr('尚未配对','Not paired');
  const detail=!result?'':!result.paired?tr('生成配对码连接设备','Generate a code to pair your device'):
    result.latest?tr('最近记录　','Last reading ')+senseTime(result.latest):tr('暂无记录','No readings');
  box.closest('.sense-device-row').classList.toggle('paired',Boolean(result?.paired));
  box.innerHTML='<strong>'+title+'</strong>'+(detail?'<small>'+detail+'</small>':'');
  view.querySelector('[data-action="senseUnpair"]').hidden=!result?.paired;
}
function paintSense(){
  if(route.page==='sense'){
    const scroll=view.scrollTop;
    view.innerHTML=senseDashboard();
    view.scrollTop=scroll;
  }else if(route.page==='home'){
    const step=view.querySelector('[data-habit="habit-steps"]');
    if(step&&!step.closest('.reordering'))step.outerHTML=habitButton('habit-steps');
  }else if(route.page==='senseSettings')showSenseState(senseData);
}
function refreshSense(force=false){
  if(document.hidden||!['home','sense','senseSettings'].includes(route.page))return;
  if(!force&&(sensePending||Date.now()-senseFetched<30000))return;
  sensePending?.abort();
  const pending=sensePending=new AbortController(),owner=globalThis.snowAccount?.signal;
  coreModelRequest('/sense',{method:'POST',body:{action:'summary'},signal:AbortSignal.any([pending.signal,AbortSignal.timeout(12000)])})
    .then(data=>{
      if(pending.signal.aborted||owner?.aborted)return;
      senseData=data;
      senseFailure=false;
      if(data.paired)void globalThis.snowAccount?.watchSense?.();
    })
    .catch(()=>{if(!pending.signal.aborted){senseData=undefined;senseFailure=true;}})
    .finally(()=>{
      if(pending.signal.aborted)return;
      sensePending=undefined;senseFetched=Date.now();
      paintSense();
    });
}
function mountSense(){
  // The companion can finish uploading daily reports after the home page read.
  const entering=route.page==='sense'&&!senseMounted;
  senseMounted=route.page==='sense';
  if(route.page==='senseSettings'){
    showSenseState(senseData);
    const clear=view.querySelector('[data-action="senseClearLegacy"]');
    const legacy=state.settings.weatherLocation?.city;
    if(legacy)clear.hidden=false;
    if(localStorage.getItem('snow-phone-location-device')||localStorage.getItem('nellie-location-device')){
      locationRequest().then(data=>{if(clear.isConnected&&(data.device||data.city))clear.hidden=false;}).catch(()=>{});
    }
  }
  refreshSense(entering&&!sensePending);
}
async function manageSense(button){
  const panel=button.closest('[data-sense-panel]');
  if(!panel||panel.dataset.busy)return;
  const action={sensePair:'pairing',senseUnpair:'unpair',senseStatus:'status'}[button.dataset.action];
  const tr=voiceAddressText,feedback=panel.querySelector('[data-sense-feedback]');
  if(button.dataset.action==='senseClearLegacy'){
    if(!await phoneDialogs.confirm(tr('清除本浏览器旧天气功能保存的定位和城市？','Clear the previous weather location and city for this browser?')))return;
    try{
      await locationRequest('',{method:'DELETE'});
      delete state.settings.weatherLocation;
      if(await save())button.hidden=true;
    }catch{feedback.textContent=tr('清除失败，请重试','Could not clear the location. Try again.');}
    return;
  }
  if(!action)return;
  if(action==='unpair'&&!await phoneDialogs.confirm(tr('解除配对并清除临时感知记录？既有聊天和长期记忆会保留。','Disconnect and clear temporary observations? Existing chats and memories will remain.')))return;
  panel.dataset.busy='true';
  feedback.textContent=tr('正在连接…','Connecting…');
  try{
    const result=await coreModelRequest('/sense',{method:'POST',body:{action},signal:AbortSignal.timeout(12000)});
    if(action==='unpair'||action==='status'){
      sensePending?.abort();sensePending=undefined;
      if(!result.paired||action==='unpair'){
        senseData={paired:false};senseFailure=false;
        paintSense();
      }
      senseFetched=0;
      if(action==='status'&&result.paired)refreshSense(true);
    }
    if(!panel.isConnected)return;
    if(action==='pairing'){
      const code=document.createElement('strong');
      code.dataset.senseCode='';
      code.textContent=result.code;
      feedback.replaceChildren(code,tr(' · 5 分钟内仅限本人使用。新配对成功后旧设备失效。',' · For your use only. Expires in 5 minutes. Pairing replaces the previous device.'));
      setTimeout(()=>{if(code.isConnected)feedback.textContent=tr('配对码已过期。','Code expired.');code.textContent='';},300000);
    }else{
      showSenseState(result);
      const labels={body:tr('身体','Body'),sleep:tr('睡眠','Sleep'),activity:tr('运动','Activity'),location:tr('位置','Location'),weather:tr('天气','Weather')};
      feedback.textContent=!result.paired?tr('尚未配对','Disconnected'):[
        result.online?tr('已配对，可请求实时读数','Paired, accepting live requests'):tr('已配对，实时通道离线。小米定时同步无需重新配对。','Paired. Live requests are offline. No need to pair again for scheduled Xiaomi sync.'),
        result.latest?tr('最近记录 ','Last reading ')+new Date(result.latest).toLocaleString():tr('暂无记录','No observations'),
        result.ready.map(key=>labels[key]).join(' / ')].filter(Boolean).join(' · ');
    }
  }catch{feedback.textContent=tr('连接失败，请检查网络和登录状态。','Connection failed. Check your network and sign-in.');}
  finally{delete panel.dataset.busy;}
}

  return {senseSteps,senseDashboard,senseSetting,refreshSense,mountSense,manageSense,
    get senseData(){return senseData;}};
}

function createWeather({state,systemLocale,route,view,esc,role,name,infoBubble,save,accountMode,
    textRequestFailure,coreModelRequest,render,uuid}){
let weatherSettingsRole='';
let weatherLocationState,weatherLocationLoad,weatherPositionRequest;
let weatherLocationGeneration=0;
function characterWeatherPreference(id){
  return (Object.hasOwn(state.settings.weatherByRole||{},id)?
    state.settings.weatherByRole[id]:state.settings.behavior5)===true;
}
let pendingWeatherDevice;
function weatherDeviceId(saveId=false){
  const key='snow-phone-location-device';
  const existing=localStorage.getItem(key)||localStorage.getItem('nellie-location-device');
  if(existing)return existing;
  pendingWeatherDevice??=uuid();
  if(saveId)localStorage.setItem(key,pendingWeatherDevice);
  return pendingWeatherDevice;
}
function locationRequest(suffix='',options){
  return coreModelRequest('/location/'+weatherDeviceId(options?.method==='PUT')+suffix,options);
}
function loadWeatherLocation(){
  weatherLocationLoad??=locationRequest().then(status=>{
    const city=state.settings.weatherLocation?.city;
    weatherLocationState=city&&!status.city?{...status,city}:status;
    return status;
  }).finally(()=>{weatherLocationLoad=undefined;});
  return weatherLocationLoad;
}
function locationStatusText(location){
  const fix=location?.device;
  const city=location?.city;
  if(fix){
    const date=new Date(fix.capturedAt).toLocaleString(systemLocale());
    if(fix.valid)return '设备位置 · '+date+(city?' · 备用城市 '+city:'');
    return (city?'城市 · '+city+' · ':'')+'设备位置已过期 · '+date;
  }
  return city?'城市 · '+city:'请填写城市或授权定位';
}
function getWeatherDevicePosition(isAllowed,{timeout=5000,maximumAge=0}={}){
  if(!window.isSecureContext||!navigator.geolocation)return Promise.reject(Error('此页面无法使用设备定位，请通过 HTTPS 打开或填写城市'));
  weatherPositionRequest??=new Promise((resolve,reject)=>{
    const generation=weatherLocationGeneration;
    navigator.geolocation.getCurrentPosition(({coords,timestamp})=>{
      if(generation!==weatherLocationGeneration||!isAllowed()){
        reject(Error('位置请求已取消'));
        return;
      }
      resolve(locationRequest('',{method:'PUT',body:{source:'device',fix:{
        latitude:coords.latitude,longitude:coords.longitude,accuracy:coords.accuracy,capturedAt:timestamp
      }}}));
    },reject,{enableHighAccuracy:false,timeout,maximumAge});
  }).then(status=>{weatherLocationState=status;return status;}).finally(()=>{weatherPositionRequest=undefined;});
  return weatherPositionRequest;
}
async function prepareCharacterWeather(id,signal){
  if(accountMode)return;
  if(!characterWeatherPreference(id))return;
  try{
    const status=await loadWeatherLocation();
    signal.throwIfAborted();
    if(status.device&&characterWeatherPreference(id)){
      const permission=await navigator.permissions?.query({name:'geolocation'}).catch(()=>undefined);
      signal.throwIfAborted();
      if(permission?.state==='denied'){
        weatherLocationState=await locationRequest('/device',{method:'DELETE',signal});
      }else if(!status.device.valid&&permission?.state!=='prompt'){
        try{await getWeatherDevicePosition(()=>!signal.aborted&&characterWeatherPreference(id));}
        catch(error){
          if(error?.code===1)weatherLocationState=await locationRequest('/device',{method:'DELETE',signal});
        }
      }
    }
    // A legacy city can be used in this authorized request without moving the setting.
    const city=state.settings.weatherLocation?.city;
    if(!status.city&&!weatherLocationState?.device?.valid&&characterWeatherPreference(id)&&
      city&&/^[\p{L}\p{M}\p{N} ,.'’()-]{2,100}$/u.test(city))return {enabled:true,location:{city}};
  }catch{signal.throwIfAborted();}
  if(characterWeatherPreference(id))return {enabled:true,deviceId:weatherDeviceId()};
}
function weatherSetting(){
  const id=state.roles.find(item=>item.id===weatherSettingsRole)?.id||role()?.id||state.roles[0]?.id;
  const enabled=Boolean(id&&characterWeatherPreference(id)),location=weatherLocationState;
  if(enabled&&!location&&!weatherLocationLoad)queueMicrotask(async()=>{
    try{
      await loadWeatherLocation();
      if(route.page==='behavior')render();
    }catch{}
  });
  return '<div class="reply-setting-row">'+infoBubble('按角色授权。聊天时使用 User 的天气。','天气感知')+
    '<label class="check"><input type="checkbox" data-weather-enabled="'+esc(id||'')+'" '+(enabled?'checked ':'')+
    (id?'':'disabled ')+'><span class="check-label">天气感知</span></label></div>'+
    (state.roles.length>1?'<label class="line">天气感知角色<select data-weather-role>'+state.roles.map(item=>
      '<option value="'+esc(item.id)+'" '+(item.id===id?'selected':'')+'>'+esc(name(item))+'</option>').join('')+'</select></label>':'')+
    (enabled?'<div><label class="line">User 所在城市<input data-weather-city maxlength="100" autocomplete="off" placeholder="城市，可加国家或地区" value="'+
      esc(location?.city||'')+'"></label><div class="row"><button type="button" class="soft" data-action="weatherLocate">使用设备位置</button>'+
      (location?.device?'<button type="button" class="soft" data-action="weatherRevoke">撤销设备定位</button>':'')+
      (location?.device||location?.city?'<button type="button" class="soft" data-action="weatherClear">清除位置</button>':'')+
      '</div><small role="status" data-weather-status>'+esc(locationStatusText(location))+'</small> <small>天气数据：Open-Meteo</small></div>':'');
}
async function saveWeatherLocation(city,scope=''){
  weatherLocationGeneration++;
  try{
    await weatherLocationLoad;
    if(!city)await weatherPositionRequest?.catch(()=>{});
    weatherLocationState=city?await locationRequest('',{method:'PUT',body:{source:'city',city}}):
      await locationRequest(scope,{method:'DELETE'});
    if(scope!=='/device'&&state.settings.weatherLocation){
      delete state.settings.weatherLocation;
      await save();
    }
    if(route.page==='behavior')render();
  }catch(error){
    const status=view.querySelector('[data-weather-status]');
    if(status)status.textContent=textRequestFailure(error);
  }
}
async function locateForWeather(button){
  const status=view.querySelector('[data-weather-status]');
  button.disabled=true;
  status.textContent='正在请求定位授权…';
  const id=view.querySelector('[data-weather-enabled]')?.dataset.weatherEnabled;
  try{
    await getWeatherDevicePosition(()=>button.isConnected&&id&&characterWeatherPreference(id),{
      timeout:25000,maximumAge:300000
    });
    if(button.isConnected)render();
  }catch(error){
    if(error?.code===1){
      await saveWeatherLocation(undefined,'/device');
    }
    const activeStatus=view.querySelector('[data-weather-status]');
    if(activeStatus){
      if(error?.code===1)activeStatus.textContent='未取得设备位置，可填写城市';
      else if(error?.code===2)activeStatus.textContent='设备定位暂不可用，请检查系统定位服务或填写城市';
      else if(error?.code===3)activeStatus.textContent='设备定位超时，请重试或填写城市';
      else activeStatus.textContent=error?.message==='此页面无法使用设备定位，请通过 HTTPS 打开或填写城市'?error.message:
        '位置未保存 · '+textRequestFailure(error);
    }
  }finally{button.disabled=false;}
}
async function updateWeather(control){
  if(control.matches('[data-weather-role]')){
    weatherSettingsRole=control.value;
    render();
    return;
  }
  if(control.matches('[data-weather-enabled]')){
    const id=control.dataset.weatherEnabled;
    if(!state.roles.some(item=>item.id===id))return;
    const previous=state.settings.weatherByRole;
    state.settings.weatherByRole={...previous,[id]:control.checked};
    if(!await save())state.settings.weatherByRole=previous;
    if(control.checked){
      try{await loadWeatherLocation();}catch{}
    }
    render();
    return;
  }
  if(control.matches('[data-weather-city]')){
    const city=control.value.trim();
    if(city&&!/^[\p{L}\p{M}\p{N} ,.'’()-]{2,100}$/u.test(city)){
      view.querySelector('[data-weather-status]').textContent='请输入有效城市名称';
      return;
    }
    if(city||weatherLocationState?.city)await saveWeatherLocation(city,'/city');
    return;
  }
}

  return {locationRequest,prepareCharacterWeather,weatherSetting,saveWeatherLocation,
    locateForWeather,updateWeather};
}

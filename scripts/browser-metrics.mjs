import assert from 'node:assert/strict';

export function mobileContext(browser){
  return browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
    locale:'zh-CN',timezoneId:'Asia/Hong_Kong',serviceWorkers:'block'});
}

export async function metrics(session){
  const {metrics}=await session.send('Performance.getMetrics');
  return Object.fromEntries(metrics.map(({name,value})=>[name,value]));
}

export function work(before,after){
  const result={};
  for(const name of ['Task','Layout','RecalcStyle','V8Compile','Script']){
    const key=name+'Duration';
    result[name+'Ms']=(after[key]-before[key])*1000;
    assert.ok(result[name+'Ms']>=0,'Missing or reset Chromium metric: '+key);
  }
  return result;
}

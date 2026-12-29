import {factoryBody} from '../../tests/phone-fixture.cjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Load one classic-script factory. Private test handles live only in this copy,
// next to its public methods, so both use the same per-page lexical bindings.
export function phoneSource(name,handles=''){
  const source=readFileSync(new URL('../../frontend/'+name+'.js',import.meta.url),'utf8');
  if(!handles)return source;
  const api=factoryBody(source).body.find(node=>node.type==='ReturnStatement')?.argument;
  assert.equal(api?.type,'ObjectExpression','Missing factory exports in '+name);
  const at=api.start+1;
  return source.slice(0,at)+handles+','+source.slice(at);
}

export function phoneFactory(name,globals,handles=''){
  return runInNewContext('('+phoneSource(name,handles)+')',globals,{filename:'frontend/'+name+'.js'});
}

// Use the timer callbacks installed by the page, with no real timers or network.
export function pageTimers(ctx,options){
  const intervals=new Map();
  const window=new EventTarget(),document=new EventTarget();
  document.hidden=true;
  let opening;
  Object.assign(ctx,{window,document,clearTimeout(){},
    setTimeout(fn,ms){assert.equal(ms,5000);opening=fn;},
    setInterval(fn,ms){assert.ok(!intervals.has(ms));intervals.set(ms,fn);}});
  const api=phoneFactory('timed-work',ctx,'scheduleAccountContact,pollAccount')({
    openingDate:new Date(ctx.openedAt),localDay:()=> 'today',state:{},pageWrites:{},
    route:{page:'home'},habitsApi:{habitDisplayDay:'today'},invitationsApi:{},
    syncWalletSalary(){},updatePeekVisit(){},completeDeliveries(){},refreshGarden(){},
    dailyDates(){},settingsHub:{startPushLinks(){}},...options
  });
  api.startTimers();
  api.startTimers(); // Re-entering the same page cannot arm a second set of intervals.
  return {...api,opening,pageEvents:intervals.get(1000),window};
}

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {calendar} from '/app/server/dist/core/daily-input.js';
import vm from 'node:vm';
const code=readFileSync('/offline.mjs','utf8');
const old=code.match(/^const zone=.*;$/m)?.[0];
const errors=[];
for(let hour=0;hour<24;hour++){
 const at=Date.UTC(2026,0,1,hour,59,59,999);
 let samples=0;
 try{
 const zone=old?vm.runInNewContext(old+'zone',{Date:{now:()=>{samples++;return at}}}):vm.runInNewContext(code.match(/function fixtureZone[\s\S]*?\n\}/)[0]+';fixtureZone',{assert:{equal:assert.equal,deepEqual:(a,b)=>assert.equal(JSON.stringify(a),JSON.stringify(b))},calendar,Date,Intl})(()=>{samples++;return at});
 const day=hour<6?'2025-12-31':'2026-01-01',yesterday=hour<6?'2025-12-30':'2025-12-31';
 const date=calendar(zone);
 assert.deepEqual(date(at),{schedule:day,diary:day});
 assert.deepEqual(date(at-3600000),{schedule:day,diary:yesterday});
 assert.equal(new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'}).format(at),'20');
 console.log(hour,zone,day,samples);
 if(!old)assert.equal(samples,1);
 }catch(e){errors.push(hour);console.log('FAIL',hour,e.message)}
}
console.log('failed UTC hours',errors);
assert.deepEqual(errors,[]);

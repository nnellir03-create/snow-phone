import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {ConfigRepository} from '../dist/b2/repository.js';
import {createCore} from '../dist/core/app.js';
import {LocationService} from '../dist/core/location.js';

test('location is private, device scoped, persistent and used for enabled weather only',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'snow-phone-location-'));
  const filename=join(folder,'config.sqlite3');
  const repository=new ConfigRepository(filename),base='https://location-provider.example/v1/';
  repository.approve(base,0);
  repository.activate(repository.save({base,key:'synthetic-key',label:'Synthetic',model:'fixture',protocol:'openai-compatible',parameters:{}},1),2);
  const port=19127,host='127.0.0.1:'+port,origin='http://'+host,bootstrap='synthetic_location_session_token';
  const weather=[],outbound=[];
  const app=createCore({port,bootstrap,repository,transport:async(url,request)=>{
    if(url.hostname==='api.open-meteo.com'){
      weather.push(url.searchParams.get('latitude'));
      return Response.json({timezone:'Asia/Hong_Kong',current:{time:'2035-05-04T12:15',temperature_2m:22,weather_code:0}});
    }
    outbound.push(JSON.parse(Buffer.from(request.body)));
    return Response.json({choices:[{message:{content:'{"reply":"Fixture reply"}'}}]});
  }});
  t.after(async()=>{await app.close();rmSync(folder,{recursive:true,force:true});});
  const session=await app.inject({method:'POST',url:'/api/v1/b2/session',headers:{host,origin,authorization:'Bearer '+bootstrap}});
  assert.equal(session.statusCode,200);
  const headers={host,origin,cookie:session.headers['set-cookie'].split(';')[0],'x-snow-csrf':session.json().csrf};
  const device=randomUUID(),other=randomUUID(),path='/api/v1/b2/location/'+device;
  const post=(method,url,payload,override={})=>app.inject({method,url,headers:{...headers,...override},payload});
  const fixture={source:'device',fix:{latitude:22.34567,longitude:114.12345,accuracy:25,capturedAt:Date.now()}};
  assert.equal((await post('GET',path,undefined,{cookie:''})).statusCode,401);
  assert.equal((await post('PUT',path,fixture,{'x-snow-csrf':'wrong'})).statusCode,403);
  assert.equal((await post('PUT',path,{...fixture,fix:{...fixture.fix,latitude:100}})).statusCode,400);
  const saved=await post('PUT',path,fixture);
  assert.equal(saved.statusCode,200,saved.body);
  assert.equal(saved.json().device.accuracy,25);
  assert.doesNotMatch(saved.body,/22\.34567|114\.12345/);
  const reopened=new ConfigRepository(filename);
  assert.equal(reopened.location.status(device).device.valid,true);
  assert.equal(reopened.location.status(other).device,undefined);
  reopened.close();
  const chat=(enabled,deviceId)=>post('POST','/api/v1/b2/private-chat',{
    turnId:randomUUID(),attemptId:randomUUID(),stream:false,input:{current:{text:'Fixture'},history:[]},context:{weather:{enabled,deviceId}}
  });
  for(const args of [[true,device],[true,device],[true,other],[false,device]])assert.equal((await chat(...args)).statusCode,200);
  assert.deepEqual(weather,['22.35']);
  assert.match(JSON.stringify(outbound[0]),/locationStatus.*current/);
  assert.doesNotMatch(JSON.stringify(outbound[0]),/22\.34567|114\.12345/);
  for(const request of outbound.slice(2))assert.doesNotMatch(JSON.stringify(request),/User weather context\\n/);
  await post('PUT',path,{...fixture,fix:{...fixture.fix,latitude:31.23,capturedAt:Date.now()}});
  assert.equal((await chat(true,device)).statusCode,200);
  assert.deepEqual(weather,['22.35','31.23']);
  await post('PUT',path,{source:'city',city:'Fixture City'});
  assert.deepEqual((await post('DELETE',path+'/device')).json(),{city:'Fixture City'});
  assert.equal((await post('DELETE',path)).statusCode,200);
  assert.deepEqual((await post('GET',path)).json(),{});
});

test('expired coordinates remain marked last known and allow a configured city fallback',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    let now=Date.now();
    const service=new LocationService(db,()=>now),id=randomUUID();
    service.save(id,{source:'device',fix:{latitude:22,longitude:114,accuracy:12,capturedAt:now}});
    assert.equal(service.status(id).device.valid,true);
    now+=30*60_000;
    assert.equal(service.status(id).device.valid,false);
    assert.equal(service.resolve(id).stale,true);
    service.save(id,{source:'city',city:'Fixture City'});
    assert.deepEqual(service.resolve(id),{location:{city:'Fixture City'},source:'city'});
  }finally{db.close();}
});

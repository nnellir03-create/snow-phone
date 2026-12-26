import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import {registerAccounts} from '../dist/core/accounts.js';

const day='2032-03-28',time=Date.parse(day),origin='https://phone.example';
const task={kind:'schedule',day,time,zone:'UTC',mcp:true};
test('delayed MCP tasks reload grants and committed results before competing pages can claim a retry',async t=>{
  t.mock.timers.enable({apis:['Date'],now:time+12*3600000});
  const root=mkdtempSync(join(tmpdir(),'role-delay-')),file=join(root,'identity.sqlite');
  let code,cookie='',app,owner;
  const facts=new Map();
  const start=()=>{
    app=Fastify();
    return registerAccounts(app,{file,origin,deliver:async(_email,_purpose,value)=>{code=value;},
      dailyState:async(id,role,kind,date,scope)=>{
        owner??=id;
        assert.equal(id,owner);
        assert.equal(scope.mcp,true);
        assert.equal(kind,task.kind);
        assert.equal(date,day);
        return facts.get(role)??'missing';
      }});
  };
  const post=async(action,payload={})=>{
    const res=await app.inject({method:'POST',url:'/api/accounts/'+action,headers:{origin,host:'phone.example',cookie},payload});
    assert.equal(res.statusCode,200,res.body);
    if(action==='login')cookie=res.headers['set-cookie'].split(';')[0];
    return res.json();
  };
  const claim=(role,extra)=>post('claim',{...task,role,...extra});
  start();
  t.after(async()=>{await app.close();rmSync(root,{recursive:true,force:true});});
  const email='retry@example.org',credentials={username:'roleDelay',password:'synthetic passphrase'};
  await post('code',{email,purpose:'register'});
  await post('register',{...credentials,email,code});
  await post('login',credentials);
  for(const role of ['due','revoked','saved','lost']){
    const {token}=await claim(role);
    assert.ok(token);
    assert.ok((await claim(role,{token,result:role==='lost'?'unknown':'failed'})).accepted);
  }
  await app.close();
  const identity=start();
  facts.set('revoked','disabled');
  facts.set('saved','saved');
  t.mock.timers.tick(599999);
  assert.deepEqual((await post('daily-retries')).tasks,[]);
  t.mock.timers.tick(1);
  assert.deepEqual((await post('daily-retries')).tasks,[{role:'due',kind:'schedule',day}]);
  const claims=await Promise.all([claim('due'),claim('due')]);
  assert.equal(claims.filter(c=>c.claimed).length,1);
  const {token}=claims.find(c=>c.claimed),proof={...task,role:'due',token};
  assert.ok(identity.dailyDispatch(owner,proof,'send'));
  assert.equal(identity.dailyDispatch(owner,proof,'send'),false);
  assert.equal((await claim('revoked')).status,'disabled');
  assert.equal((await claim('lost')).status,'unknown');
  facts.set('due','saved');
  assert.ok((await claim('due',{token,result:'saved'})).accepted);
  await app.close();
  start();
  t.mock.timers.tick(600001);
  assert.deepEqual((await post('daily-retries')).tasks,[]);
  assert.equal((await claim('due')).status,'saved');
  facts.clear();
  t.mock.timers.tick(2*86400000);
  assert.deepEqual((await post('daily-retries')).tasks,[]);
});

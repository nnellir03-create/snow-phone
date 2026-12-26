import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import Fastify from 'fastify';
import {registerAccounts} from '../dist/core/accounts.js';
import {AccountTasks} from '../dist/core/account-tasks.js';

function fixture(t){
  const dir=mkdtempDisposableSync(join(tmpdir(),'sp-session-'));
  const file=join(dir.path,'identity.db'),app=Fastify(),tasks=new AccountTasks();
  const origin='https://phone.example',password='synthetic passphrase';
  let code;
  const accounts=registerAccounts(app,{file,origin,tasks,deliver:async(_,__,value)=>{code=value}});
  const db=new DatabaseSync(file);
  t.after(async()=>{tasks.close();db.close();await app.close();dir.remove()});
  async function post(action,payload,cookie='',status=200){
    const res=await app.inject({method:'POST',url:'/api/accounts/'+action,payload,headers:{host:'phone.example',origin,cookie}});
    assert.equal(res.statusCode,status,action);
    return res;
  }
  async function register(username){
    const email=username+'@example.org';
    await post('code',{email,purpose:'register'});
    await post('register',{username,email,password,code});
  }
  async function login(username,previous='',status=200){
    const response=await post('login',{username,password},previous,status);
    return response.headers['set-cookie']?.split(';')[0];
  }
  async function reset(username,status=200){
    const email=username+'@example.org';
    await post('code',{email,purpose:'reset'});
    await post('reset',{email,password:password+'!',code},'',status);
  }
  function stage(cookie,count=2){
    const req={headers:{cookie}},owner=accounts.identify(req),session=accounts.session(req);
    assert.ok(owner);
    const start=()=>tasks.start(owner,session,randomUUID(),'/api/v1/b2/private-chat',{},randomUUID());
    const running=start();
    assert.ok(running);
    for(let i=1;i<count;i++){
      const completed=start();
      assert.ok(completed);
      completed.detach();
      completed.finish(200,'application/json',Buffer.from('{}'));
    }
    return {
      start,
      check(active){
        assert.equal(accounts.identify(req),active?owner:undefined);
        assert.equal(running.signal.aborted,!active);
        assert.equal(tasks.hasWork(owner,session),active);
        assert.equal(!!tasks.control(owner,session,{action:'take',reader:randomUUID()}).task,active);
      }
    };
  }
  return {register,login,reset,stage,post,db};
}

test('replacing a login frees the old session quota and keeps the other device running',async t=>{
  const {register,login,stage}=fixture(t);
  await register('alice');
  const first=await login('alice'),other=stage(await login('alice'));
  const old=stage(first,30);
  assert.equal(old.start(),undefined);
  const fresh=await login('alice',first);
  old.check(false);
  other.check(true);
  stage(fresh).check(true);
});

test('switching accounts clears the previous device only, even when the new owner differs',async t=>{
  const {register,login,stage}=fixture(t);
  await register('alice');
  await register('bob');
  const first=await login('alice'),old=stage(first),other=stage(await login('alice')),bob=stage(await login('bob'));
  await login('bob',first);
  old.check(false);
  other.check(true);
  bob.check(true);
});

test('a password reset releases running and completed tasks on every device of that account only',async t=>{
  const {register,login,reset,stage}=fixture(t);
  await register('alice');
  await register('bob');
  const phone=stage(await login('alice')),tablet=stage(await login('alice')),bob=stage(await login('bob'));
  await reset('alice');
  phone.check(false);
  tablet.check(false);
  bob.check(true);
});

for(const action of ['login','reset','logout'])test('failed '+action+' commit preserves the device and its tasks',async t=>{
  const {register,login,reset,stage,db,post}=fixture(t);
  await register('alice');
  const cookie=await login('alice'),old=stage(cookie);
  // Let DELETE finish and fail only when SQLite tries to commit the session change.
  db.exec(`CREATE TABLE blocked(owner TEXT REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER fail_commit AFTER DELETE ON devices BEGIN INSERT INTO blocked VALUES('missing'); END;`);
  if(action==='login')await login('alice',cookie,500);
  else if(action==='reset')await reset('alice',500);
  else await post('logout',{},cookie,500);
  assert.equal(db.prepare('SELECT count(*) AS n FROM devices').get().n,1);
  old.check(true);
});

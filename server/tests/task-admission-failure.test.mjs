import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempDisposableSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {accountGateway,AccountHosts} from '../dist/core/account-gateway.js';
import {AccountTasks} from '../dist/core/account-tasks.js';

async function fixture(t){
  const dir=mkdtempDisposableSync(join(tmpdir(),'task-admit-'));
  const origin='https://phone.example',host='phone.example';
  let code;
  const gateway=await accountGateway({root:dir.path,deliver:async(_,__,value)=>{code=value},
    proxy:{origin,isHealth:()=>false,accept:req=>req.headers.host===host}});
  t.after(async()=>{await gateway.close();dir.remove()});
  const headers={host,origin};
  async function post(url,payload,status=200,extra={}){
    const res=await gateway.inject({url,method:'POST',headers:{...headers,...extra},payload});
    assert.equal(res.statusCode,status,url);
    return res;
  }
  const login={username:'admission',password:'synthetic password 123'},email='admission@example.org';
  await post('/api/accounts/code',{email,purpose:'register'});
  await post('/api/accounts/register',{...login,email,code});
  headers.cookie=(await post('/api/accounts/login',login)).headers['set-cookie'].split(';')[0];
  const {id}=(await post('/api/accounts/state',{})).json();
  headers['x-sp-account']=id;
  const reader=randomUUID(),task=randomUUID();
  const start=t.mock.method(AccountTasks.prototype,'start');
  const submit=status=>post('/api/v1/b2/private-chat',{},status,{'x-sp-task':task,'x-sp-reader':reader});
  const take=async()=>(await post('/api/accounts/tasks',{action:'take',reader})).json();
  return {root:dir.path,id,submit,take,start};
}

test('a failed account open frees the reservation and permits the same task id again',async t=>{
  const {root,id,submit,take,start}=await fixture(t);
  writeFileSync(join(root,id),'not an account directory');
  await submit(500);
  assert.ok(start.mock.calls[0].result);
  assert.deepEqual(await take(),{pending:false});
  await submit(500);
  assert.deepEqual(await take(),{pending:false});
});

test('a session rejected before handoff leaves no pending task',async t=>{
  const {root,submit,take,start}=await fixture(t);
  const db=new DatabaseSync(join(root,'identity.sqlite3'));
  try{
    const {expires}=db.prepare('SELECT expires FROM devices').get();
    t.mock.method(AccountHosts.prototype,'use',async(_,action)=>{
      db.exec('UPDATE devices SET expires=0');
      return action({});
    });
    await submit(401);
    db.prepare('UPDATE devices SET expires=?').run(expires);
  }finally{db.close()}
  assert.ok(start.mock.calls[0].result);
  assert.deepEqual(await take(),{pending:false});
});

test('late failure after cancellation cannot discard a replacement using the same id',async t=>{
  const {submit,take,start}=await fixture(t);
  let replacement;
  t.mock.method(AccountHosts.prototype,'use',async()=>{
    const {this:tasks,arguments:args}=start.mock.calls[0];
    const [owner,session,id,,,reader]=args;
    tasks.control(owner,session,{action:'cancel',id,reader});
    replacement=tasks.start(...args);
    throw Error('delayed account open failure');
  });
  await submit(500);
  assert.ok(start.mock.calls[0].result.signal.aborted);
  assert.deepEqual(await take(),{pending:true});
  replacement.detach();
  replacement.finish(200,'text/plain',Buffer.from('replacement'));
  assert.equal((await take()).task.body,'replacement');
});

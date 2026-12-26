import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync,StatementSync,backup} from 'node:sqlite';

const previous=process.env.SP_PERF_LOG;
process.env.SP_PERF_LOG='detail';
after(()=>{
  if(previous===undefined)delete process.env.SP_PERF_LOG;
  else process.env.SP_PERF_LOG=previous;
});
const nativePrepare=DatabaseSync.prototype.prepare,nativeGet=StatementSync.prototype.get;
const {openDatabase}=await import('../dist/timed-sqlite.js');

function capture(t){
  const messages=[];
  t.mock.method(console,'error',line=>{
    if(!line.startsWith('(node:'))messages.push(line);
  });
  return ()=>messages.map(line=>JSON.parse(line));
}

test('SQLite timings retain native handles, parameters, results and backup without logging content',async t=>{
  const logs=capture(t);
  const db=openDatabase('business',':memory:');
  try{
    assert.ok(db instanceof DatabaseSync);
    assert.equal(DatabaseSync.prototype.prepare,nativePrepare);
    db.exec('CREATE TABLE private_fixture(value TEXT UNIQUE)');
    const insert=db.prepare('INSERT INTO private_fixture VALUES ($data)');
    assert.ok(insert instanceof StatementSync);
    assert.equal(StatementSync.prototype.get,nativeGet);
    assert.equal(insert.run({data:'secret_fixture'}).changes,1);
    const query=db.prepare('  SeLeCt rowid AS id FROM private_fixture WHERE value=?');
    query.setReadBigInts(true);
    assert.equal(query.get('secret_fixture').id,1n);
    assert.deepEqual(query.all('other_fixture'),[]);
    await backup(db,':memory:');
  }finally{db.close();}
  const rows=logs();
  assert.deepEqual(rows.map(r=>r.operation),['open','exec','prepare.insert','run.insert','prepare.select','get.select','all.select','close']);
  assert.ok(rows.every(r=>r.event==='sqlite'&&r.database==='business'&&Number.isFinite(r.durationMs)&&r.durationMs>=0&&!r.error));
  assert.doesNotMatch(JSON.stringify(rows),/fixture|:memory:|\$data|rowid/i);
});

test('SQLite cursor records once on break or completion and preserves statement reuse',t=>{
  const logs=capture(t),db=openDatabase('accounts',':memory:');
  try{
    const stmt=db.prepare('SELECT 1 AS n UNION ALL SELECT 2');
    const events=()=>logs().filter(r=>r.operation==='iterate.select');
    for(const row of stmt.iterate()){
      assert.equal(row.n,1);
      assert.equal(events().length,0);
      break;
    }
    assert.equal(events().length,1);
    assert.deepEqual([...stmt.iterate()].map(r=>r.n),[1,2]);
    assert.equal(events().length,2);
    assert.ok(events().every(r=>r.database==='accounts'&&!r.error));
  }finally{db.close();}
});

test('SQLite timings include errors from open, exec, prepare, binding, constraints and lazy iteration',t=>{
  const logs=capture(t);
  assert.throws(()=>openDatabase('models',':memory:',{readOnly:'private_fixture'}),{code:'ERR_INVALID_ARG_TYPE'});
  const db=openDatabase('models',':memory:');
  try{
    assert.throws(()=>db.exec('INVALID_fixture'),{code:'ERR_SQLITE_ERROR'});
    assert.throws(()=>db.prepare('SECRET_fixture'),{code:'ERR_SQLITE_ERROR'});
    db.exec('CREATE TABLE private_fixture(val UNIQUE); INSERT INTO private_fixture VALUES(42)');
    assert.throws(()=>db.prepare('INSERT INTO private_fixture VALUES(?)').run(42),{errcode:2067});
    const stmt=db.prepare('SELECT json_extract(?, ?) AS v');
    assert.throws(()=>stmt.iterate(undefined),{code:'ERR_INVALID_ARG_TYPE'});
    const cursor=stmt.iterate('secret_fixture','$');
    assert.throws(()=>cursor.next(),{errcode:1});
  }finally{db.close();}
  const failures=logs().filter(r=>r.error);
  assert.deepEqual(failures.map(r=>r.operation),['open','exec','prepare.other','run.insert','iterate.select','iterate.select']);
  assert.deepEqual(failures.map(r=>r.sqliteCode),[undefined,1,1,2067,undefined,1]);
  assert.ok(failures.every(r=>r.database==='models'&&Number.isFinite(r.durationMs)&&r.durationMs>=0));
  assert.doesNotMatch(JSON.stringify(logs()),/fixture|:memory:|json_extract|malformed JSON|constraint failed/i);
});

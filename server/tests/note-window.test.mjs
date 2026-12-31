import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {ProfileRepository} from '../dist/business/profile-repository.js';

const zone='Asia/Shanghai',start=Date.parse('2032-01-02T15:00:00Z'),hour=3600000;
function fixture(t){
  t.mock.timers.enable({apis:['Date'],now:start});
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  repo.db.exec("INSERT INTO imports(digest,summary,life_summary,social_summary) VALUES('mock','{}','{}','{}')");
  repo.life.noteZone=()=>zone;
  repo.save('char','a',0,{name:'Sky'},randomUUID(),randomUUID());
  const desktop=text=>repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:randomUUID(),role:'a',
    expectedRevision:0,action:'save',payload:{text,createdAt:Date.now()}}]);
  const garden=(note,revision)=>repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:revision,
    value:{acceptedAt:1,garden:{dream:{enabled:true,recent:[{note,at:Date.now(),actions:['note']},
      ...repo.social.read('a','garden').couples[0]?.payload.garden.dream.recent??[]]}}}});
  return {repo,desktop,garden};
}

test('desktop and garden enforce separate local-day windows and rolling cooldowns in the write transaction',t=>{
  const {repo,desktop,garden}=fixture(t);
  desktop('Keep the blue umbrella.');
  garden('The moon is bright.',0);
  t.mock.timers.tick(hour);
  assert.throws(()=>desktop('Stars appeared.'),{code:'note_unavailable'});
  assert.throws(()=>garden('Sunrise!',1),{code:'note_unavailable'});
  t.mock.timers.tick(5*hour);
  assert.throws(()=>desktop('Keep that blue umbrella!'),{code:'note_unavailable'});
  desktop('Stars appeared.');
  garden('Sunrise!',1);
  t.mock.timers.tick(6*hour);
  desktop('Three buses passed.');
  assert.throws(()=>garden('It is raining.',2),{code:'note_unavailable'});
  t.mock.timers.tick(6*hour);
  assert.throws(()=>desktop('The piano sings.'),{code:'note_unavailable'});
  assert.deepEqual(repo.life.noteWindow('a','garden',zone,Date.now()).recent,['Sunrise!','The moon is bright.']);
  t.mock.timers.tick(7*24*hour);
  desktop('Keep the blue umbrella.');
  assert.deepEqual(repo.life.noteWindow('a','desktop',zone,Date.now()).recent,['Keep the blue umbrella.']);
});

test('rolled back writes consume no allowance and care without a note remains available',t=>{
  const {repo,desktop,garden}=fixture(t);
  assert.throws(()=>repo.transaction(()=>{desktop('A rainy night.');throw Error('cancel');}),/cancel/);
  desktop('A rainy night.');
  garden('Small orchids.',0);
  repo.social.saveRecord(randomUUID(),{domain:'couple',role:'a',id:'a',expectedRevision:1,
    value:{garden:{dream:{enabled:true,gift:'fern',recent:[{note:'Small orchids.',at:Date.now(),actions:['note']}]}}}});
  assert.equal(repo.life.noteWindow('a','garden',zone,Date.now()).available,false);
});

test('deleting a desktop note removes its wording from context but retains cooldown',t=>{
  const {repo,desktop}=fixture(t);
  desktop('Do not send this after deletion.');
  const row=repo.life.read().collections['desktop-note'][0];
  repo.life.fromPage(randomUUID(),[{domain:'desktop-note',id:row.id,role:'a',expectedRevision:1,action:'delete'}]);
  assert.deepEqual(repo.life.noteWindow('a','desktop',zone,Date.now()),{available:false,recent:[]});
  assert.doesNotMatch(JSON.stringify(repo.db.prepare('SELECT * FROM note_success').all()),/Do not send/);
});

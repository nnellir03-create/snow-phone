import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ProfileRepository} from '../dist/business/profile-repository.js';

function setup(t){
  const repo=new ProfileRepository(':memory:');
  t.after(()=>repo.close());
  const {db,conversations:c}=repo;
  db.exec(`INSERT INTO profiles VALUES('char','A',0,1,'{}'),('char','B',1,1,'{}');
    INSERT INTO imports(digest,summary,conversation_summary) VALUES('test','{}','{}')`);
  const save=(command,role='A',operation=randomUUID())=>c.saveMessages(role,operation,command);
  const user=(id,createdAt,role)=>save({action:'append',messages:[{id,profile:{author:'user',text:id,turnId:id,createdAt}}]},role);
  const reply=(attemptId,ids)=>ids.map((id,i)=>({id,profile:{author:'char',text:id,turnId:'u',attemptId,createdAt:200+i}}));
  const entries=()=>db.prepare("SELECT * FROM chat_entries WHERE chat_id='private:A' ORDER BY sent_at,entry_id").all();
  return {db,c,save,user,reply,entries};
}

test('One timestamped entry per reply, stable through paging, edits, operation replay and regeneration',t=>{
  const {db,c,save,user,reply,entries}=setup(t);
  db.exec(`CREATE TEMP TRIGGER require_reply_entry BEFORE INSERT ON main.messages
    WHEN NEW.author='char' AND NOT EXISTS(SELECT 1 FROM chat_entries
      WHERE chat_id='private:'||NEW.role_id AND entry_id='reply:'||NEW.attempt_id)
    BEGIN SELECT RAISE(ABORT,'missing whole reply'); END`);
  user('u',100);user('other',100,'B');
  const source={id:'u',revision:1},op=randomUUID();
  const cmd={action:'append',source,messages:reply('attempt',['z','a','b'])};
  save(cmd,'A',op);save(cmd,'A',op);
  assert.deepEqual(entries().map(r=>[r.entry_id,r.sent_at]),[['message:u',100],['reply:attempt',200]]);
  const head=c.list('A',2);
  assert.deepEqual(head.items.map(r=>r.id),['u','z']);
  assert.deepEqual(c.list('A',2,head.next).items.map(r=>r.id),['a','b']);
  assert.throws(()=>c.list('B',2,head.next));
  save({action:'edit',target:{id:'a',revision:1},patch:{text:'updated'}});
  assert.equal(c.get('A','a').profile.text,'updated');
  assert.throws(()=>save({action:'edit',target:{id:'a',revision:2},patch:{timestamp:7}}));
  const replaces=c.list('A',10).items.slice(1).map(({id,revision})=>({id,revision}));
  const replacement=reply('second',['z','new']);
  replacement[0].profile.createdAt=900;
  save({action:'regenerate',source,replaces,messages:replacement});
  assert.deepEqual(c.list('A',10).items.map(r=>[r.id,r.profile.createdAt]),[['u',100],['z',200],['new',200]]);
  assert.throws(()=>save(cmd),{code:'business_attempt_already_saved'});
  assert.equal(entries().filter(r=>r.entry_id==='reply:second'&&r.sent_at===200).length,1);
});
test('Chronological pages handle equal times, ISO dates, a removed cursor and withdrawn payloads',t=>{
  const {c,save,user,entries}=setup(t);
  user('later',500);user('first',100);user('same',100);user('iso','1970-01-01T00:00:00.300Z');
  const first=c.list('A',1);
  assert.equal(first.items[0].id,'first');
  save({action:'delete',target:{id:'first',revision:1}});
  assert.deepEqual(c.list('A',5,first.next).items.map(r=>r.id),['same','iso','later']);
  save({action:'withdraw',targets:[{id:'same',revision:1}]});
  assert.equal(c.get('A','same').profile.revoked,true);
  assert.equal(entries().find(r=>r.entry_id==='message:same').sent_at,100);
});
test('A failed batch rolls back both the entry and all message parts',t=>{
  const {c,save,user,reply,entries}=setup(t);
  user('u',100);
  assert.throws(()=>save({action:'append',source:{id:'u',revision:1},messages:reply('failed',['new','u'])}));
  assert.equal(entries().length,1);
  assert.deepEqual(c.list('A',10).items.map(r=>r.id),['u']);
});

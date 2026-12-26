import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {archivedPage} from '../dist/business/account-history.js';

test('one archive page resolves repeated, revoked, absent and other-role quotes in one read',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE account_history_messages(id TEXT PRIMARY KEY,role_id TEXT,ordinal INTEGER,bubble INTEGER,payload TEXT)');
  const insert=db.prepare('INSERT INTO account_history_messages VALUES(?,?,?,0,?)');
  insert.run('other','b',1,'{}');
  insert.run('ok','a',1,'{}');
  insert.run('gone','a',2,'{"revoked":true}');
  const ids=['ok','gone','missing','other'];
  for(let i=0;i<100;i++)insert.run('m'+i,'a',i+3,JSON.stringify({replyToId:ids[i%4],replyToContent:'原文 '+i}));
  let reads=0;
  const prepare=db.prepare.bind(db);
  db.prepare=sql=>{
    const stmt=prepare(sql);
    for(const method of ['get','all','iterate']){
      const run=stmt[method].bind(stmt);
      stmt[method]=(...args)=>{reads++;return run(...args);};
    }
    return stmt;
  };
  const page=archivedPage(db,'a',100);
  assert.equal(page.total,102);
  assert.equal(page.items.length,100);
  page.items.forEach(({profile},i)=>assert.equal(profile.replyToContent,i%4===0?'原文 '+i:undefined));
  assert.equal(reads,4,'schema, count, page, quote visibility');
  reads=0;
  const end=archivedPage(db,'a',100,page.next);
  assert.deepEqual(end.items.map(row=>row.id),['ok','gone']);
  assert.equal(reads,4,'schema, count, cursor, page without quotes');
  db.exec(`UPDATE account_history_messages SET payload='{"revoked":true}' WHERE id='ok'`);
  assert.ok(archivedPage(db,'a',100).items.every(({profile})=>!('replyToContent' in profile)));
});

test('timeline formats only notices in the requested interval, including tied legacy entries',()=>{
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const source=html.slice(html.indexOf('function inlineHistory('),html.indexOf('function historyThread('));
  const formatted=[];
  const render=key=>{formatted.push(key);return key;};
  const inline=runInNewContext(source+'\ninlineHistory',{
    orderedDiaries:()=>[{day:'A',legacyEntries:[1,2,2,4]},{day:'B',time:5}],
    diaryMoment:(_,time)=>time,diaryTime:entry=>entry.time,diaryNotice:entry=>render(entry.day),
    chatSignedNotes:()=>[{time:1,id:'X'},{time:2,id:'Y'},{time:4,id:'Z'}],signedNoteNotice:render
  });
  assert.equal(inline({},[],2,4,[]),'AAY');
  assert.deepEqual(formatted,['A','A','Y']);
});

test('the account release check requires the standard diary notice without diary contents in inline history',()=>{
  const html=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
  const inline=html.split('function inlineHistory(')[1].split('function historyThread(')[0];
  for(const field of ['entry.text','part.periods','part.overallMood'])assert.ok(!inline.includes(field));
  assert.ok(inline.includes('diaryNotice(entry)'));
  assert.ok(html.includes('class="chat-diary-notice"'));
});

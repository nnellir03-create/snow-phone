import test from 'node:test';
import assert from 'node:assert/strict';
import {rankMidterm} from '../dist/memory/midterm-match.js';

const hour=3600000,now=Date.parse('2026-12-24T17:00:00Z');
const row=(text,hours)=>Object.freeze({text,createdAt:now-hours*hour});

test('specific topics, names and contiguous phrases outrank recency',()=>{
  const rows=[row('周五要去医院复查',72),row('周五下雨了',1)];
  assert.deepEqual(rankMidterm('明天又要去医院了',[],rows,now),[0]);
  assert.deepEqual(rankMidterm('小橙最近怎么样？',[],[row('小橙搬家了',5)],now),[0]);
  assert.deepEqual(rankMidterm('Blue scarf?',[],[
    row('Blue shoes and a pink scarf',2),row('The ＢＬＵＥ scarf is ready.',45)
  ],now),[1,0]);
  assert.deepEqual(rankMidterm('How is Ann?',[],[row('Anna made plans',1),row('ANN left',2)],now),[1]);
});

test('recent context breaks ties but cannot by itself justify a recall',()=>{
  const rows=[row('旅行计划是在京都',1),row('奈良的旅行安排',72),row('奈良的天气',4)];
  const recent=['想去奈良'];
  assert.deepEqual(rankMidterm('上次旅行怎样了？',recent,rows,now),[1,0]);
  for(const text of ['今天怎么样呀','你好，谢谢！','上次那件事还记得吗','前几天聊的那件事','好久不见',
    'What about yesterday?', 'Hello there!', 'How are you doing?', '🍃','']){
    assert.deepEqual(rankMidterm(text,recent,[...rows,row(text,1)],now),[]);
  }
  assert.deepEqual(rankMidterm('What about the concert?',recent,rows,now),[]);
});

test('day hints use the authorized local date, never override a missing topic',()=>{
  const rows=[row('医院',0.5),row('医院',2),row('医院',26)];
  assert.deepEqual(rankMidterm('昨天去医院了',[],rows,now,480),[1,0,2]);
  assert.deepEqual(rankMidterm('昨天去医院了',[],rows,now,0),[2,0,1]);
  assert.deepEqual(rankMidterm('昨天去医院了',[],rows,now),[0,1,2]);
  assert.deepEqual(rankMidterm('昨天去图书馆了',[],rows,now,480),[]);
});

test('repeating a generic term cannot defeat the frequency filter',()=>{
  const rows=Array.from({length:20},(_,i)=>row('update update update',i));
  rows.push(row('A passport update',100));
  assert.deepEqual(rankMidterm('passport update',[],rows,now),[20]);
  assert.deepEqual(rankMidterm('update update update',[],rows,now),[]);
});

test('greetings cannot match incidental details in unrelated dialogue',()=>{
  assert.deepEqual(rankMidterm('How is it going?',[],[row('I am going to the hospital.',1)],now),[]);
  assert.deepEqual(rankMidterm('How is the hospital visit going?',[],[row('Going to the hospital.',1)],now),[0]);
  for(const [message,past] of [['你还好吗','还好，那张卡没丢'],['今天过得怎么样呀？','我考试过得很轻松'],
    ['Thank you so much','I spent too much at the store.']]){
    assert.deepEqual(rankMidterm(message,[],[row(past,5)],now),[]);
  }
});

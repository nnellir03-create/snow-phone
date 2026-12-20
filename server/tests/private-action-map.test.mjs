import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {AppToolPolicy,toolGuide} from '../dist/core/app-tool-policy.js';
import {domain} from '../dist/core/tool-selection.js';

const page=readFileSync(new URL('../../小手机.html',import.meta.url),'utf8');
const parent=new Map([
  ['calendar.create','calendar.read'],['relationship.date.read','calendar.read'],['garden.care','garden.read'],
  ['notes.append','notes.read'],['book.position.read','book.annotate'],['diary.read','character.schedule.read'],
  ['habits.read','character.schedule.read'],['moments.read','moments.publish']
]);
test('PRIVATE action map pairs every schema with its role grant, audit label and page handler',()=>{
  const rows=toolGuide(),owner={id:'test',expiresAt:86400};
  const keys=new Set();
  const labels=page.slice(page.indexOf('const activityNames='),page.indexOf('const outcomeNames='));
  const handlers=page.slice(page.indexOf('const privateReads='),page.indexOf('async function changeAppBatch('));
  for(const item of rows){
    const key=item.name+'/'+(item.variant||'');
    assert.ok(!keys.has(key),key);
    keys.add(key);
    assert.ok(domain(item.name),key);
    assert.ok(item.inputs?.properties&&item.result&&item.rules,key);
    assert.ok(labels.includes(item.name+':['),key);
    assert.ok(handlers.includes("'"+item.name+"'")||handlers.includes(item.name+':'),key);
    const grant=parent.get(item.permission)??item.permission;
    const live=new Set([grant]);
    const policy=new AppToolPolicy(()=>1,false,undefined,undefined,{read:id=>id==='a'?[...live]:[]});
    const allowed=policy.resume(owner,'page-a','a').reference;
    assert.equal(policy.resume(owner,'page-b','b').reference,null);
    assert.ok(allowed,key);
    policy.requireAllowed(owner,allowed,[item.name]);
    live.clear();
    assert.throws(()=>policy.requireAllowed(owner,allowed,[item.name]),{code:'app_tool_permission_denied'});
  }
  assert.equal(keys.size,55);
});

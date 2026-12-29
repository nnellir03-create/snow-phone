import {test} from 'node:test';
import assert from 'node:assert/strict';
import {appSource,declaration} from './app-source.mjs';
import {AppToolPolicy,toolGuide} from '../dist/core/app-tool-policy.js';
import {domain} from '../dist/core/tool-selection.js';

const parent=new Map([
  ['calendar.create','calendar.read'],['relationship.date.read','calendar.read'],['garden.care','garden.read'],
  ['notes.append','notes.read'],['book.position.read','book.annotate'],['diary.read','character.schedule.read'],
  ['habits.read','character.schedule.read'],['moments.read','moments.publish']
]);
test('PRIVATE action map pairs every schema with its role grant, audit label and page handler',()=>{
  const rows=toolGuide(),owner={id:'test',expiresAt:86400};
  const keys=new Set();
  const labels=declaration('activity','activityNames');
  const handlers=[declaration('app-reads','privateReads'),appSource('private-actions'),appSource('app-tools')];
  for(const item of rows){
    const key=item.name+'/'+(item.variant||'');
    assert.ok(!keys.has(key),key);
    keys.add(key);
    assert.ok(domain(item.name),key);
    assert.ok(item.inputs?.properties&&item.result&&item.rules,key);
    assert.ok(labels.includes(item.name+':['),key);
    const registered=handlers.some(source=>source.includes("'"+item.name+"'")||source.includes(item.name+':'));
    // Historical receipts retain their policy and audit labels, but cannot operate the retired pot.
    assert.equal(registered,!['tend_shared_plant','manage_shared_garden'].includes(item.name),key);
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

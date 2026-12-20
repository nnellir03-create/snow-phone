import test from 'node:test';
import assert from 'node:assert/strict';
import {ManagedBudget} from '../dist/business/managed-budget.js';

test('owner authorization accepts the foreground model ID without changing the provider or permissions',()=>{
  const owner={owner:true,permit:()=>false,now:Date.now};
  const preview=model=>ManagedBudget.prototype.preview.call(owner,{
    enabled:true,zone:'Asia/Hong_Kong',source:'fixture',tasks:['idle'],roles:{a:['idle']},
    config:4,base:'https://example.invalid/',protocol:'openai-compatible',model,
    expires:Number.MAX_SAFE_INTEGER,money:null,calls:null,risk:'explicit-unlimited',
    tariff:{kind:'unknown',confirmed:false,noFallback:true,version:3,currency:'CNY',
      input:0,output:0,cached:0,reasoning:0,tier:0,minimum:0,perRequest:0}
  });
  for(const id of ['[group]sample-model','sample-model','org/model:latest','[分组]模型 A','x'.repeat(200)]){
    const policy=preview(' '+id+' ');
    assert.equal(policy.model,id);
    assert.equal(policy.base,'https://example.invalid/');
    assert.deepEqual(policy.roles,{a:['idle']});
  }
  for(const id of ['','  ','x'.repeat(201),'a\0b','a\nb','a\u007fb'])assert.throws(()=>preview(id),{name:'ZodError'});
});

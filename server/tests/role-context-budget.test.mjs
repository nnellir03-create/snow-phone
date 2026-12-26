import assert from 'node:assert/strict';
import test from 'node:test';
import {outreachContext} from '../dist/context.js';

const text='  人设🌿\n原文  ';
const oversized='字'.repeat(5600);
test('managed requests omit complete optional sections without touching source turns or the persona',()=>{
  const source={character:{name:text,userPersona:oversized},history:[{text:oversized},{text}],
    insights:{value:text},worldbook:text,characterActivity:text};
  const snapshot=structuredClone(source);
  const result=outreachContext(source,'idle');
  assert.deepEqual(JSON.parse(result.request),{character:{name:text},history:[{text}]});
  assert.deepEqual(source,snapshot);
});
test('the final message is mandatory for idle only, and the account request retains its larger allowance',()=>{
  const source={character:{name:text},history:[{text:oversized}]};
  assert.equal(outreachContext(source,'idle'),undefined);
  for(const trigger of ['habit','event'])assert.deepEqual(outreachContext(source,trigger).payload.history,[]);
  assert.deepEqual(JSON.parse(outreachContext(source).request),source);
  assert.equal(outreachContext({character:{name:oversized},history:[{text}]},'event'),undefined);
});

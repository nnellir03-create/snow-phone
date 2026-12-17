import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const file=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
test('private startup explicitly selects production workers',()=>{
  assert.match(file('server/src/core/index.ts'),/productionHost\(/);
});
test('model connector is separate from private ingress and has no network namespace access',()=>{
  const overlay=file('compose.background.yaml');
  assert.match(overlay,/network_mode: none/);
  assert.match(overlay,/\/run\/sp-out/);
  assert.doesNotMatch(overlay,/ports:|SP_F2_TEST/);
});
import {productionRequested} from '../dist/core/production-host.js';
export const env={SP_SCOPE:'prod',SP_BACKGROUND:'private-v1',SP_PRIVATE_MODE:'unix',SP_PRIVATE_ORIGIN:'https://private.example'};
test('no implicit or mixed startup',()=>{
  assert.equal(productionRequested({}),false);
  assert.equal(productionRequested(env),true);
  for(const extra of [{SP_SCOPE:'test'},{SP_PRIVATE_MODE:'tcp'},{SP_F2_TEST:'1'},{SNOW_PHONE_SYNTHETIC_ONLY:'1'},
    {SNOW_PHONE_CORE_TAILNET:'1'},{SP_BACKGROUND:'on'}])assert.throws(()=>productionRequested({...env,...extra}));
});

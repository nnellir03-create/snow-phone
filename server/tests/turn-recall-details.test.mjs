import assert from 'node:assert/strict';
import test from 'node:test';
import {probePhone} from '../../tests/phone-fixture.cjs';
import {openAccount,origin} from './web-account-fixture.mjs';

const diagnostics={elapsedMs:83,lookup:'ok',semantic:'ready',raw:4,filtered:1,regular:0,materials:0,
  dialogue:0,tools:0,duplicate:0,present:0,budget:0,count:0,lexical:3,semanticHits:2};

async function menu(t,language){
  const {page}=await openAccount(t,{roles:[{id:'a',name:'Person',permissions:{}}],user:{name:'User'},
    messages:[],settings:{systemLanguage:language}},html=>probePhone(html,
    'globalThis.fixture={state,go,messageMenu};',{
      'message-actions.js':source=>source.replace('async function showTurnMemory(m){',`async function showTurnMemory(m){
        const memoryPreview={binding:async role=>({role})};
        const modelClient=()=>({memoryRequest:async(path,{ref,operation})=>{
          if(path!=='action'||ref.role!=='a'||operation.action!=='turn'||operation.message!==m.id)throw Error();
          return globalThis.receipt;
        }});`)
    }));
  await page.setViewportSize({width:320,height:680});
  await page.goto(origin,{waitUntil:'networkidle'});
  await page.evaluate(language=>{
    const {state,go,messageMenu}=globalThis.fixture;
    const message={id:crypto.randomUUID(),role:'a',author:'char',text:'Hello',createdAt:Date.now()};
    state.messages.push(message);
    go('chat','a');
    state.settings.systemLanguage=language;
    messageMenu(message);
  },language);
  assert.equal(await page.locator('[data-message=turnMemory] .message-action-label').textContent(),language==='en'?'Turn memories':'本轮记忆');
  const panel=page.locator('dialog.turn-memory-dialog[open]'),status=panel.locator('.message-status');
  assert.equal(await page.locator('.turn-recall-details').count(),0);
  const show=async receipt=>{
    if(await panel.count()){
      await panel.locator('[data-message=close]').tap();
      await panel.waitFor({state:'detached'});
      assert.equal(await page.locator('.message-dialog[open]').count(),0);
      await page.evaluate(()=>globalThis.fixture.messageMenu(globalThis.fixture.state.messages.at(-1)));
    }
    await page.evaluate(value=>{globalThis.receipt=value},receipt);
    await page.locator('[data-message=turnMemory]').tap();
    await panel.waitFor({timeout:5000});
    await page.locator('.turn-memory-dialog[open][aria-busy=false]').waitFor({timeout:5000});
    assert.equal(await page.locator('dialog[open] .message-actions').count(),0);
    assert.equal(await page.locator('dialog.message-dialog').count(),1);
    assert.equal(await panel.getAttribute('aria-label'),language==='en'?'Turn memories':'本轮记忆');
    assert.ok(await panel.evaluate(el=>el.getBoundingClientRect().bottom<=globalThis.innerHeight+1));
  };
  return {page,panel,status,show,details:panel.locator('details')};
}

test('The separate turn window discards late replies and scrolls long evidence below its fixed header',async t=>{
  const {page,panel,show,details}=await menu(t,'zh-CN');
  await page.evaluate(()=>{globalThis.receipt=new Promise(resolve=>{globalThis.finishTurn=resolve});});
  await page.locator('[data-message=turnMemory]').tap();
  await panel.locator('.message-status').filter({hasText:'正在读取…'}).waitFor({timeout:5000});
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'detached'});
  await page.evaluate(()=>globalThis.fixture.messageMenu(globalThis.fixture.state.messages.at(-1)));
  await show({recorded:true,items:[{title:'长记忆',text:'晨间散步。'.repeat(260)}],diagnostics:{...diagnostics,eligible:899,vectorReady:812}});
  await page.evaluate(()=>globalThis.finishTurn({recorded:true,items:[{title:'Old reply',text:'Wrong turn'}]}));
  await details.locator('summary').tap();
  await details.locator('dl').last().waitFor();
  assert.match(await details.textContent(),/812\s*\/\s*899/);
  // Wait for the shared disclosure transition before measuring the final scroll range.
  await page.waitForFunction(()=>{
    const open=globalThis.document.querySelector('.turn-recall-details[open]');
    return open&&open.getBoundingClientRect().bottom>=open.lastElementChild.getBoundingClientRect().bottom-1;
  },undefined,{timeout:5000});
  await details.locator('dd').last().scrollIntoViewIfNeeded();
  assert.doesNotMatch(await panel.innerText(),/Old reply|Wrong turn/);
  assert.ok(await panel.evaluate(el=>{
    const scroll=el.querySelector('.turn-memory-panel');
    const top=el.querySelector('.sheet-header').getBoundingClientRect();
    const last=el.querySelector('details dl:last-child').getBoundingClientRect();
    return scroll.scrollTop>0&&top.top>=0&&top.bottom<=last.top&&last.bottom<=globalThis.innerHeight+1;
  }));
  await panel.locator('[data-message=close]').tap();
  await panel.waitFor({state:'detached'});
  assert.equal(await page.locator('dialog[open]').count(),0);
});

test('A partial turn exposes stalled ordinary recall even when a reference was injected',async t=>{
  const {panel,details,show}=await menu(t,'zh-CN');
  await show({recorded:true,items:[{title:'资料',text:'Visible passage'}],
    diagnostics:{...diagnostics,lookup:'timeout',semantic:'unavailable',raw:0,filtered:0,lexical:0,semanticHits:0,
      materials:1,extra:'Do not render'}});
  assert.equal(await panel.locator('[data-turn-memory]').count(),1);
  assert.match(await panel.innerText(),/Visible passage/);
  assert.equal(await panel.getByRole('region',{name:'本轮记忆'}).locator('[data-turn-memory] ~ details.turn-recall-details').count(),1);
  assert.equal(await panel.locator('details.turn-recall-details ~ [data-turn-memory]').count(),0);
  assert.equal(await details.count(),1);
  assert.equal(await details.evaluate(el=>el.open),false);
  const summary=details.locator('summary');
  assert.match(await summary.innerText(),/超时/);
  await summary.tap();
  await details.locator('dl').first().waitFor();
  const text=await details.innerText();
  assert.match(text,/普通长期记忆\s*0/);
  assert.match(text,/参考资料\s*1/);
  assert.match(text,/语义检索\s*不可用/);
  assert.match(text,/83\s*ms/);
  assert.doesNotMatch(text,/Do not render|没有匹配/);
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await show({recorded:true,items:[],reason:'no_match'});
  assert.equal(await details.count(),0);
  assert.equal(await panel.locator('[data-turn-memory]').count(),0);
});

test('Empty, warming and completed turns keep separate bilingual diagnostics without revealing hidden sources',async t=>{
  const {panel,details,show,status}=await menu(t,'en');
  await show({recorded:true,items:[],reason:'unavailable',diagnostics:{...diagnostics,lookup:'warming',semantic:'skipped'}});
  assert.equal(await panel.getByRole('region',{name:'Turn memories'}).locator('details.turn-recall-details').count(),1);
  assert.equal(await details.count(),1);
  assert.match(await details.locator('summary').innerText(),/warming|not ready/i);
  assert.doesNotMatch(await status.innerText(),/no memories matched/i);
  await show({recorded:true,items:[],reason:'no_match',diagnostics:{...diagnostics,lookup:'privacy',semantic:'skipped',
    raw:0,filtered:0,lexical:0,semanticHits:0}});
  assert.match(await status.innerText(),/skipped for privacy/i);
  assert.doesNotMatch(await status.innerText(),/no memories matched/i);
  await show({recorded:true,items:[],reason:'no_match',diagnostics:{...diagnostics,raw:0,filtered:0,lexical:0,semanticHits:0}});
  assert.match(await status.innerText(),/no memories matched/i);
  assert.equal(await details.evaluate(el=>el.open),false);
  await show({recorded:true,items:[{title:'Example',text:'Current source'}],diagnostics:{...diagnostics,
    regular:1,dialogue:2,tools:3,budget:4,present:5,count:6,duplicate:7}});
  await details.locator('summary').tap();
  await details.locator('dl').first().waitFor();
  const text=await details.innerText();
  for(const expected of [/long-term memories\s*1/i,/7.day.{0,20}\s*2/i,/tool reads\s*3/i,
    /budget\s*4/i,/in (the )?conversation\s*5/i,/item limit\s*6/i,/duplicates\s*7/i])assert.match(text,expected);
  assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await show({recorded:true,items:[],reason:'changed'});
  assert.match(await status.innerText(),/original version/i);
  assert.equal(await details.count(),0);
  assert.doesNotMatch(await panel.innerText(),/Current source/);
});

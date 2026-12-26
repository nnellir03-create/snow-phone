import assert from 'node:assert/strict';
import test from 'node:test';
import {openAccount,origin} from './web-account-fixture.mjs';

for(const action of ['close','leave','replace'])test('an accepted discussion stays with its original passage on '+action,async t=>{
  const {page,authority:{repo}}=await openAccount(t,{
    roles:['a','b'].map(id=>({id,name:'Synthetic '+id,permissions:{}})),messages:[],settings:{systemLanguage:'en'}
  },html=>html.replace('async function save(avatarUpdate){',`
    globalThis.startDiscussion=async()=>{
      const book={id:'sample',format:'txt',title:'Example',text:'Original passage. Later passage.',chapters:[]};
      await useBookStore('readwrite',store=>store.put(book));
      Object.assign(book,{charId:'a',openedAt:Date.now(),anchor:0,progress:0.1,discussion:[]});
      bookShelf=[book];bookCurrent=book;
      await saveCurrentBook(book);
      const panel=document.createElement('aside');
      panel.id='bookChat';
      view.append(panel);
      bookPagination={rememberSelection(){},passage:()=>({anchor:0,start:0,end:17,excerpt:'Original passage.'})};
      showBookDiscussion(book);
      const form=panel.querySelector('form');
      globalThis.discussionDone=()=>!form.querySelector('button').disabled;
      globalThis.leaveDiscussion=action=>{
        if(action==='close')return closeBookDiscussion();
        if(action==='replace')book.charId='b';
        bookCurrent=null;bookPagination=null;panel.remove();
      };
    };
    async function save(avatarUpdate){`));
  await page.addInitScript(()=>{globalThis.snowTaskSupport=true;});
  await page.route('**/api/accounts/tasks',route=>route.fulfill({json:{pending:false}}));
  const start=Promise.withResolvers(),release=Promise.withResolvers(),requests=[];
  await page.route('**/api/v1/b2/language/book-discussion',async route=>{
    const {attemptId,turnId,input}=route.request().postDataJSON();
    requests.push(input.app.excerpt);
    start.resolve();
    await release.promise;
    return route.fulfill({json:{attemptId,turnId,text:'Original answer'}});
  });
  await page.goto(origin);
  await page.locator('#dock [data-go=messages]').waitFor();
  await page.evaluate(()=>globalThis.startDiscussion());
  await page.locator('#bookChat input').fill('Original question');
  await page.locator('#bookChat button[type=submit]').tap();
  try{
    await start.promise;
    await page.evaluate(value=>globalThis.leaveDiscussion(value),action);
  }finally{release.resolve();}
  await page.waitForFunction(()=>globalThis.discussionDone());
  assert.deepEqual(requests,['Original passage.']);
  const rows=repo.library.readBook('sample').discussion;
  assert.deepEqual(rows.map(({anchor,charId,question,answer})=>({anchor,charId,question,answer})),
    action==='replace'?[]:[{anchor:0,charId:'a',question:'Original question',answer:'Original answer'}]);
});

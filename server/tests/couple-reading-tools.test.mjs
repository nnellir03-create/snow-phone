import test from 'node:test';
import assert from 'node:assert/strict';
import {coupleReadingTools} from '../dist/core/couple-reading-tools.js';

test('Shared space contracts select only bound resources and never accept role or message overrides',()=>{
  const calls={
    couple_question:{question:'Which detail made your day?'},
    keep_message:{comment:'I want to remember this.'},
    get_couple_overview:{},read_garden_journal:{},
    comment_garden_harvest:{species:'lemon',comment:'Our first harvest.'},read_shared_discussion:{}
  };
  assert.deepEqual(coupleReadingTools.map(t=>t.name).sort(),Object.keys(calls).sort());
  for(const tool of coupleReadingTools){
    assert.equal(tool.permission,tool.pack==='reading'?'book.annotate':'garden.read');
    assert.equal(tool.input.safeParse(calls[tool.name]).success,true,tool.name);
    for(const key of ['role','messageId','bookId','userNote','operation'])
      assert.equal(tool.input.safeParse({...calls[tool.name],[key]:'other'}).success,false,tool.name);
    assert.equal(tool.output.safeParse({status:'ok',raw:'unrequested'}).success,false);
    if(tool.risk===3)assert.equal(tool.output.safeParse({status:'ok'}).success,true);
  }
  const contract=name=>coupleReadingTools.find(t=>t.name===name);
  assert.equal(contract('keep_message').input.safeParse({}).success,true);
  assert.equal(contract('keep_message').input.safeParse({comment:' '.repeat(10)}).success,false);
  assert.equal(contract('couple_question').input.safeParse({question:'a'.repeat(401)}).success,false);
  assert.equal(contract('comment_garden_harvest').input.safeParse({species:'other',comment:'test'}).success,false);
  assert.equal(contract('read_shared_discussion').output.safeParse({status:'ok',entries:[
    {question:'Our passage',answer:'The same passage',charId:'other'}]}).success,false);
});

test('the shared invitation tool accepts the character’s answer format and rejects arbitrary modes',()=>{
  const schema=coupleReadingTools.find(tool=>tool.name==='couple_question').input;
  const question='Could you show me the new flowers?';
  for(const kind of ['answer','photo'])assert.deepEqual(schema.parse({question,kind}),{question,kind});
  for(const kind of ['guess','file',''])assert.equal(schema.safeParse({question,kind}).success,false);
});

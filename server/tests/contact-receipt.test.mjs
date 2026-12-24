import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fastify from 'fastify';
import {ProfileRepository} from '../dist/business/profile-repository.js';
import {registerPageRoutes} from '../dist/business/page-routes.js';
import {outreachApps} from '../dist/core/outreach-apps.js';
import {issueContactNote} from '../dist/core/contact-receipt.js';

function fixture(t){
  const repo=new ProfileRepository(':memory:');
  const app=fastify();
  t.after(async()=>{await app.close();repo.close();});
  repo.db.exec("INSERT INTO imports(digest,summary,apps_summary,conversation_summary) VALUES('mock','{}','{}','{}')");
  const grants=repo.appGrants(true);
  repo.apps.apply(randomUUID(),{action:'edit',kind:'app',id:'settings',revision:0,value:{toggle0:true,behavior4:true}});
  for(const role of ['a','b']){
    repo.save('char',role,0,{name:role,nickname:'Writer '+role,remark:'Ignored old remark',permissions:{0:true}},randomUUID(),randomUUID());
    grants.allow(role,'notes.read');
  }
  const generation=randomUUID();
  repo.watermark=repo.pageHead=()=>({generation,sequence:0});
  repo.library={attachPageMedia(){}};
  const access={authorize(){},authorizedSession:req=>({id:req.headers['x-owner']})};
  app.setErrorHandler((err,req,reply)=>reply.code(err.status||500).send({error:err.code||err.message}));
  registerPageRoutes(app,access,repo,{bindSignedNotes(){},allowSignedNote(){return false;}});
  const issue=(verify=()=>{})=>issueContactNote(repo,'one','a',randomUUID(),{title:'Packing',text:'Bring a cap.'},verify);
  const put=(changes,owner='one')=>app.inject({method:'PUT',url:'/api/v1/business/page',headers:{'x-owner':owner},
    payload:{generation,sequence:0,changes}});
  const read=table=>repo.db.prepare('SELECT payload FROM '+table+' WHERE deleted=0').all().map(r=>JSON.parse(r.payload));
  return {repo,grants,issue,put,read};
}
function batch(note){
  const {id,authorRole:role}=note;
  const profile={id,role,author:'char',kind:'proactive',createdAt:note.createdAt,text:'Ready.'};
  return [
    {type:'app',body:{operationId:randomUUID(),command:{kind:'note',action:'edit',revision:0,id,value:note,remove:false}}},
    {type:'note-order',body:{operationId:randomUUID(),ids:[id]}},
    {type:'messages',body:{operationId:randomUUID(),role,command:{action:'append',messages:[{id,profile}]}}}
  ];
}

test('Only a matching proactive message and its exact note commit, once',async t=>{
  const {issue,put,read}=fixture(t);
  let checks=0;
  const note=issue(()=>{checks++;});
  assert.equal(checks,1);
  assert.equal(note.authorName,'Writer a');
  assert.equal(note.body,'Bring a cap.');
  assert.equal(note.sourceTurn,note.id);
  assert.equal(note.source,'idle');
  const changes=batch(note);
  const result=await put(changes);
  assert.equal(result.statusCode,200,result.body);
  assert.equal(checks,2);
  assert.deepEqual(read('notes'),[note]);
  assert.equal(read('messages')[0].id,note.id);
  assert.ok((await put(changes)).statusCode>=400);
  assert.equal((await put(batch(note))).statusCode,403);
  assert.equal(read('messages').length,1);
});
test('A contact receipt cannot cross accounts or sessions, change authors, change content or stand alone',async t=>{
  const {issue,put,read}=fixture(t),other=fixture(t);
  const note=issue();
  assert.equal((await other.put(batch(note))).statusCode,403);
  assert.equal((await put(batch(note),'two')).statusCode,403);
  for(const patch of [{sourceOperation:randomUUID()},{body:'Changed'},{authorRole:'b'},{authorName:'Someone else'},{extra:true}]){
    assert.equal((await put(batch({...note,...patch}))).statusCode,403);
  }
  assert.equal((await put(batch(note).slice(0,2))).statusCode,403);
  const wrong=batch(note);
  wrong[2].body.role='b';
  assert.equal((await put(wrong)).statusCode,403);
  const second=batch(note);
  second.push(batch(issue())[0]);
  assert.equal((await put(second)).statusCode,403);
  assert.deepEqual(read('notes'),[]);
  assert.deepEqual(read('messages'),[]);
});
test('Permission changes, stale snapshots and expired receipts block the whole page write',async t=>{
  const {grants,issue,put,read}=fixture(t);
  const revoked=issue();
  grants.remove('a','notes.read');
  assert.throws(()=>issue());
  grants.allow('a','notes.read');
  assert.equal((await put(batch(revoked))).statusCode,403);
  let valid=true;
  const stale=issue(()=>{if(!valid)throw Object.assign(new Error('stale'),{status:403});});
  valid=false;
  assert.equal((await put(batch(stale))).statusCode,403);
  const old=issue();
  t.mock.method(Date,'now',()=>old.createdAt+61000);
  assert.equal((await put(batch(old))).statusCode,403);
  assert.deepEqual(read('messages'),[]);
  assert.deepEqual(read('notes'),[]);
});
test('A failed page transaction rolls back the note and message together',async t=>{
  const {issue,put,read}=fixture(t);
  const changes=batch(issue());
  changes[1].body.ids=[];
  assert.equal((await put(changes)).statusCode,409);
  assert.deepEqual(read('notes'),[]);
  assert.deepEqual(read('messages'),[]);
});

test('The real outreach tool stages data until delivery and checks the saved role again before commit',async t=>{
  const {repo,put,read}=fixture(t);
  // The shared garden is enabled by default. Its revision must remain
  // verifiable inside the single page transaction used to save a note.
  repo.db.exec("UPDATE imports SET social_summary='{}'");
  const deliver=()=>{
    const apps=outreachApps(repo,'a','UTC',Date.now(),{owner:'one',history:[{author:'user',text:'Swimming tomorrow.'}]});
    const call={name:'create_signed_note',arguments:{title:'Packing',text:'Bring a cap.'},callId:randomUUID()};
    assert.equal(apps.read(call).status,'pending_delivery');
    return apps.delivery(randomUUID()).note;
  };
  const stale=deliver();
  repo.save('char','a',1,{nickname:'Updated',remark:'Ignored old remark',permissions:{0:true}},randomUUID(),randomUUID());
  assert.equal((await put(batch(stale))).statusCode,403);
  const note=deliver();
  assert.deepEqual(read('notes'),[]);
  assert.equal(note.authorName,'Updated');
  assert.equal((await put(batch(note))).statusCode,200);
  const edit=batch({...note,body:'Updated by the user.'})[0];
  edit.body.command.revision=1;
  assert.equal((await put([edit])).statusCode,200);
  assert.equal(read('notes')[0].body,'Updated by the user.');
});

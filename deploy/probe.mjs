import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {openAuthority} from '/app/server/dist/business/authority.js';
import {ProfileService} from '/app/server/dist/business/profile-service.js';
import {BackgroundQueue} from '/app/server/dist/core/background.js';
import {MemoryWriter} from '/app/server/dist/memory/jobs.js';
import {ConfigRepository} from '/app/server/dist/b2/repository.js';
import {privateLocation} from '/app/server/dist/b2/location.js';
const phase=process.argv[2], seed=phase==='seed';
const a=await openAuthority('/state/business'),r=a.repo;
const cfg=new ConfigRepository(privateLocation());
assert.equal(cfg.voice.read().configs.length,0);
console.log('no voice configuration',cfg.voice.read().active);
if(seed)cfg.approve('https://synthetic.example/',0);
assert.equal(cfg.read().revision,1);
cfg.close();
const env=process.env;
const writer=new MemoryWriter(r,{root:env.SNOW_PHONE_MEMORY_ROOT,python:env.SNOW_PHONE_OB_PYTHON,server:env.SNOW_PHONE_OB_SERVER},{extract(){throw Error('no model')}});
const image=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de','hex');
try{
  if(seed){
    const s=new ProfileService(r);
    for(const id of ['user','alpha','beta'])s.save(id==='user'?'user':'char',id,0,{name:id},randomUUID());
    r.conversations.saveMessages('alpha',randomUUID(),{action:'append',messages:[{id:'one',profile:{author:'user',text:'synthetic'}}]});
    const file=await r.library.files.publishBytes(image,'image/png');
    r.library.registerUpload(file);
    r.library.setReference(randomUUID(),{kind:'profile',sub:'user',id:'user'},['avatar'],0,file);
    writeFileSync('/state/fixture.json',JSON.stringify({generation:a.generation,file}),{flag:'wx'});
  }
  const {generation,file}=JSON.parse(readFileSync('/state/fixture.json'));
  assert.equal(a.generation,generation);
  assert.deepEqual(readFileSync(await r.library.files.verify(file)),image);
  assert.equal(r.conversations.get('alpha','one').profile.text,'synthetic');
  assert.throws(()=>r.conversations.get('beta','one'));
  let calls=0;
  const queue=new BackgroundQueue(r,new Map([['test',{enabled:()=>true,allows:()=>true,run:()=>{calls++;return 'done'}}]]));
  const role=queue.forRole('alpha'),key={kind:'test',event:'one'};
  if(seed)assert.ok(role.schedule({...key,due:10}));
  else {
    const cpu=process.cpuUsage();
    queue.tick(20);queue.tick(21);
    assert.equal(calls,phase==='resume'?1:0);
    console.log('queue cpu us',process.cpuUsage(cpu),'peak bytes',readFileSync('/sys/fs/cgroup/memory.peak','utf8').trim());
  }
  assert.equal(role.query(key).state,seed?'pending':'done');
  writer.initialize();
  for(const id of ['alpha','beta'])await writer.manager.run(id,'probe',async ob=>{
    await ob.health();
    if(seed)await ob.hold('synthetic '+id,'Test','event',6,'synthetic');
    assert.deepEqual((await ob.list()).map(x=>x.content),['synthetic '+id]);
    assert.equal((await ob.search('synthetic')).length,1);
    console.log(id,ob.process.pid);
  });
  if(seed)new ProfileService(r).save('char','gamma',0,{name:'gamma'},randomUUID());
  console.log(phase,generation,'calls',calls,'PASS');
}finally{await writer.shutdown();r.close()}

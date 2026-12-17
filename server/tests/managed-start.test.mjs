import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {writeFile,readFile,rm,mkdir,copyFile} from 'node:fs/promises';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {createServer} from 'node:net';
import {openAuthority} from '../dist/business/authority.js';
import {seed,append,mock} from './managed-fixture.mjs';

for(const linuxDir of process.platform==='linux'?['snow-phone','nellie']:['snow-phone'])for(const enabled of [false,true]){
  test('isolated index startup '+linuxDir+' enabled='+enabled,async t=>{
    const a=await seed(enabled);
    append(a.repo,'a');
    await a.save();a.repo.close();a.models.close();
    if(process.platform!=='win32'){
      const folder=join(a.root,'.local','share',linuxDir,'config');
      await mkdir(folder,{recursive:true});
      await copyFile(a.file,join(folder,'language-model.sqlite3'));
    }
    const endpoint=await mock();
    const socket=createServer();
    await new Promise(r=>socket.listen(0,'127.0.0.1',r));
    const port=socket.address().port;
    await new Promise(r=>socket.close(r));
    const stop=join(a.root,'shutdown'),loader=join(a.root,'signal.mjs');
    await writeFile(loader,`import {existsSync} from 'node:fs';
      if(process.argv[1]?.replaceAll('\\\\','/').endsWith('/core/index.js')){
        const timer=setInterval(()=>{if(existsSync(process.env.TEST_STOP)){clearInterval(timer);process.emit('SIGTERM')}},100);
        timer.unref();
      }`);
    const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,ComSpec:process.env.ComSpec,
      TEMP:a.root,TMP:a.root,TMPDIR:a.root,HOME:a.root,USERPROFILE:a.root,APPDATA:a.root,LOCALAPPDATA:a.root,
      SNOW_PHONE_MUSIC_PORT:String(port),SNOW_PHONE_BUSINESS_ROOT:a.live,
      SNOW_PHONE_SYNTHETIC_PROOF:a.proof,SNOW_PHONE_SYNTHETIC_ONLY:'1',TEST_STOP:stop,
      SNOW_PHONE_SYNTHETIC_PORTS:JSON.stringify([endpoint.port,endpoint.port]),NODE_OPTIONS:'--import='+pathToFileURL(loader).href};
    const npm=process.env.F208_START==='1';
    const child=spawn(npm?process.env.ComSpec:process.execPath,npm?['/d','/c','npm.cmd start']:[fileURLToPath(new URL('../dist/core/index.js',import.meta.url))],
      {env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='';for(const stream of [child.stdout,child.stderr])stream.on('data',s=>output+=s);
    const end=once(child,'exit');
    t.after(async()=>{
      if(child.exitCode===null){await writeFile(stop,'stop');await Promise.race([end,sleep(1000)]);if(child.exitCode===null)child.kill()}
      endpoint.server.closeAllConnections();endpoint.server.close();
      if(child.exitCode===0)await rm(a.root,{recursive:true,force:true});
    });
    for(let i=0;i<400&&!output.includes('Snow Phone: http')&&child.exitCode===null;i++)await sleep(100);
    assert.ok(output.includes('Snow Phone: http'),output.slice(-550));
    assert.equal((await fetch('http://127.0.0.1:'+port+'/')).status,200);
    await sleep(1000);await writeFile(stop,'stop');
    assert.equal((await end)[0],0);
    const {repo}=await openAuthority(a.live);
    try{
      assert.deepEqual(JSON.parse(await readFile(a.proof,'utf8')).evidence.head,{...repo.watermark()});
      const n=repo.db.prepare('SELECT count(*) n FROM managed_calls').get().n;
      assert.equal(n,Object.values(endpoint.counts).reduce((x,y)=>x+y,0));
      assert.equal(n>0,enabled);
      assert.equal(repo.db.prepare("SELECT count(*) n FROM managed_calls WHERE state='sent'").get().n,0);
      assert.ok(!output.includes('fixture-'));
    }finally{repo.close()}
  });
}

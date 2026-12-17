"""Disposable local synthetic Compose project. Never target an existing project."""
import json, os, secrets, subprocess, time, sys
from pathlib import Path
if not __debug__:raise RuntimeError("Enable Python assertions")
root=Path(__file__).resolve().parents[1]
os.chdir(root)
project="g205-"+secrets.token_hex(5)
image=sys.argv[1] if len(sys.argv)>1 else "snowphone:0ddb53c-g205-r2"
env={**os.environ,"SP_IMAGE":image,"SP_SCOPE":"local","COMPOSE_PROJECT_NAME":project}
def run(*args, expected=0, data=None):
    result=subprocess.run(["docker",*args],env=env,text=True,encoding="utf8",errors="replace",input=data,
        stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=130)
    print(">",*args,"exit",result.returncode,result.stdout.strip(),flush=True)
    if result.returncode!=expected: raise RuntimeError(args[:3])
    return result.stdout.strip()
def dc(*args,**kwargs):
    return run("compose","-f","compose.yaml","--env-file",".env.example","-p",project,*args,**kwargs)
def up():
    dc("up","-d","--wait","--wait-timeout","75")
    return dc("ps","-q","app")
def stop(cid):
    dc("stop")
    assert run("inspect","-f","{{.State.ExitCode}} {{.State.OOMKilled}}",cid)=="0 false"
def probe(phase):
    cmd='import fcntl,os,sys;fd=os.open("/state",os.O_DIRECTORY);fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB);os.set_inheritable(fd,True);os.umask(63);os.execlp("node","node","/probe.mjs",sys.argv[1])'
    dc("run","--rm","-T","--entrypoint","python","-v",str(root/"deploy/probe.mjs")+":/probe.mjs:ro","app","-c",cmd,phase)
def metrics(cid):
    run("stats","--no-stream","--format","{{.MemUsage}} {{.CPUPerc}} {{.PIDs}}",cid)
    run("exec",cid,"sh","-ec","id; stat -c '%u %g %a %n' /state /state/business /state/home/.local/share/snow-phone/config/language-model.sqlite3; du -sk /state/business/*/* /state/home /state/memory; cat /sys/fs/cgroup/memory.current /sys/fs/cgroup/memory.peak /sys/fs/cgroup/memory.events")
    run("top",cid)
assert not run("volume","ls","-q","--filter","name="+project)
print("TEST PROJECT",project,flush=True)
dc("run","--rm","-T","app","init")
env["SP_SCOPE"]="test"
assert "mismatched" in dc("run","--rm","-T","app","init",expected=1)
env["SP_SCOPE"]="local"
cid=up()
assert "State already locked" in dc("run","--rm","-T","app","init",expected=1)
assert run("inspect","-f","{{.HostConfig.NetworkMode}} {{.HostConfig.ReadonlyRootfs}} {{.Config.User}}",cid)=="none true 10001:10001"
assert not run("port",cid)
run("exec",cid,"node","--input-type=module","-e","""
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
assert.equal(process.getuid(),10001);
assert.equal(fs.existsSync('/var/run/docker.sock'),false);
assert.deepEqual(fs.readdirSync('/sys/class/net'),['lo']);
for(const headers of [{host:'outside.invalid'},{origin:'https://outside.invalid'},{}]){
 const code=await new Promise((resolve,reject)=>http.get('http://127.0.0.1:8765/api/v1/b2/settings',{headers},r=>{r.resume();resolve(r.statusCode)}).on('error',reject));
 console.log('unauthorized',code);assert.ok([401,403].includes(code));
}
""")
metrics(cid)
stop(cid)
probe("seed")
dc("run","--rm","-T","app","init")
cid=up()
time.sleep(3)
metrics(cid)
stop(cid)
probe("resume")
cid=up()
dc("restart","app")
assert up()==cid
stop(cid)
probe("check")
dc("down")
new=up()
assert cid!=new
stop(new)
probe("check")
candidate=project+":update"
run("build","--network","none","-t",candidate,"-",data="FROM "+image+"\nLABEL test.update=1\n")
env["SP_IMAGE"]=candidate
updated=up()
assert updated!=new
stop(updated)
probe("check")
env["SP_IMAGE"]=image
cid=up()
assert cid!=updated
run("exec",cid,"python","-c","import os,pathlib; ps=[int(p.name) for p in pathlib.Path('/proc').glob('[0-9]*') if (p/'cmdline').read_bytes().split(bytes([0]))[:2]==[b'node',b'server/dist/core/index.js']];assert len(ps)==1;os.kill(ps[0],9)")
for _ in range(30):
    time.sleep(1)
    if run("inspect","-f","{{.RestartCount}} {{.State.Health.Status}}",cid)=="1 healthy":break
else:raise RuntimeError('no crash recovery')
stop(cid)
probe("check")
dc("down")
print("LIFECYCLE PASS",project,flush=True)

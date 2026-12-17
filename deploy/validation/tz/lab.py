import subprocess as sp,os,sys,json,time,secrets,uuid
from pathlib import Path
root=Path(__file__).resolve().parent
os.chdir(root)
def docker(*cmd,stdin=None,ok=True):
 r=sp.run(['docker',*cmd],text=True,input=stdin,capture_output=True,timeout=100)
 if ok and r.returncode:
  print('exit',r.returncode,cmd[0],r.stdout[-1700:],r.stderr[-700:]);raise RuntimeError(cmd[0])
 return r.stdout.strip()
image='snowphone@'+json.loads((root.parent/'meta.json').read_text())['containerimage.digest']
if image!='snowphone@sha256:5fa90e99166ce14bef866d43915d86e74bbc9234d28c29ee4c900922c6d5d930':
 raise SystemExit('Unexpected R3 image digest')
assert docker('inspect','-f','{{.Id}}',image)==image.split('@')[1]
lab='r3-'+secrets.token_hex(6)
proof=lab+'-proof';data=lab+'-data';pub=lab+'-pub'
print(lab,image)
base=['run','--init','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--tmpfs','/tmp:exec,mode=1777,size=400m','-e','SP_SCOPE=test','-e','SP_F2_VOLUME='+data,'-e','SP_F2_IMAGE='+image.split('@')[1]]
def mount(v,path,ro=False):return ['-v',v+':'+path+(':ro' if ro else '')]
def script(file):return mount(str(root/file),'/'+file,True)
for v in (proof,data,pub):
 assert not docker('volume','ls','-q','--filter','name='+v)
 docker('volume','create',v)
 docker('run','--rm','--network','none','--user','0:0',*mount(v,'/fresh'),'--entrypoint','sh',image,'-ec','chown 10001:10001 /fresh;chmod 700 /fresh')
def audit(action):
 print(docker(*base,'--rm','--network','none',*mount(data,'/state'),*mount(proof,'/ledger'),*script('offline.mjs'),'--entrypoint','node',image,'/offline.mjs',action))
print(docker(*base,'--rm','--network','none',*mount(data,'/state'),image,'init'))
audit('seed')
def logs(cid):
 return docker('logs',cid,ok=False)
def waitfor(cid,marker,seconds):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  out=logs(cid)
  if marker in out:return
  if 'FAILED' in out or docker('inspect','-f','{{.State.Running}}',cid)!='true':break
  time.sleep(1)
 raise RuntimeError(marker)
for turn in (1,2):
 audit('verify')
 epoch=str(uuid.uuid4())
 os.environ['SP_F2_PROOF']=secrets.token_hex(32)
 env=['-e','SP_F2_PROOF','-e','SP_F2_EPOCH='+epoch]
 app=controller=None
 try:
  controller=docker(*base,'-d','--network','none','--user','10001:10001','-e','HOME=/tmp','-e','TMPDIR=/tmp','--shm-size','512m',*env,*mount(proof,'/ledger'),*mount(pub,'/pub'),*script('super.mjs'),'snowphone-g204:final','node','/super.mjs')
  waitfor(controller,'READY',12)
  app=docker(*base,'-d','--network','container:'+controller,*env,'-e','SP_F2_TEST=synthetic-v1',*mount(data,'/state'),*mount(pub,'/run/r3',True),image)
  waitfor(app,'Snow Phone: http',20)
  link=docker('exec',app,'cat','/state/home/.local/share/snow-phone/config/session-links.txt')
  assert link.startswith('http://127.0.0.1:8765/model-settings/#')
  docker('exec','-i',controller,'sh','-ec','umask 077;cat >/tmp/input;mv /tmp/input /tmp/link',stdin=link)
  waitfor(controller,'OFFLINE_CONFIRMED',25)
  print(logs(controller))
  for i in range(13):
   time.sleep(10)
   print(turn,(i+1)*10,logs(controller).splitlines()[-1])
  docker('exec',controller,'touch','/tmp/drain')
  waitfor(controller,'DRAINED',6)
  docker('stop','-t','60',app)
  assert docker('inspect','-f','{{.State.ExitCode}}',app)=='0'
  docker('stop',controller)
  assert docker('inspect','-f','{{.State.ExitCode}}',controller)=='0'
  print(logs(controller))
 finally:
  for cid in [app,controller]:
   if cid:
    print(logs(cid)[-500:]);docker('rm','-f',cid,ok=False)
 print(docker(*base,'--rm','--network','none',*mount(data,'/frozen',True),'--tmpfs','/state:mode=700,uid=10001,gid=10001,size=256m',*script('recall.mjs'),'--entrypoint','sh',image,'-ec','cp -a /frozen/. /state/; node /recall.mjs'))
 audit('close')
print('R3 END TO END PASS')

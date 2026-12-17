import subprocess as sp,json
from pathlib import Path
root=Path(__file__).resolve().parent
image='snowphone@'+json.loads((root.parent/'meta.json').read_text())['containerimage.digest']
assert image=='snowphone@sha256:5fa90e99166ce14bef866d43915d86e74bbc9234d28c29ee4c900922c6d5d930'
base=['docker','run','--rm','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--tmpfs','/tmp:mode=1777','--entrypoint','sh','-v',f'{root}/offline.mjs:/offline.mjs:ro']
sp.run([*base,'-v',f'{root}/test.mjs:/test.mjs:ro',image,'-ec','node /test.mjs'],check=True)
for h in range(6):
 source=(root/'offline.mjs').read_text(encoding='utf8')
 assert source.count('fresh?fixtureZone():')==1
 fixture=source.replace('fresh?fixtureZone():',f'fresh?fixtureZone(()=>Date.UTC(2026,0,1,{h},30)):')
 cmd='cat >/tmp/hour.mjs; python deploy/start.py init; node /tmp/hour.mjs seed; node /offline.mjs verify; node -e "const t=JSON.parse(require(\'fs\').readFileSync(\'/ledger/status\'));require(\'assert\').equal(t.zone,\'Etc/GMT+'+str(4+h)+'\');console.log(\'verified UTC '+str(h)+'\',t.zone)"'
 sp.run([*base,'-i','--tmpfs','/state:mode=0700,uid=10001,gid=10001','--tmpfs','/ledger:mode=0700,uid=10001,gid=10001','-e','SP_SCOPE=test','-e','SP_F2_IMAGE='+image.split('@')[1],'-e','SP_F2_VOLUME=tz-'+str(h),image,'-ec',cmd],input=fixture.encode(),check=True)

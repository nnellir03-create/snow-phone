"""Validate the immutable release before calling Compose. Never pulls or selects a fallback."""
from pathlib import Path
import json,subprocess as sp,sys
root=Path(__file__).resolve().parent
lock=json.loads((root/'release.json').read_text())
ref=lock['ref']
def read(*args):
 return sp.check_output(['docker',*args],text=True).strip()
def ensure(value):
 if not value: raise SystemExit('Release mismatch: refusing to run')
def verify(image):
 ensure(image==ref and ref=='snowphone@'+lock['digest'])
 obj=json.loads(read('image','inspect',image))[0]
 ensure(obj['Id']==lock['digest'] and ref in obj['RepoDigests'])
 ensure(obj['Os']=='linux' and obj['Architecture']=='amd64' and obj['Config']['User']=='10001:10001')
 labels=obj['Config']['Labels']
 ensure(labels['org.opencontainers.image.revision']==lock['sp'] and labels['app.ob.revision']==lock['ob'])
def check(cfg):
 app=cfg['services']['app']
 ensure(app['image']==ref and app['pull_policy']=='never' and app['network_mode']=='none' and not app.get('ports'))
if __name__=='__main__':
 verify(ref)
 check(json.loads(read('compose',*sys.argv[1:],'-f',str(root/'compose.lock.yaml'),'config','--format','json')))
 print('LOCK PASS',ref)

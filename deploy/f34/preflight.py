import hashlib,pathlib,subprocess,json,copy,sys
P=pathlib.Path
d=P('release/f34-e6427935')
def sha(p):return hashlib.sha256(P(p).read_bytes()).hexdigest()
def require(ok):
 if not ok:raise RuntimeError('deployment invariant')
def config(path):
 return json.loads(subprocess.check_output(['docker','compose','-f','compose.yaml','-f',str(path),'config','--format','json']))
o=P('compose.override.yaml')
require(sha(o)=='bb68a43c29a97316ab6d62a8f2119775fbaa1e147f130512ecefcf12304a0334')
require(sha('compose.yaml')=='6c239c2959bef2d1574fe7ff2669c6b4303d373071cd500d60efbdaaf05da69a')
require(sha('release/backup4/daily.sh')=='ce993f255df45dafddf2cdca07fc48bcf42999c807f99ff0a294f4e58ef15552')
require(sha('release/backup4/manifest')=='0d450709e71b70d5097b5a2c40ff5bcca8df663fd164a16cc79548ab9774592b')
require(sha('release/f34-recovery/recovery.js')=='be7ec36a0a9bf6247c0fa7fecef31ba2a87710b8079ba3e59b25ccdfc12eb59b')
orig=config(o)
def compare(a,b):
 a,b=copy.deepcopy(a),copy.deepcopy(b)
 for x in [a,b]:
  app=x['services']['app']
  app['volumes']=sorted([v for v in app['volumes'] if not v['target'].startswith('/app/')],key=lambda v:v['target'])
 require(a==b)
def make(name,new):
 text=o.read_text()
 require(text.count('services:\n')==1)
 if new:
  paths=['server/dist','server/node_modules','server/package.json','server/package-lock.json','ai/core-client.js','小手机.html']
  vols=[v for v in orig['services']['app']['volumes'] if not v['target'].startswith('/app/')]
  vols.extend(dict(type='bind',source=str((d/'app'/p).resolve()),target='/app/'+p,read_only=True,bind={'create_host_path':False}) for p in paths)
  block='  app:\n    volumes: !override '+json.dumps(vols,ensure_ascii=False)+'\n'
 else:
  block='  app:\n    volumes:\n      - ./release/f34-recovery/recovery.js:/app/server/dist/business/recovery.js:ro\n'
 path=d/name
 path.write_text(text.replace('services:\n','services:\n'+block))
 c=config(path)
 compare(orig,c)
 app=[v for v in c['services']['app']['volumes'] if v['target'].startswith('/app/')]
 require(all(v['read_only'] and P(v['source']).exists() for v in app))
 if new:require({v['target'] for v in app}=={'/app/'+p for p in paths})
 else:require(len(app)==16)
 print(name,'mounts',len(app),'validated')
make('fallback.yaml',False)
make('candidate.yaml',True)
b=P('release/backup4')
daily=(b/'daily.sh').read_text()
require(daily.count('backup "$out" music-home')==1)
daily=daily.replace(' prepare\n',' prepare\n sha256sum --quiet -c release/f34-e6427935/static.sha256\n if cmp -s compose.override.yaml release/f34-e6427935/candidate.yaml; then\n  (cd release/f34-e6427935/app; sha256sum --quiet -c manifest)\n else\n  cmp compose.override.yaml release/f34-e6427935/fallback.yaml\n fi\n')
require('static.sha256' in daily)
daily=daily.replace('backup "$out" music-home','backup "$out" music-home release/f34-recovery/recovery.js release/f34-e6427935/{app.tar.gz,static.sha256,candidate.yaml,fallback.yaml,verify.py}')
(d/'daily.sh').write_text(daily)
lines=(b/'manifest').read_text().splitlines()
require(len([l for l in lines if l.endswith('  daily.sh')])==1)
(d/'backup.manifest').write_text(''.join((sha(d/'daily.sh')+'  daily.sh' if l.endswith('  daily.sh') else l)+'\n' for l in lines))
files=[d/'app.tar.gz',d/'candidate.yaml',d/'fallback.yaml',d/'verify.py',P('release/f34-recovery/recovery.js')]
(d/'static.sha256').write_text(''.join(sha(f)+'  '+str(f)+'\n' for f in files))
print('static',sha(d/'static.sha256'))

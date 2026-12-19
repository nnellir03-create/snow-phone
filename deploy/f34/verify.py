import hashlib,pathlib,tarfile,sys
root=pathlib.Path('/restore')
d=root/'release/f34-e6427935'
def require(ok):
 if not ok:raise RuntimeError('F34 restore validation failed')
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
require(sha(d/'static.sha256')==sys.argv[1])
for line in (d/'static.sha256').read_text().splitlines():
 digest,name=line.split('  ',1)
 require(sha(root/name)==digest)
require(sha(d/'app.tar.gz')=='0d381433141d92bc9377e8f3303cc544197d1eba942a57590159662579a1dd70')
require(sha(root/'compose.override.yaml') in [sha(d/'candidate.yaml'),sha(d/'fallback.yaml')])
with tarfile.open(d/'app.tar.gz') as a:
 names=a.getnames()
 require(len(names)==len(set(names))==4672)
 m=a.extractfile('manifest').read()
 require(hashlib.sha256(m).hexdigest()=='072225f7b42e280abb95080fc6ace9e231dfebff97497d811df7f822a2a17585')
 for line in m.decode().splitlines():
  digest,name=line.split('  ',1)
  require(a.getmember(name).isfile() and hashlib.sha256(a.extractfile(name).read()).hexdigest()==digest)
print('F34 release, fallback and component hashes verified')

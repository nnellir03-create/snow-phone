"""Create a separate private build context from pinned Git objects. Run in a fresh directory."""
import argparse,hashlib,pathlib,re,shutil,subprocess,tarfile
p=pathlib.Path
parser=argparse.ArgumentParser()
parser.add_argument('revision')
parser.add_argument('ob',type=p)
parser.add_argument('destination',type=p)
args=parser.parse_args()
rev=args.revision
if not re.fullmatch('[0-9a-f]{40}',rev):raise SystemExit('Full SP commit required')
root=p(__file__).resolve().parents[1]
d=args.destination.resolve()
d.mkdir()
(d/'deploy').mkdir()
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
shutil.copyfile(args.ob,d/'ob.tar')
if digest(d/'ob.tar')!='9c58d4022b8dc5bc38b54ff093430dbb0250076e785544d62e1e7516a30afba2':
    raise SystemExit('OB archive mismatch')
f=d/'sp.tar'
subprocess.run(['git','-C',str(root),'-c','core.autocrlf=false','archive','--format=tar','--output='+str(f),rev],check=True)
with tarfile.open(f) as t:
    for entry in t:
        path=p(entry.name)
        if (not (entry.isfile() or entry.isdir()) or path.is_absolute() or '..' in path.parts or
            set(path.parts)&{'.git','node_modules','Vault','private-data','backups'} or
            path.suffix in {'.sqlite3','.db','.log','.key','.pem'} or path.name=='.env'):
            raise SystemExit('Unsafe archive')
    for name in ['.dockerignore','deploy/start.py','deploy/check-config.mjs','deploy/health.mjs']:
        (d/name).write_bytes(t.extractfile(name).read())
    text=t.extractfile('Dockerfile').read().decode()
for old,new in [('ce2aa65d8dc9e8e0cdab0b4ee7b36d2426706be7',rev),
                ('07d00c04640eb508442f98915d23063793545393b7c2f88ee95beaa933fa83d8',digest(f)),
                ('npm ci --omit=dev --no-audit && npm run music:install','npm ci --omit=dev --omit=optional --no-audit')]:
    if text.count(old)!=1:raise SystemExit('Review changed Dockerfile')
    text=text.replace(old,new)
(d/'Dockerfile').write_text(text,newline='\n')
print(rev,digest(f),digest(d/'Dockerfile'))

"""Exercise .dockerignore with disposable synthetic files and inspect the runtime."""
import json,subprocess,tempfile,secrets,shutil,sys
from pathlib import Path
root=Path(__file__).resolve().parents[1]
image=sys.argv[1] if len(sys.argv)>1 else 'snowphone:0ddb53c-g205-r2'
def docker(*args,data=None):
    return subprocess.run(['docker',*args],input=data,text=True,check=True,stdout=subprocess.PIPE).stdout
with tempfile.TemporaryDirectory() as work:
    p=Path(work)
    shutil.copyfile(root/'.dockerignore',p/'.dockerignore')
    marker='SYNTHETIC-'+secrets.token_hex(12)
    bad=['.env','.env.prod','private.key','db.sqlite3','Ghost/chat.json','OB/Vault/memo.md','media/photo.png','backups/x.tar','logs/out.log','node_modules/a','runtime/cache','deploy/.env','deploy/sub/token','credentials.json','.git/config']
    for name in bad+['sp.tar','ob.tar','deploy/start.py','deploy/check-config.mjs','deploy/health.mjs']:
        f=p/name
        f.parent.mkdir(parents=True,exist_ok=True)
        f.write_text(marker if name in bad else 'allowed')
    docker('build','--network','none','--no-cache','--output','type=local,dest='+str(p/'out'),'-f','-',str(p),data='FROM scratch\nCOPY . /\n')
    seen=sorted(f.relative_to(p/'out').as_posix() for f in (p/'out').rglob('*') if f.is_file())
    print('context',seen)
    assert seen==['deploy/check-config.mjs','deploy/health.mjs','deploy/start.py','ob.tar','sp.tar']
    assert marker not in docker('image','inspect',image)+docker('history','--no-trunc',image)
    print('excluded',len(bad))
print(docker('run','--rm','--network','none','--entrypoint','python',image,'-c',"""
from pathlib import Path
for root in ('/app','/ob','/state'):
    for p in Path(root).rglob('*'):
        if p.name in ('.env','.git','session-links.txt','active.json','Vault') or p.suffix in ('.sqlite3','.key','.log'):
            raise RuntimeError(str(p))
assert not list(Path('/state').iterdir())
for name in ('/ob/LICENSE','/ob/NOTICE.md','/app/LICENSE','/app/小手机.html','/app/server/src/memory/list.py'):
    assert Path(name).is_file(),name
cli=Path('/app/node_modules/@music163/ncm-cli/dist/index.js')
dedicated=Path('/app/music-runtime/node_modules/@music163/ncm-cli/dist/index.js')
if PRIVATE_BUILD:
    assert not cli.exists(),'Optional CLI must not be in private builds'
    assert not dedicated.exists(),'Dedicated CLI must not be in private builds'
else:
    assert dedicated.is_file(),dedicated
print('runtime PASS')
""".replace("PRIVATE_BUILD",str(sys.argv[2:]==["--private"]))))

if sys.argv[2:]==['--private']:
    print(docker('run','--rm','--network','none','--read-only','--entrypoint','python',image,'-c',
                 (root/'deploy/private-deps.py').read_text(encoding='utf8')))

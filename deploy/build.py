"""Build from pinned Git objects, not either checkout's working files."""
import hashlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

root=Path(__file__).resolve().parents[1]
sp='ce2aa65d8dc9e8e0cdab0b4ee7b36d2426706be7'
ob='115d831d979bf67efc7150f976e2cb34c333c935'
def archive(repo,commit,name,digest):
    out=ctx/name
    subprocess.run(['git','-C',str(repo),'-c','core.autocrlf=false','archive','--format=tar','--output='+str(out),commit],check=True)
    if hashlib.sha256(out.read_bytes()).hexdigest()!=digest:
        sys.exit('Archive mismatch: '+name)
with tempfile.TemporaryDirectory(prefix='snow-build-') as work:
    ctx=Path(work)
    archive(root,sp,'sp.tar','07d00c04640eb508442f98915d23063793545393b7c2f88ee95beaa933fa83d8')
    archive(Path(sys.argv[1]).resolve(),ob,'ob.tar','9c58d4022b8dc5bc38b54ff093430dbb0250076e785544d62e1e7516a30afba2')
    (ctx/'deploy').mkdir()
    for name in ('Dockerfile','.dockerignore','deploy/start.py','deploy/check-config.mjs','deploy/health.mjs'):
        f=root/name
        if f.resolve()!=f or not f.is_file():sys.exit('Unsafe input')
        shutil.copyfile(f,ctx/name)
    subprocess.run(['docker','build','--platform','linux/amd64','--no-cache','--progress','plain','-t',sys.argv[2] if len(sys.argv)>2 else 'snowphone:ce2aa65-g206',str(ctx)],check=True)

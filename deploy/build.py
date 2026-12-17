"""Build from pinned Git objects, not either checkout's working files."""
import hashlib
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

root=Path(__file__).resolve().parents[1]
sp='60dac4bcf9c5d465577986c20442c62dd7b2b25d'
ob='115d831d979bf67efc7150f976e2cb34c333c935'
def archive(repo,commit,name,digest):
    out=ctx/name
    subprocess.run(['git','-C',str(repo),'-c','core.autocrlf=false','archive','--format=tar','--output='+str(out),commit],check=True)
    if hashlib.sha256(out.read_bytes()).hexdigest()!=digest:
        sys.exit('Archive mismatch: '+name)
with tempfile.TemporaryDirectory(prefix='snow-build-') as work:
    ctx=Path(work)
    archive(root,sp,'sp.tar','0cde2dd631f222f987a92fa695c5d6f1cdacc8c78b4f0a1f25292c5c4c77e951')
    archive(Path(sys.argv[1]).resolve(),ob,'ob.tar','9c58d4022b8dc5bc38b54ff093430dbb0250076e785544d62e1e7516a30afba2')
    (ctx/'deploy').mkdir()
    for name in ('Dockerfile','.dockerignore','deploy/start.py','deploy/check-config.mjs','deploy/health.mjs'):
        f=root/name
        if f.resolve()!=f or not f.is_file():sys.exit('Unsafe input')
        shutil.copyfile(f,ctx/name)
    subprocess.run(['docker','build','--platform','linux/amd64','--no-cache','--progress','plain','-t',sys.argv[2] if len(sys.argv)>2 else 'snowphone:60dac4b-g206',str(ctx)],check=True)

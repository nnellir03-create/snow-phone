"""Inside a disposable empty tmpfs only. Never use a persistent mount here."""
from pathlib import Path
import subprocess, hashlib, os
root=Path('/state')
if any(root.iterdir()) or not any(l.split()[4]=='/state' and ' - tmpfs ' in l for l in open('/proc/self/mountinfo')):
    raise RuntimeError('Empty tmpfs required')
def attempt(mode,ok):
    r=subprocess.run(['python','deploy/start.py',mode],timeout=30)
    print(mode,r.returncode,flush=True)
    if (r.returncode==0)!=ok:raise RuntimeError(mode)
attempt('serve',False)
attempt('init',True)
active=root/'business/active.json'
before=hashlib.sha256(active.read_bytes()).digest()
(root/'business/switch.pending').write_text('synthetic-interruption')
attempt('init',False)
attempt('serve',False)
assert hashlib.sha256(active.read_bytes()).digest()==before
assert (root/'business/switch.pending').read_text()=='synthetic-interruption'
print('interruption refused, pointer intact')

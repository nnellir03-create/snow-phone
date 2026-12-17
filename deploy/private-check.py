"""Isolated local repro. Requires preloaded images. Never mounts a user volume."""
from pathlib import Path
from tempfile import TemporaryDirectory
from subprocess import check_output, run
from uuid import uuid4
import sys
import secrets
import json

root = Path(__file__).resolve().parents[1]
image = 'snowphone:ce2aa65-g206'
# Offline regression image only. See validation/Dockerfile.gates.
dev = 'snowphone-g209r3:isolated-241'
caddy = 'caddy@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0'
tls = 'openssl req -x509 -newkey rsa:2048 -nodes -subj /CN=edge.test -addext subjectAltName=DNS:edge.test -keyout /tmp/key -out /tmp/cert 2>/dev/null; '
f2 = 'node --test server/tests/background.test.mjs server/tests/background-lifecycle.test.mjs server/tests/character-daily.test.mjs server/tests/character-wake.test.mjs server/tests/wake-budget.test.mjs'
mounts = ['--tmpfs', '/tmp:exec,mode=1777,size=2g']
for path in ['/state', '/run/sp-edge', '/run/secrets']:
    mounts += ['--tmpfs', path+':uid=10001,gid=10001,mode=0700']

def docker(*args):
    run(['docker', *args], check=True)

def suite(name):
    net = 'none'
    opts = ['run','--pull=never','--platform','linux/amd64','--rm','--init','--shm-size','512m',*mounts]
    if name in ['edge','pair']:
        with TemporaryDirectory() as d:
            cid = check_output(['docker','create','--pull=never','--network','none',caddy],text=True).strip()
            try:
                run(['docker','cp',cid+':/usr/bin/caddy',d+'/caddy'],check=True)
            finally:
                docker('rm',cid)
            opts += ['--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','-v',d+'/caddy:/caddy:ro']
            for file in ['Caddyfile.example','private-test.mjs','private-scope.mjs','private-mode.mjs']:
                opts += ['-v',str(root/'deploy'/file)+':/app/deploy/'+file+':ro']
            if name == 'pair':
                a,b,c,e = [secrets.token_hex(32) for _ in range(4)]
                for scope,key,password,other_key,other_password in [('test',a,b,c,e),('prod',c,e,a,b)]:
                    payload = dict(scope=scope,key=key,password=password,otherKey=other_key,otherPassword=other_password)
                    run(['docker',*opts,'-i','--network','none','--entrypoint','sh',image,'-ec',
                         tls+'node deploy/private-test.mjs caddy pair'],input=json.dumps(payload).encode(),check=True)
                return
            docker(*opts,'--network','none','--entrypoint','sh',image,'-ec',
                   'node deploy/private-mode.mjs; node deploy/private-scope.mjs; '+tls+'node deploy/private-test.mjs caddy')
        return
    tasks = {'memory':'npm run test:memory','full':'npm run test:all',
             'f2':'npm --prefix server run build; '+f2,
             'live':'npm --prefix server run build; '+tls+'node deploy/private-live.mjs',
             'tools':'npm --prefix server run build; '+tls+'node deploy/private-live.mjs tools'}
    cmd = tasks[name]
    if name in ['full','f2']:
        net = 'g206-'+uuid4().hex
        docker('network','create','--internal',net)
    try:
        # Use only a clean independent checkout. No developer home or production data.
        docker(*opts,'--network',net,'--add-host','edge.test:127.0.0.1','-v',str(root)+':/candidate:ro',dev,'sh','-ec',
               'cp -r /candidate/* .; cp /candidate/.nvmrc .; '+cmd)
    finally:
        if net != 'none':
            docker('network','rm',net)

if __name__ == '__main__':
    for task in sys.argv[1:] or ['edge']:
        suite(task)
        print('PASS',task,flush=True)

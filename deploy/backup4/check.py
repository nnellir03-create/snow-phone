"""Run as an unprivileged user in a disposable networkless restore container."""
import json, collections, hashlib, pathlib, shutil, sqlite3, subprocess, sys, tarfile
P=pathlib.Path
root=P('/restore')
def require(condition):
    if not condition:
        raise ValueError('restore rejected')
def run(args):
    result=subprocess.run(args,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=90)
    require(result.returncode==0)
def sha(p):
    h=hashlib.sha256()
    with p.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1048576),b''):
            h.update(chunk)
    return h.hexdigest()
def inventory(state,music):
    data={}
    for base in (state,music):
        require(base.is_dir())
        for path in base.rglob('*'):
            if path.is_file() and path.name!='session-links.txt' and not path.name.endswith('.log'):
                data[str(path.relative_to(base.parent))]=sha(path)
    db=collections.Counter(P(name).name for name in data if name.startswith('state/'))
    require(db['history.sqlite3'] and db['writer.sqlite3'] and db['language-model.sqlite3'] and db['snow-phone-business.sqlite3']>=2)
    return {'version':1,'check':sha(P(__file__)),'files':data}
packages={
 'api1-8b4480b':('app.js index.js private-chat.js foreground.js foreground.mjs',''),
 'media-4c1c7df':('app.js voice.js voice-repository.js','media.tar'),
 'scene-656b4ee':('client.js app.js private-chat.js voice.js phone.html prompts.js context.js qwen-link.py','scene.tar'),
 '0233a63':('app.js index.js production-host.js activity-host.mjs activity.mjs private-control.mjs private-sign.mjs paired.html','package.tar'),
 'owner-settings1':('app.js index.js owner-host.js owner-checkpoint.mjs owner-control.mjs managed-budget.js wake-budget.js jobs.js phone.html ops.sh snapshot.sh','package.tar previous-snapshot.sh candidate.yaml')
}
def exact(names,expected):
    require(sorted(names)==sorted(expected))
def manifest_names(lines,expected):
    require(lines and all(len(line)>66 and line[64:66]=='  ' for line in lines))
    exact([line[66:] for line in lines],expected)
    return lines
def verify_inventory(expected,actual):
    require(expected==actual)
def check():
    stage='archive'
    try:
        total=0
        seen=set()
        with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as archive:
            for entry in archive:
                name=P(entry.name)
                total+=entry.size
                require(not name.is_absolute() and '..' not in name.parts and name.parts and
                        name not in seen and len(seen)<150000 and total<3*1024**3 and
                        (entry.isdir() or entry.isfile()))
                seen.add(name)
                target=(P('/')/name if name.parts[0]=='state' else root/name)
                if entry.isdir():
                    target.mkdir(parents=True,exist_ok=True,mode=0o700)
                else:
                    target.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
                    with target.open('xb') as f:
                        shutil.copyfileobj(archive.extractfile(entry),f)
        stage='components'
        owner=root/'release/owner-settings1'
        require(P('/state/scope').read_text().strip()=='prod')
        verify_inventory(json.loads((root/'release/backup4/inventory.json').read_text()), inventory(P('/state'),root/'music-home'))
        require(sha(root/'release/backup4/check.py')==sha(P(__file__)))
        require(sha(P('deploy/owner-checkpoint.mjs'))=='3b91a05d7e2e1c0cdb52ac1e216b039a13dc43b10519e822a2ca0793dfc8ac51')
        require((root/'compose.yaml').read_bytes()==(owner/'candidate.yaml').read_bytes())
        for part in ['api1-8b4480b/api1.tar','scene-656b4ee/scene.tar','media-4c1c7df/media.tar','ob-f2-58fd3b6/0233a63/package.tar','owner-settings1/package.tar']:
            package=root/'release'/part
            files,others=packages[package.parent.name]
            with tarfile.open(package) as a:
                exact(a.getnames(),files.split())
                for member in a:
                    require(member.isfile() and P(member.name).name==member.name)
                    with (package.parent/member.name).open('xb') as out:
                        shutil.copyfileobj(a.extractfile(member),out)
            for line in manifest_names((package.parent/'manifest').read_text().splitlines(),files.split()+others.split()):
                digest,name=line.split('  ',1)
                require(P(name).name==name and hashlib.sha256((package.parent/name).read_bytes()).hexdigest()==digest)
        print('archives verified',flush=True)
        stage='sqlite'
        databases=list(P('/state').rglob('*.sqlite3'))
        require(len(databases)>=5)
        for db in databases:
            cx=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)
            try:
                require(cx.execute('pragma integrity_check').fetchall()==[('ok',)])
            finally:
                cx.close()
        print('sqlite verified',len(databases),flush=True)
        stage='configuration'
        run(['python3','deploy/start.py','check'])
        print('existing state verified',flush=True)
        stage='ledger'
        shutil.copyfile(owner/'journal/journal','/journal/journal')
        run(['node','deploy/owner-checkpoint.mjs','verify'])
        print('offline ledger verified',flush=True)
    except Exception as exc:
        print('failed stage',stage,type(exc).__name__,flush=True)
        sys.exit(1)
if __name__=='__main__':
    if sys.argv[1:]==['inventory']:
        P('release/backup4/inventory.json').write_text(json.dumps(inventory(P('state'),P('music-home'))))
    else:
        check()

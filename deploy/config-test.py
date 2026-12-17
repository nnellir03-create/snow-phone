"""Run only in a fresh, disposable /state tmpfs. Never mount existing data."""
from pathlib import Path
import hashlib, os, re, sqlite3, subprocess, time, urllib.request

root = Path('/state')
if not __debug__ or any(root.iterdir()) or not any(
        line.split()[4]=='/state' and ' - tmpfs ' in line for line in open('/proc/self/mountinfo')):
    raise RuntimeError('Requires empty synthetic tmpfs and assertions')
file = root/'home/.local/share/snow-phone/config/language-model.sqlite3'
cmd = ['python','deploy/start.py']
def invoke(mode, ok):
    r = subprocess.run(cmd+[mode],capture_output=True,timeout=12)
    assert (r.returncode==0 if ok else r.returncode==1), (mode,r.returncode)
    assert b'synthetic-private' not in r.stderr+r.stdout

def fingerprint():
    return {p.name:(p.stat().st_ino,p.stat().st_mtime_ns,p.stat().st_mode,
                    hashlib.sha256(p.read_bytes()).hexdigest()) for p in file.parent.iterdir()}

def reset(body):
    for item in file.parent.iterdir():
        if item.name=='session-links.txt':continue
        assert item.name in {file.name+s for s in ('','-wal','-shm','-journal')}
        item.unlink()
    if body is not None:file.write_bytes(body)

def sql(statement):
    db=sqlite3.connect(file)
    try:db.executescript(statement)
    finally:db.close()

def verify(name,ok=False):
    before=fingerprint()
    for mode in (['check','init'] if ok else ['check','init','serve']):
        invoke(mode,ok)
        assert before==fingerprint(), (name,mode)
    print('PASS',name,flush=True)

def serve():
    proc=subprocess.Popen(cmd+['serve'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            assert proc.poll() is None
            try:
                with urllib.request.urlopen('http://127.0.0.1:8765/',timeout=1) as response:
                    assert b'openSnowPhonePage(' in response.read()
                    break
            except OSError:time.sleep(.1)
        else:raise RuntimeError('not ready')
    finally:
        proc.terminate()
        assert proc.wait(timeout=10)==0

invoke('init',True)
good=file.read_bytes()
reset(b'synthetic-private corrupt')
verify('corrupt')
for name,body,stmt in [
    ('unrelated',None,'CREATE TABLE unrelated(x)'),
    ('fake-v1',None,'CREATE TABLE unrelated(x); PRAGMA user_version=1'),
    ('fake-v2',None,'CREATE TABLE unrelated(x); PRAGMA user_version=2'),
    ('future',good,'PRAGMA user_version=99'),
    ('missing-table',good,'DROP TABLE user_locations'),
    ('missing-column',good,'ALTER TABLE user_locations DROP COLUMN city'),
    ('missing-trigger',good,'DROP TRIGGER active_requires_approval'),
    ('missing-state',good,'DELETE FROM voice_state'),
    ('negative-revision',good,'UPDATE image_state SET revision=-1'),
    ('broken-fk',good,"UPDATE image_state SET activeId='absent'"),
    ('invalid-parameters',good,"INSERT INTO image_configs VALUES('1','label','base','synthetic-private','openai-compatible','model','[]','t','t')"),
    ('wrong-voice',good,"INSERT INTO voice_configs VALUES('v','label','base','synthetic-private','elevenlabs-native','tts','model',NULL,'{}','t','t'); UPDATE voice_state SET stt='v'"),
    ('extra-table',good,'CREATE TABLE unrelated(x)')]:
    reset(body)
    sql(stmt)
    verify(name)
reset(good)
Path(str(file)+'-journal').write_bytes(b'synthetic-private journal')
verify('unresolved-journal')
reset(good)
Path(str(file)+'-wal').write_bytes(b'synthetic-private wal')
verify('bad-wal')
for valid in (False,True):
    reset(good)
    stmt='UPDATE language_model_state SET revision=17' if valid else 'DELETE FROM image_state'
    subprocess.run(['python','-c',"""import sqlite3,os,sys
db=sqlite3.connect(sys.argv[1])
db.execute('PRAGMA wal_autocheckpoint=0')
db.execute(sys.argv[2])
db.commit()
os._exit(0)""",str(file),stmt],check=True)
    assert Path(str(file)+'-wal').stat().st_size>32
    verify('valid-WAL' if valid else 'invalid-state-in-WAL',valid)
    if valid:
        serve()
        with sqlite3.connect(file) as db:assert db.execute('SELECT revision FROM language_model_state').fetchone()==(17,)
        db.close()
reset(None)
source=Path('server/src/b2/repository.ts').read_text()
sql(re.search(r'const v1=`([\s\S]+?)`;',source)[1]+"""
INSERT INTO approved_llm_upstreams VALUES('https://fixture.invalid/v1/','t',NULL);
INSERT INTO language_model_configs VALUES('old','Old','https://fixture.invalid/v1/','synthetic-private','openai-compatible','model','{}','t','t','t');
UPDATE language_model_state SET active_config_id='old',revision=7;""")
verify('v1-offline-preserved',True)
serve()
with sqlite3.connect(file) as db:
    assert db.execute('PRAGMA user_version').fetchone()==(2,)
    assert db.execute('SELECT active_config_id,revision FROM language_model_state').fetchone()==('old',7)
db.close()
verify('v1-migrated-active-preserved',True)
reset(good)
verify('restored-v2',True)
serve()
print('PASS restored-start')

"""Regression for silent WAL rollback. Requires its own empty, disconnected tmpfs."""
import hashlib
import os
from pathlib import Path
import socket
import sqlite3
import subprocess
import time
import urllib.request

root = Path('/state')
if not __debug__ or any(root.iterdir()) or not any(
        row.split()[4] == '/state' and ' - tmpfs ' in row for row in open('/proc/self/mountinfo')):
    raise RuntimeError('Use a fresh synthetic tmpfs with assertions enabled')
db = root/'home/.local/share/snow-phone/config/language-model.sqlite3'
wal = Path(str(db)+'-wal')
shm = Path(str(db)+'-shm')
cmd = ['python','deploy/start.py']
subprocess.run(cmd+['init'],check=True)
clean = db.read_bytes()

def snapshot():
    return {p.name:(p.stat().st_ino,p.stat().st_mode,p.stat().st_mtime_ns,
                    hashlib.sha256(p.read_bytes()).hexdigest()) for p in db.parent.iterdir()}

def fixture(kind):
    for p in (wal,shm):
        p.unlink(missing_ok=True)
    db.write_bytes(clean)
    subprocess.run(['python','-c',"""
import sqlite3,os,sys
c = sqlite3.connect(sys.argv[1])
c.execute('PRAGMA wal_autocheckpoint=0')
kind = sys.argv[2]
if kind in ('reuse','multiple'):
    for i in range(1,5):
        c.execute('UPDATE language_model_state SET revision=?',(i,))
        c.commit()
    if kind=='reuse':
        assert c.execute('PRAGMA wal_checkpoint(RESTART)').fetchone()[0]==0
c.execute('UPDATE language_model_state SET revision=17')
c.commit()
if kind=='spill':
    c.execute('PRAGMA cache_size=3')
    c.execute('BEGIN IMMEDIATE')
    c.execute('UPDATE language_model_state SET revision=18')
    for i in range(40):
        c.execute('INSERT INTO user_locations(device_id,city) VALUES(?,?)',(str(i),'s'*3500))
os._exit(0)
""",str(db),kind],check=True)
    assert shm.exists()
    return wal.read_bytes()

def check(name,valid=False):
    before=snapshot()
    for mode in ('check','init','serve'):
        proc=subprocess.Popen(cmd+[mode],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            deadline=time.monotonic()+12
            while proc.poll() is None:
                assert time.monotonic()<deadline,(name,mode,'timeout')
                if mode=='serve':
                    with socket.socket() as s:
                        if s.connect_ex(('127.0.0.1',8765))==0:
                            assert valid,(name,'unexpected listener')
                            with urllib.request.urlopen('http://127.0.0.1:8765/',timeout=2) as r:
                                assert r.status==200
                            break
                time.sleep(.02)
            if mode=='serve' and valid:
                assert proc.poll() is None
                proc.terminate()
            rc=proc.wait(timeout=10)
            assert rc==(0 if valid else 1),(name,mode,rc)
            if not valid or mode!='serve':
                assert before==snapshot(),(name,mode,'files changed')
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)
    if valid:
        conn=sqlite3.connect(db.as_uri()+'?mode=ro',uri=True)
        try:
            assert conn.execute('SELECT revision FROM language_model_state').fetchone()==(17,)
            assert conn.execute('SELECT count(*) FROM user_locations').fetchone()==(0,)
        finally:conn.close()
    print('PASS',name,'revision=17' if valid else 'rejected 3/3 unchanged',flush=True)

data=fixture('single')
assert db.read_bytes()==clean
size=24+int.from_bytes(data[8:12],'big')
assert len(data)==32+size
for label,index in [('07-header-checksum',24),('header-second-word',31),('format',7),
                    ('page-size',10),('salt',16),('page-number',35),('commit-size',39),
                    ('first-salt',40),('first-checksum',48),('first-payload',-1)]:
    b=bytearray(data)
    b[index]^=1
    wal.write_bytes(b)
    check(label)
wal.write_bytes(b'')
check('empty-wal-indexed-commit')
wal.unlink()
check('missing-wal-indexed-commit')
wal.write_bytes(data[:-1])
check('torn-commit')
wal.write_bytes(data)
check('intact',True)
data=fixture('multiple')
for label,index in [('middle-frame',32+size+24),('last-frame',-1),('last-salt',32+4*size+8)]:
    b=bytearray(data)
    b[index]^=1
    wal.write_bytes(b)
    check(label)
wal.write_bytes(data[:-size])
check('missing-indexed-commit')
wal.write_bytes(data)
check('multiple-commits',True)
data=fixture('reuse')
assert len(data)>32+size and data[40:48]!=data[40+size:48+size]
check('checkpoint-reuse',True)
data=fixture('spill')
assert len(data)>32+size and data[36+size:40+size]==bytes(4)
check('uncommitted-tail',True)
fixture('single')
shm.unlink()
check('rebuild-index',True)

"""Single writer for the local Linux volume, including offline initialization."""
import fcntl
import os
from pathlib import Path
import subprocess
import sys
import shutil
import struct
import tempfile


# SQLite file format sections 4.1-4.4. SQLite can ignore a damaged WAL
# and still report a consistent main database. Check the snapshot first.
def checksum(data, order, state=(0, 0)):
    a, b = state
    for x, y in struct.iter_unpack(order + 'II', data):
        a = (a + x + b) & 0xffffffff
        b = (b + y + a) & 0xffffffff
    return a, b


def indexed_commit(shm):
    # A surviving, consistent native wal-index can expose whole-frame loss.
    # Never require an index for recovery or use one to authorize bad frames.
    if shm.exists():
        with shm.open('rb') as f:
            raw = f.read(96)
        if (len(raw) == 96 and raw[:48] == raw[48:] and raw[12] == 1
                and checksum(raw[:40], '=') == struct.unpack_from('=II', raw, 40)):
            return raw[32:40], struct.unpack_from('=I', raw, 16)[0]
    return None, 0


def verify_wal(main, wal, shm):
    indexed_salt, indexed_count = indexed_commit(shm)
    if not wal.exists() or not wal.stat().st_size:
        if indexed_count:
            sys.exit('Configuration WAL missing despite indexed commits')
        return 0
    with main.open('rb') as f:
        db_header = f.read(20)
    page = int.from_bytes(db_header[16:18], 'big')
    if page == 1:
        page = 65536
    with wal.open('rb') as f:
        header = f.read(32)
        if len(header) != 32:
            sys.exit('Incomplete configuration WAL header')
        magic, version, size, epoch, salt1, salt2, a, b = struct.unpack('>8I', header)
        if (magic not in (0x377f0682, 0x377f0683) or version != 3007000
                or size != page or not 512 <= size <= 65536 or size & (size - 1)
                or db_header[18:20] != b'\x02\x02'):
            sys.exit('Unsupported configuration WAL format')
        order = '>' if magic & 1 else '<'
        state = checksum(header[:24], order)
        if state != (a, b):
            sys.exit('Invalid configuration WAL header checksum')
        committed = count = 0
        stale = False
        while frame := f.read(24 + size):
            if len(frame) != 24 + size:
                sys.exit('Incomplete configuration WAL frame')
            number, end, s1, s2, a, b = struct.unpack_from('>6I', frame)
            if (s1, s2) != (salt1, salt2):
                # RESTART reuses space. Only allow older generations after
                # a committed prefix. A lone changed salt is not a reset.
                if not committed or not 0 < ((salt1 - s1) & 0xffffffff) <= epoch or s2 == salt2:
                    sys.exit('Ambiguous configuration WAL generation')
                stale = True
                continue
            if stale or not number:
                sys.exit('Invalid configuration WAL frame sequence')
            state = checksum(frame[:8] + frame[24:], order, state)
            if state != (a, b):
                sys.exit('Invalid configuration WAL frame checksum')
            count += 1
            if end:
                committed = count
        if indexed_salt == header[16:24] and indexed_count > committed:
            sys.exit('Configuration WAL is missing indexed commits')
        return committed


os.umask(0o077)
root = Path('/state')
if os.getuid() == 0 or not os.path.ismount(root):
    sys.exit('A dedicated non-root state mount is required')
fd = os.open(root, os.O_DIRECTORY | os.O_NOFOLLOW)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit('State already locked')
os.set_inheritable(fd, True)
scope = os.environ['SP_SCOPE']
if scope not in ('local', 'test', 'prod'):
    sys.exit('Invalid scope')
marker = root / 'scope'
business = root / 'business'
config = root / 'home/.local/share/snow-phone/config/language-model.sqlite3'
mode = sys.argv[1:]
if mode not in (['init'], ['serve'], ['check']):
    sys.exit('Use init, check or serve')
if root.stat().st_uid != os.getuid() or root.stat().st_mode & 0o077:
    sys.exit('Expected a private volume owned by the runtime UID')
fresh = not any(root.iterdir())
if fresh:
    if mode != ['init']:
        sys.exit('Run offline init first')
    for name in ('home','business','memory'):
        (root/name).mkdir()
else:
    if not marker.is_file() or marker.is_symlink() or marker.read_text() != scope:
        sys.exit('Unknown, incomplete or mismatched state')
    for path in (business,root/'memory',config.parent):
        if not path.is_dir() or path.resolve() != path:
            sys.exit('Unsafe or missing state directory')
    if not (business/'active.json').is_file() or not config.is_file() or not config.stat().st_size:
        sys.exit('Incomplete state')
    for path in config.parent.iterdir():
        if path.is_symlink() or not path.is_file() or path.stat().st_nlink != 1:
            sys.exit('Unsafe config file')
    # Keep the live database and all sidecars untouched, even on a failed check.
    # SQLite rebuilds the transient SHM index from the copied WAL.
    with tempfile.TemporaryDirectory(prefix='sp-config-') as work:
        target = Path(work) / config.name
        shutil.copyfile(config, target)
        journal = config.with_name(config.name + '-journal')
        if journal.exists() and journal.stat().st_size:
            sys.exit('Configuration journal requires offline recovery')
        wal = config.with_name(config.name + '-wal')
        snapshot = Path(work) / wal.name
        if wal.exists():
            shutil.copyfile(wal, snapshot)
        tip = verify_wal(target, snapshot, config.with_name(config.name + '-shm'))
        result = subprocess.run(['node','deploy/check-config.mjs',str(target),str(tip)],pass_fds=(fd,))
        if result.returncode:
            sys.exit('Existing configuration refused')
subprocess.run(['node','scripts/init-business.mjs',str(business)],check=True,pass_fds=(fd,))
if fresh:
    subprocess.run(['node','--input-type=module','-e',"""
import {privateLocation} from './server/dist/b2/location.js';
import {ConfigRepository} from './server/dist/b2/repository.js';
new ConfigRepository(privateLocation()).close();
"""],check=True,pass_fds=(fd,))
    with marker.open('x') as out:
        out.write(scope)
        out.flush()
        os.fsync(out.fileno())
    os.fsync(fd)
if mode == ['serve']:
    print('Local Qwen ASR is not bundled. No speech service is provisioned by this image.',flush=True)
    os.execvp('node',['node','server/dist/core/index.js'])

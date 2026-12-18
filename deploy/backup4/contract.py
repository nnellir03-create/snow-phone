import pathlib,sys
s=pathlib.Path(sys.argv[1]).read_text()
assert 'backup "$out" music-home' in s, 'music data missing'
assert s.count('checkpoint verify')==2
assert s.index('checkpoint verify')<s.index('backup "$out"')<s.rindex('checkpoint verify')
assert s.index('trap resume EXIT')<s.index('docker compose stop')
assert s.index('resume\n')<s.index('last-sealed.sha256')
assert 'journalHash' in s and 'journal/journal' in s
print('daily backup contract passed')
assert 'last-good' not in s
from check import verify_inventory,manifest_names
original={'version':1,'files':{'music-home/data':'abc','state/writer.sqlite3':'abc'}}
for bad in ({**original,'version':2},{**original,'files':{'state/writer.sqlite3':'abc'}},{**original,'files':{'music-home/data':'abc'}}):
    try: verify_inventory(original,bad)
    except ValueError: continue
    raise AssertionError('accepted altered inventory')
try: manifest_names([],['a'])
except ValueError: print('missing music, missing database, empty manifest and version mismatch rejected')
else: raise AssertionError('empty manifest')
try: manifest_names(['0'*64+'  app.js'],['app.js','index.js'])
except ValueError: print('incomplete nonempty manifest rejected')
else: raise AssertionError('partial manifest')

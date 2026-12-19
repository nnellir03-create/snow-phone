"""Patch the verified owner maintenance script; never open the live databases."""
import hashlib, pathlib
p=pathlib.Path('release/owner-settings1/ops.sh')
data=p.read_bytes()
if hashlib.sha256(data).hexdigest()!='5dbe5a4c92593edceabe1838a3778b6ef85fe152eebae9da1686962ee31b84bc':
    raise SystemExit('Owner script changed; review before upgrade')
s=data.decode()
s=s[:s.index('daily(){')]+'. release/backup4/daily.sh\n'+s[s.index('activate(){'):]
s=s.replace('test "$(du -sm state|cut -f1)" -lt 512','test "$(du -sm state|cut -f1)" -lt 2048')
s=s.replace('timeout 120 tar','timeout 180 tar')
s=s.replace('mv -Tn "$out.part" "$out"','mv -Tn "$out.part" "$out"\n test ! -e "$out.part"')
p.write_text(s)

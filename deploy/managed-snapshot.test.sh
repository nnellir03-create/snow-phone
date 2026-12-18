set -eu
umask 077
work=$(mktemp -d)
cd "$work"
mkdir -p state/{business,memory,media,config} backups config release/music-gate bin
touch compose.yaml compose.override.yaml release/music-gate/{compose.yaml,gate.mjs}
echo synthetic >state/business/history.sqlite3
echo synthetic >state/memory/receipt
echo excluded >state/session-links.txt
openssl req -x509 -newkey rsa:3072 -nodes -days 3 -subj /CN=test -keyout priv -out config/recovery.pem 2>/dev/null
sha256sum config/recovery.pem >config/recovery.sha256
cat >bin/docker <<'E'
#!/bin/sh
echo "$*" >> calls
case "$*" in
 "inspect -f {{.State.Health.Status}}"*) echo healthy;;
 "inspect -f {{.State.Status}}"*) echo exited:0:false;;
 "compose stop"*) touch stopped;;
 "compose start"*) test -e reviewed;touch started;;
 *) exit 78;;
esac
E
cat >bin/guard <<'E'
#!/bin/sh
set -eu
case "$1" in
 prepare) test ! -e veto;;
 freeze) test -f stopped;echo '{}' >"$2/background.json";;
 rearm) test -s "$2";test ! -e refuse;touch reviewed;;
 *) exit 1;;
esac
E
chmod +x bin/*
export PATH="$work/bin:$PATH"
run(){ bash /candidate/deploy/managed-snapshot.sh "$work" "$work/bin/guard"; }
touch veto
if run;then exit 1;fi
test ! -e stopped
rm veto
touch refuse
if run;then exit 1;fi
test ! -e started
test -e stopped
rm refuse
run
test -e started
for f in backups/*.cms;do
 sha256sum -c "$f.sha256"
 openssl cms -decrypt -binary -inform DER -inkey priv -in "$f" -out restored.tar
 tar tf restored.tar >members
 grep -qx state/business/history.sqlite3 members
 grep -qx state/memory/receipt members
 grep -qx background.json members
 if grep -E 'session-links|priv|approval.json' members;then exit 1;fi
done
echo managed-backup-PASS

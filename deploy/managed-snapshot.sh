#!/bin/bash
# Run only as a systemd oneshot with root-owned paths and an independent restart authority.
set -euo pipefail
umask 077
cd "${1:?project root}"
guard=${2:?approval helper}
test -x "$guard"
exec 9>backups/.snapshot.lock
flock -n 9
test "$(wc -l < config/recovery.sha256)" -eq 1
grep -Eq '^[0-9a-f]{64}  config/recovery.pem$' config/recovery.sha256
sha256sum -c config/recovery.sha256
openssl x509 -checkend 86400 -noout -in config/recovery.pem
for s in app music;do
 test "$(docker inspect -f '{{.State.Health.Status}}' snowphone-prod-$s-1)" = healthy
done
size=$(du -sm state | cut -f1)
free=$(df -Pm . | awk 'END{print $4}')
(( free > size + 6144 && size < 512 ))
stage=$(mktemp -d /tmp/snow-seal.XXXXXXXX)
out=backups/prod-$(date -u +%Y%m%dT%H%M%S%NZ).cms
tmp=$out.part
test ! -e "$out";test ! -e "$tmp"
set -C
"$guard" prepare
docker compose stop -t 60 app music
for s in app music;do
 test "$(docker inspect -f '{{.State.Status}}:{{.State.ExitCode}}:{{.State.OOMKilled}}' snowphone-prod-$s-1)" = exited:0:false
done
"$guard" freeze "$stage"
test -s "$stage/background.json";test ! -L "$stage/background.json"
timeout 90 tar --exclude=session-links.txt --exclude='*.log' -cf - state compose.yaml compose.override.yaml release/music-gate/compose.yaml release/music-gate/gate.mjs -C "$stage" background.json |
 openssl cms -encrypt -binary -aes-256-gcm -outform DER -recip config/recovery.pem -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256 -keyopt rsa_mgf1_md:sha256 >"$tmp"
test -s "$tmp";sync "$tmp"
mv -Tn "$tmp" "$out"
test ! -e "$tmp"
sha256sum "$out" >"$out.sha256"
sha256sum -c "$out.sha256"
sync -f backups
# No unconditional EXIT restart. A signed, fresh seal must match before start.
"$guard" rearm "$out" "$stage"
docker compose start music app
for i in $(seq 1 60);do
 if [ "$(docker inspect -f '{{.State.Health.Status}}' snowphone-prod-app-1)" = healthy ] && [ "$(docker inspect -f '{{.State.Health.Status}}' snowphone-prod-music-1)" = healthy ];then exit 0;fi
 sleep 2
done
docker compose stop -t 60 app music
exit 1

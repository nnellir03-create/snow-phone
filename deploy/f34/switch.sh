#!/bin/bash
set -euo pipefail
cd /opt/snowphone/prod
exec 9>backups/.snapshot.lock
flock -n 9
d=release/f34-e6427935
z=release/owner-settings1
app=snowphone-prod-app-1
sha256sum --quiet -c "$d/static.sha256"
sha256sum --quiet -c release/music3/edge.sha256
cmp compose.yaml "$z/candidate.yaml"
install_file(){ install -m "$3" "$1" "$2.f34-new"; mv -T "$2.f34-new" "$2"; }
probe(){
 docker exec "$app" node deploy/health.mjs
 for c in "$app" snowphone-prod-music-1 snowphone-budget-owner snowphone-music-gate-gate-1 snowphone-api1-relay-1 snowphone-qwen-bridge-1;do test "$(docker inspect -f '{{.State.Health.Status}}' "$c")" = healthy;done
 sha256sum --quiet -c release/music3/edge.sha256
 test "$(curl --max-time 8 -sS -o /dev/null -w '%{http_code}' https://private.snowphone.app/)" = 401
 test "$(curl --max-time 8 -sS -o /dev/null -w '%{http_code}' -H 'Sec-Fetch-Dest: iframe' -H 'Sec-Fetch-Site: same-site' https://verify.snowphone.app/private-challenge.html)" = 200
 systemctl is-active --quiet snowphone-prod-backup.timer
}
up(){
 docker compose config -q
 docker compose up -d --pull never --no-deps --wait --wait-timeout 95 app
 probe
}
rollback(){
 trap - ERR
 set +E
 echo restoring-compatible-baseline
 install_file "$d/fallback.yaml" compose.override.yaml 600
 up
 docker exec "$app" sha256sum /app/server/dist/business/recovery.js /app/小手机.html
 echo rollback-healthy
}
if [[ "$1" == rollback ]];then rollback; exit;fi
if [[ "$1" == prepare ]];then
 probe
 test ! -e "$d/prepared"
 cp -p compose.override.yaml "$d/original.yaml"
 cp -p release/backup4/daily.sh "$d/original-daily.sh"
 cp -p release/backup4/manifest "$d/original-manifest"
 install_file "$d/fallback.yaml" compose.override.yaml 600
 install_file "$d/daily.sh" release/backup4/daily.sh 755
 install_file "$d/backup.manifest" release/backup4/manifest 644
 (cd release/backup4;sha256sum --quiet -c manifest)
 docker compose config -q
 touch "$d/prepared"
 echo fallback-persistent
 exit
fi
test "$1" = activate
test -f "$d/prepared"
cmp compose.override.yaml "$d/fallback.yaml"
probe
(cd "$d/app";sha256sum --quiet -c manifest)
(cd release/backup4;sha256sum --quiet -c manifest)
trap 'rollback; exit 1' ERR
set -E
install_file "$d/candidate.yaml" compose.override.yaml 600
up
docker exec -i "$app" sh -c 'cd /app; sha256sum --quiet -c -' < "$d/app/manifest"
docker exec "$app" node --input-type=module -e "await import('./server/dist/b1/sdk-single-tool.js');await import('./server/dist/core/app.js')"
trap - ERR
echo candidate-healthy

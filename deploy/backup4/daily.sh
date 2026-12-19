# Loaded by the existing owner maintenance entry under its exclusive snapshot lock.
daily(){
 prepare
 healthy "$ctrl"
 cmp compose.yaml "$z/candidate.yaml"
 local d out base stamp journalHash
 for d in release/api1-8b4480b release/media-4c1c7df release/scene-656b4ee release/ob-f2-58fd3b6/0233a63 release/backup4; do
   (cd "$d"; sha256sum --quiet -c manifest)
 done
 test -d music-home
 test -f "$z/journal/journal"
 test "$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/music"}}{{.Source}}{{end}}{{end}}' snowphone-prod-music-1)" = "$PWD/music-home"
 test "$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/state"}}{{.Source}}{{end}}{{end}}' "$app")" = "$PWD/state"
 test "$(du -smc state music-home | tail -1 | cut -f1)" -lt 2048
 test "$(df -Pm . | awk 'END{print $4}')" -gt 8448
 stamp=$(date -u +%Y%m%dT%H%M%S%NZ)
 base="prod-$stamp.cms"
 out="backups/$base"
 trap resume EXIT
 docker compose stop -t 75 app music
 stopped "$app"
 stopped snowphone-prod-music-1
 checkpoint verify
 journalHash=$(sha256sum "$z/journal/journal")
 test -z "$(find state music-home ! -type f ! -type d -print -quit)"
 test "$(docker inspect -f '{{.Image}}' "$app")" = "$image" || test "$(docker inspect -f '{{.Image}}' "$app")" = "${image#*@}"
 python3 release/backup4/check.py inventory
 backup "$out" music-home "$z"/{package.tar,manifest,candidate.yaml,previous-snapshot.sh,journal/journal} release/backup4/{daily.sh,inventory.json,manifest,install.py,check.py,README.md,notify.sh,service.conf,timer.conf,alert.service}
 test "$journalHash" = "$(sha256sum "$z/journal/journal")"
 checkpoint verify
 healthy "$ctrl"
 trap - EXIT
 resume
 docker exec "$app" node deploy/health.mjs
 healthy "$ctrl"
 sha256sum -c "$out.sha256"
 cp "$out.sha256" backups/.last-sealed.tmp
 mv -T backups/.last-sealed.tmp backups/last-sealed.sha256
 sync -f backups
 echo backup4-complete
}

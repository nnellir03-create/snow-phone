#!/bin/bash
# No credentials. Probe only the local HTTPS edge, never follow redirects.
set -euo pipefail
host=private.snowphone.app
probe(){
  local label=$1 expected=$2 path=$3 headers challenge=no
  shift 3
  headers=$(curl -q --noproxy '*' --resolve "$host:443:127.0.0.1" --max-time 8 -sS -o /dev/null -D - "$@" "https://$host$path")
  grep -Eq '^HTTP/[^ ]+ 401' <<<"$headers" || { echo "$label unexpected-status"; return 1; }
  if grep -iq '^www-authenticate:' <<<"$headers"; then challenge=yes; fi
  echo "$label 401 challenge=$challenge"
  test "$challenge" = "$expected"
}
probe navigation yes / -H 'Sec-Fetch-Dest: document' -H 'Sec-Fetch-Mode: navigate' -H 'Accept: text/html'
probe heartbeat no /api/v1/b2/page-activity -X POST -H 'Sec-Fetch-Dest: empty'
probe daily no /api/v1/business/character-daily -X POST
probe audio no /api/v1/b2/music/audio -H 'Sec-Fetch-Dest: audio'
probe fetch no / -H 'Sec-Fetch-Dest: empty' -H 'Accept: text/html'
probe legacy yes / -H 'Accept: text/html,application/xhtml+xml'

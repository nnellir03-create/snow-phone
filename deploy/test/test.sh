#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
case "$1" in /*) envfile=$1 ;; *) exit 2 ;; esac
dc() {
  docker compose --env-file "$envfile" -p snowphone-test -f compose.yaml -f compose.private.yaml -f deploy/test/limits.yaml "$@"
}
dc config --format json | python3 -c '
import json,sys,re
a=json.load(sys.stdin)["services"]["app"]
v={x["target"]:x["source"] for x in a["volumes"]}
if not (a["network_mode"]=="none" and not a.get("ports")
        and a["user"]=="10001:10001" and a["environment"]["SP_SCOPE"]=="test"
        and re.fullmatch(r".+@sha256:[0-9a-f]{64}",a["image"])
        and v=={"/state":"/srv/example-test/state","/run/sp-edge":"/run/example-test",
                "/run/secrets/sp-edge":"/srv/example-test/config/edge"}):
    sys.exit("Unexpected TEST settings")
'
case "$2" in
  config) dc config --quiet ;;
  init|check) dc run --rm --no-deps app "$2" ;;
  up) dc up -d --wait ;;
  stop) dc stop ;;
  *) exit 2 ;;
esac

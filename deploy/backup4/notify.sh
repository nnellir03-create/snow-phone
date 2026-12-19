set -eu
umask 077
date -u +%FT%TZ > backups/last-failure.utc
logger -p user.err -t snowphone-backup "Backup service failed. Check last-sealed.sha256 and service health."

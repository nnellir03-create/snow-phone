# PRIVATE recovery

The existing daily timer uses Asia/Hong_Kong 04:30. Run the same service manually with
`systemctl start snowphone-prod-backup.service`. Check service result, app and music health,
backups/last-sealed.sha256 (encrypted only), backups/last-good.sha256 (last independent drill only) and the latest failure timestamp. An incomplete or unmatched archive
is not a recovery point. Preserve all old archives. The local journal alarm does not send email.
Monitor space and capture verified ciphertext and an independent hash off-host.

Recover on a disconnected host with clean ephemeral volumes. Verify the independently held
SHA-256 first. Decrypt CMS with the separately held RSA recovery key. Require successful
AES-GCM authentication before reading plaintext. Never stream unverified plaintext to tar.
Pin the exact app image and the independent check.py digest. Run check.py on authenticated input with the matching app image, trusted owner-checkpoint,
SP_SCOPE=prod and empty writable tmpfs /state, /journal, /restore and /tmp.
It verifies packages, SQLite, configuration, generation and ledger without starting the server.

For a cloud move, preserve the original numeric ownership from the archive, extract only
regular files and directories into new volumes. Restore overlay packages into their own
directories and verify each manifest. Keep music-home private. Supply pinned app, music
and gateway images from independent image storage. Recreate socket directories, networks,
TLS, edge credentials and the Qwen pairing separately. Keep the previous writer fenced.
Do not restore a stale billing watermark. Reconcile the current ledger before issuing a fresh
owner signer, refresh public trust, invalidate stale leases and reauthorize before enabling jobs.
No production signer, edge password or recovery private key is shipped as a recovery file.
Never overwrite live volumes or initialize missing databases during recovery.

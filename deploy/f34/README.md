# F3/F4 production overlay on G2

The runtime combines the pinned G2 image and the six application mounts prepared by preflight.py. These files record the 2026-12-19 release procedure. Do not run preflight or switch automatically on checkout. They require the original host layout, trusted deployment inputs and explicit operational approval. Keep generated Compose files, archives, credentials, user data and logs outside Git.

## Version boundaries

- Application baseline 61c5454 includes F4-09 and the SQLite media history replay fix. The model picker hotfix changes only the served HTML. The release directory retains its original name f34-e6427935.
- The original G2 backup procedure in ../backup4 is the input to preflight.py. The latter adds the F3/F4 application archive, pinned manifest, verification script, candidate and fallback configuration, and recovery compatibility module to the daily encrypted backup.
- Preserve the original verification material for each older archive. Use the matching verified release files and an independently recorded static inventory digest when restoring. verify.py here matches the picker release. Do not use it for earlier snapshots. A rebuild may have different archive hashes. Validate the original bytes before restoring.
- Before rollback, freeze writes and provider dispatch and reconcile pending promises, receipts, the latest generation and the billing ledger. Test data compatibility on an independent volume before enabling the fallback. Never replay pending follow-ups as idle messages.

## Picker release SHA-256

| Component | Digest |
| --- | --- |
| Served HTML (CRLF) | 6bb2163d0e11782fc37ec5b2adcf30d045b555369e197309cf6777c4f6fc50c5 |
| app.tar.gz | 0d381433141d92bc9377e8f3303cc544197d1eba942a57590159662579a1dd70 |
| app/manifest | 072225f7b42e280abb95080fc6ace9e231dfebff97497d811df7f822a2a17585 |
| static.sha256 | c4f5db3fb65a6c32073767b086a760456109069bee4cda5646660677877fc813 |

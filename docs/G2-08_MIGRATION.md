# Isolated validation and migration

Use an empty Linux amd64 Docker context, Python 3.12+, OpenSSL 3 and synthetic data only. Keep all inputs, keys and outputs outside Git. Use the R2 release file with an independently trusted copy of the OCI artifact. Check its transport checksum and OCI index before loading. Verify the runtime locally from the repository root.

    python3 deploy/validation/verify.py --env-file deploy/test/test.env.example -f compose.yaml
    docker run --rm --init --network none --cap-drop ALL --security-opt no-new-privileges --read-only --cpus 1.25 --memory 1536m --memory-swap 1536m --tmpfs /tmp:mode=1777,size=256m --tmpfs /state:mode=0700,uid=10001,gid=10001,size=256m --entrypoint node -v "${PWD}/deploy/validation/bench.mjs:/bench.mjs:ro" snowphone@sha256:6514782c5da806f31ce9775bc3d878c20c15ad1207ef6ec53b812390c6f30f58 /bench.mjs quick
    python3 deploy/validation/test_backup.py
    python3 deploy/validation/tz/check.py

The quick run exercises two iterations after warm-up. Omit quick for 60 bounded iterations at five-second intervals. Observe host vmstat, MemAvailable, free space and container stats. Stop on OOM, sustained paging, backlog or abnormal latency. Do not run concurrent loads.

The timezone check requires the exact R3 candidate in meta.json. Run the longer exercise from deploy/validation with python3 tz/lab.py only after independently checking the local snowphone-g204:final Playwright harness. It uses three fresh random volumes including a signing ledger. Retain them privately for investigation and dispose of them separately. Never attach an existing state volume. Do not use Python optimization flags.

## Portable backup

1. Stop dispatch and all writers. Confirm shutdown and exclusive access. Snapshot the complete generation tree, active pointer, history, SQLite files and sidecars, media and recovery media, OB root, receipts, F2 state, and required non-secret config. Preserve internal paths. Record schema, image digest, ownership and reference counts. Exclude session material, keys and authentication files. Keep necessary keys separately encrypted. Do not use this R2 procedure for R3 external seals.
2. In a fresh private staging directory validate the inventory, generate SHA256SUMS for every regular file except the root manifest using sha256sum with relative names, and create a tar.gz outside staging. Use only files and directories. The small TEST utility limits extraction to under 96 MiB and 1024 entries. It assumes exclusive trusted staging and performs no live database snapshot.
3. Pin the public certificate file hash independently. Run the following commands on separate hosts. Transfer the ciphertext separately from the trusted hashes and private key. Use an owner-only 0400 private key and an empty private parent directory. Preserve a verified, independently protected second key copy before any future production use.

    python3 backup.py seal input.tar.gz INPUT_SHA256 public.pem CERT_SHA256 data.cms
    python3 backup.py restore data.cms CIPHER_SHA256 private.pem INPUT_SHA256 new-root

Run from the offline workspace with absolute paths to deploy/validation/backup.py. Seal prints the ciphertext digest. Restore checks both hashes and the file manifest before publishing new-root/verified. A nested receipt package requires separate verification. The included smoke test uses disposable keys and a single synthetic file.

4. Provision a separate project, volume, credentials and edge path on the target. Preserve container paths and ownership. Check database integrity, role counts, chat digests, media references, OB retrieval, receipt deduplication and F2 state before permitting writes. Test a write and restart in isolation. Keep the source stopped and recoverable.
5. Only after separate authorization validate TLS and authentication, lower DNS TTL, switch the TEST record and monitor. On failure stop the target, reconcile any new writes offline, revert DNS and restore the verified source. Never run both writers or restore over the original.

# G2-08 · Capacity and recovery evidence

**CONDITIONAL** for isolated, low-load synthetic TEST. G2-09 is blocked. G2-10 remains frozen. No production data, live providers or production deployment are part of this review.

## Evidence boundaries

G2-07 PR #6 merged at 2afa5e9e002bc692315c7837b84e9115e1fb5884. The earlier runtime source was 99bbc1c10739fd963cbc943bd537b6d4b66040ee. R2 pins that source and OB 115d831d979bf67efc7150f976e2cb34c333c935 in [release.json](../deploy/validation/release.json). R3 used a separate [instrumented candidate](../deploy/validation/meta.json). Neither image represents a build of this PR.

The 2 shared vCPU, 4 GiB TEST host ran 61 cycles in 310.42 s (31 chats, 30 SSE, 65 reads, 18 writes, 61 completed tasks). Minimum available memory was 2,816,440 KiB. Container peak was 383,012,864 bytes. Keep concurrency low. These short observations cannot establish sustained capacity or support a 2 GiB sizing decision.

## Independent reviews (07)

- R1 closed P2 and P3. The original package had no write receipts. A separate nonempty package matched eight snapshots across hosts with zero re-extractions on two reopens of completed tasks. Preserve internal paths. Lost receipts and partial commits remain unverified. Across 19 samples heap peaked at 30,210,688 bytes at 103.223 s. Process sampling yielded Node/OB RSS maxima of 106452/165528 KiB. The external meter observed 114528/164432 KiB. Do not add maxima across sources or substitute a phase sample for the run peak.
- R2 APPROVE. 43 hashes and 215 image files checked. Full suite passed twice (343 each). Chromium crashed on the first F2 run (129/130) then passed 130/130. Cause unresolved. The resident TEST image was not replaced.
- R3 APPROVE within controlled TEST after R1 and timezone correction. External evidence and budget checks, dynamic activity authorization and fail-closed restart checks addressed the two P1s. Two closed-page runs lasted 131.607 and 131.891 seconds with synthetic messages and OB coordination. Forced exit blocked offline verification. Manual recovery and power loss remain unverified. P2 corrected the six invalid UTC windows. Boundary checks passed 144/144 independently, 24/24 and six fresh initializations locally. The six initializations did not repeat the full browser exercise.
- R4 APPROVE on R2. Independent review checked digests and logs, without decrypting. A separate Linux host recovered the synthetic archive independently of the Windows account. 64 primary and 14 supplementary files, 20 database/table checks, six negative probes and 87 protected files were covered. The primary receipt set was empty. A single private key remains a risk. Concurrent restore and R3 ledger migration remain unverified.

See [validation and migration](G2-08_MIGRATION.md). Historical counts do not substitute for CI or post-merge regression.

# G2-07 · Isolated TEST

The cloud exercise used source 99bbc1c10739fd963cbc943bd537b6d4b66040ee. The example pins the subsequent G2-08 R2 candidate for isolated use. It does not describe a live upgrade.

## Linux procedure

Use a clean host with a dedicated Docker context. Copy deploy/test/test.env.example outside the checkout. Keep the example paths or update the script allowlist and tmpfiles rule together. Provision a separate state directory (10001, 0700) and a fresh proxy token file (10001, 0400). Never reuse another environment's mounts, cookies or proxy credentials. Install socket.conf.example as a .conf under /etc/tmpfiles.d and run systemd-tmpfiles --create with that file. Ensure docker.service requires and starts after systemd-tmpfiles-setup.service. Verify the socket parent owner, proxy group and 2750 mode before starting Docker.

Load the digest-verified image locally. Run following commands from a clean shell with no SP overrides. Check project ownership before use.

    sh deploy/test/test.sh /absolute/test.env config
    sh deploy/test/test.sh /absolute/test.env init
    sh deploy/test/test.sh /absolute/test.env check
    sh deploy/test/test.sh /absolute/test.env up

Only initialize a fresh empty state. For existing data start with check. Verify container health, OB stdio and socket permissions before enabling a separate TEST site using deploy/Caddyfile.example with independent host credentials. Validate before reload. Check anonymous and wrong-password denial, authenticated access and unchanged maintenance response on the unrelated site. Roll back the TEST site to maintenance first, then use the stop action and preserve state. Restore the previous digest only with compatible data.

## Sanitized acceptance record

The low-load synthetic TEST demonstrated authenticated entry, unauthorized denial, persistence across recreation and isolated same-machine restore. SSE and F2 probes used an isolated copy of the image. The private maintenance site remained separate. The app had no published ports and OB used stdio.

07 accepted the socket parent recreation and startup ordering correction after simulation (R1 APPROVE). A real host reboot and automatic fallback remain unverified. A brief 502 is possible. Templates here omit operational credentials and host configuration.

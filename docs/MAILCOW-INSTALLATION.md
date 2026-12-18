# Mailcow installation

Follow the official docs; this page only lists what the platform needs. Research basis: `docs/research/mailcow-api.md` (release `2026-12a`).
Official: https://docs.mailcow.email/getstarted/prerequisite-system/ and https://docs.mailcow.email/getstarted/install/

## Requirements (research §13)
- Linux x86_64 or ARM64 on KVM/ESX/Hyper-V (not OpenVZ, LXC or NAS). Debian 11-13, Ubuntu 22.04+, Alma/Rocky 8/9.
- RAM at least 6 GiB + 1 GiB swap (8 GiB advised for 5-10 users); 20 GiB disk before mail. `SKIP_CLAMD=y`/`SKIP_FTS=y` save RAM.
- Docker >= 24.0.0 and Compose >= 2.0 from Docker's own repository.
- Public IPv4, free ports 25, 465, 587, 143, 993, 110, 995, 4190, 80, 443. Many providers block outbound/inbound port 25; ask the provider before buying a server.
- Host firewalling: use the DOCKER-USER/FORWARD chain, not INPUT.

## Install (official)
```bash
umask 0022
cd /opt && git clone https://github.com/mailcow/mailcow-dockerized && cd mailcow-dockerized
./generate_config.sh        # asks for MAILCOW_HOSTNAME, e.g. mail.company.uz
docker compose pull && docker compose up -d
```
Log in to `https://mail.company.uz` (change the default admin password immediately), then run the DNS steps in DNS-CONFIGURATION.md.

## API key for the platform
Mailcow UI > System > Configuration > Access > Administrators > API > Add API key: read-write, and put the **platform host's public IP** in "allowed IPs" (a key without a matching allowed IP is rejected with 401). Put the key in `MAILCOW_API_KEY`. Do not enable "skip IP check" on an internet-reachable API.

## Updating
Use Mailcow's own `./update.sh`. Pin and check the version (`GET /api/v1/get/status/version`); the API changed noticeably in `2026-12`, so re-check the platform after major updates.

## Extra services
Mailcow's official extension point is `docker-compose.override.yml` in its root. The platform deliberately does not use it: it runs as its own compose project (`docker-compose.yml` in this repo).

## Not verified here
Docker and Mailcow could not be run on the development machine (Windows, no Docker). Nothing in this repository was tested against a real Mailcow.

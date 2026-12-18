# Deployment

Target: one Linux server with Docker, Mailcow already installed (MAILCOW-INSTALLATION.md) and DNS done (DNS-CONFIGURATION.md). **The files below were written but never run** (dev machine: Windows, no Docker).

## Layout
| Component | Where | Ports |
|---|---|---|
| Mailcow | `/opt/mailcow-dockerized`, hostname `mail.company.uz` | 25, 80, 110, 143, 443, 465, 587, 993, 995, 4190 |
| Platform web (nginx) | `docker-compose.yml`, hostname `admin.company.uz` | 8443 (TLS) |
| Platform server, postgres | same compose project, internal network | none published |

`admin.company.uz:8443` avoids Mailcow's 443. To use plain 443 for both you would need a host reverse proxy in front of Mailcow, see https://docs.mailcow.email/post_installation/reverse-proxy/r_p/ (not set up here).

## Steps
1. Open firewall port 8443 (DOCKER-USER chain if you filter).
2. Get a certificate for `admin.company.uz` (for example certbot with the DNS-01 challenge, since ports 80/443 belong to Mailcow) and place `fullchain.pem` and `privkey.pem` in `./certs/`. Renew before expiry and `docker compose restart web`.
3. `cp .env.production.example .env.production`, fill in secrets (`openssl rand -base64 48` for each JWT secret and the postgres password), the Mailcow API key, `SERVER_IPV4`. Allow the platform host IP on the Mailcow API key.
4. `mkdir -p /var/backups/mailcow` (the compose bind mount; the cron script fills it).
5. `docker compose --env-file .env.production up -d --build`. The server runs `prisma migrate deploy` on every start.
6. Open `https://admin.company.uz:8443/register`, create the first super admin, then add domains.
7. Install the Mailcow backup cron (BACKUP-RESTORE.md).

Notes: `TRUST_PROXY=1` is fixed in compose (one proxy hop). Container healthcheck calls `/api/health`. Update the platform with `git pull && docker compose --env-file .env.production up -d --build`; update Mailcow only with its own `update.sh`. Never edit Mailcow's compose file.

## Not verified
Image builds, compose startup, TLS, the Mailcow API connection from the container, pg_dump version compatibility, and real mail delivery (needs public IP, open port 25, PTR, provider permission).

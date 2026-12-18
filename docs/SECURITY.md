# Security

- **Auth:** argon2id hashes; access JWT 15 min kept in browser memory; refresh token opaque, stored hashed, rotated on every use, reuse revokes the whole session family; cookie httpOnly + SameSite=Strict + Secure (production), path `/api/auth`. Because the cookie is Secure, the platform must be served over HTTPS.
- **Registration:** only while zero users exist.
- **Rate limits:** global 300/15 min; failed logins limited per IP+email.
- **Authorization:** role-based permissions on every route plus domain scoping for DOMAIN_ADMIN (out-of-scope objects return 404). See API.md.
- **Input:** Zod validation, 100 kb body limit, helmet headers, CORS limited to `CORS_ORIGIN`.
- **Secrets:** never log or store mailbox passwords; Mailcow logs are sanitised before display. Keep `.env.production` out of git, mode 600. The Mailcow API key acts as an administrator: restrict it by allowed IP and rotate it if leaked.
- **Proxy:** `TRUST_PROXY=1` is set in compose because exactly one proxy (the web container) sits in front. Wrong values let clients spoof their IP (rate limits, audit log). Format: `false`, a hop count, or `loopback`.
- **Audit:** logins, writes and denials of the main operations are recorded (`/api/audit-logs`).
- **Network:** only port 8443 of the platform is published; postgres and server stay on an internal network. Mailcow firewall guidance: DOCKER-USER chain.
- **Mailcow-side protections** (Rspamd, Fail2Ban/netfilter, DKIM/SPF/DMARC) are Mailcow's; the platform displays them, it does not replace them.

Known gaps: see "Known limitations" in README.md (e.g. access tokens stay valid up to 15 min after logout). No external security audit or penetration test was done.

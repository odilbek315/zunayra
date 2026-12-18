# API reference

Base path `/api`. JSON in, JSON out. Derived from `apps/server/src/modules/*/*.routes.ts` and `*.schemas.ts`.

**Conventions**
- Auth: `Authorization: Bearer <accessToken>` (15 min). Refresh token is an httpOnly `SameSite=Strict` cookie scoped to `/api/auth` (`Secure` in production).
- Errors: `{ "error": { "code", "message", "details?" } }` (codes: `VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `INTERNAL`, ...).
- Lists: query `page`, `pageSize`, `search`; response `{ items, total, page, pageSize }`.
- `DELETE` of domains, mailboxes, aliases, lists, users, organizations takes a body `{ "confirm": "<exact name/address>" }` and returns 204.
- Rate limits: 300 requests / 15 min per client globally; failed logins limited per IP+email.
- Roles: SUPER_ADMIN (everything); ADMIN (all except `org:manage`, `security:read`, `backup:manage`, `settings:manage`); DOMAIN_ADMIN (domains/mailboxes/aliases/monitoring/statistics, only for assigned domains); VIEWER (read only: domains, mailboxes, aliases, monitoring, statistics).

## Auth (`/api/auth`)
| Method | Path | Permission | Body / notes |
|---|---|---|---|
| POST | /register | none; only while zero users exist | `{email, password(12+, letter+digit), name, organizationName}` creates the first SUPER_ADMIN |
| POST | /login | none | `{email, password}` returns `{accessToken, user}` and sets the refresh cookie |
| POST | /refresh | refresh cookie | rotates the refresh token, returns a new `accessToken`; reuse of an old token revokes the session family |
| POST | /logout | refresh cookie | revokes the session, 204 |
| GET | /me | authenticated | `{user, organization}` |
| POST | /change-password | authenticated | `{currentPassword, newPassword}` |
| GET | /sessions | authenticated | own active sessions |
| DELETE | /sessions/:id | authenticated | revoke one own session |

## Organizations (`org:manage`, SUPER_ADMIN)
GET `/` list; POST `/` `{name}`; GET `/:id`; PUT `/:id` `{name?, isActive?}`; DELETE `/:id` `{confirm}`.

## Users (`user:manage`)
GET `/`; GET `/:id`; POST `/` `{email, name, password, role, organizationId?, domainIds?}`; PUT `/:id` `{name?, role?, isActive?, domainIds?}`; DELETE `/:id` `{confirm: email}`.

## Domains (`/api/domains`)
| Method | Path | Permission | Body / notes |
|---|---|---|---|
| GET | / | domain:read | filters `isActive`, `organizationId` |
| POST | / | domain:create | `{name, organizationId?, description?, maxMailboxes, maxAliases, totalQuotaMiB, defaultMailboxQuotaMiB, maxMailboxQuotaMiB}` (defaults 50/400/10240/1024/5120; default <= max <= total). Returns `{domain, dnsRecords, warnings?}` |
| POST | /sync | SUPER_ADMIN | reconcile all domains with Mailcow |
| GET | /:id | domain:read | |
| GET | /:id/dns-records | domain:read | records to create at the DNS provider |
| GET | /:id/dns-check | domain:read | live DNS lookup status per record |
| PUT | /:id | domain:update | `{description?, isActive?, quota fields?}` (name immutable) |
| DELETE | /:id | domain:delete | `{confirm: domain name}` |
| POST | /:id/sync | domain:update | reconcile one domain |

## Mailboxes (`/api/mailboxes`)
| Method | Path | Permission | Body / notes |
|---|---|---|---|
| GET | / | mailbox:read | filters `domainId`, `status` (ACTIVE, DISABLED, LOGIN_DISABLED) |
| POST | / | mailbox:write | `{domainId, localPart, displayName, password(10+, letter+digit), quotaMiB?}` |
| GET | /:id | mailbox:read | usage, last logins |
| PUT | /:id | mailbox:write | `{displayName?, quotaMiB?, status?}` (address cannot change) |
| POST | /:id/reset-password | mailbox:write | `{password}`, 204 |
| POST | /:id/disable, /enable, /block-login | mailbox:write | no body |
| DELETE | /:id | mailbox:write | `{confirm: address}`; deletes the mail data |

## Aliases (`/api/aliases`) and distribution lists (`/api/distribution-lists`)
Permissions `alias:read` (GET) / `alias:write` (others). Filter `domainId`.
- Aliases: POST `{domainId, address, goto[1..200], isActive?, publicComment?}`; GET/PUT/DELETE `/:id` (PUT `{goto?, isActive?, publicComment?}`; DELETE `{confirm}`).
- Lists: POST `{domainId, name, description?, address, members[1..200]}`; PUT `/:id` `{name?, description?}`; POST `/:id/members` `{add?[], remove?[]}`; DELETE `/:id` `{confirm}`.

## Monitoring (`monitoring:read`)
GET `/monitoring/health`, `/services`, `/resources`, `/tls`. Report "Mailcow unreachable" honestly instead of fake data.

## Statistics (`statistics:read`)
GET `/statistics/overview`; `/statistics/email-traffic?hours=1..168` (default 24); `/statistics/mailboxes` (usage, top mailboxes).

## Security (`security:read`, SUPER_ADMIN)
GET `/security/events?type=&limit=1..500`; GET `/security/fail2ban`. Log lines are sanitised (passwords/keys removed).

## Audit (`audit:read`)
GET `/audit-logs` filters `action`, `entityType`, `actorId`, `result` (SUCCESS|FAILURE), date range, plus paging.

## Backups (`backup:manage`, SUPER_ADMIN)
GET `/backups` (paged); GET `/backups/mailcow-status` (`{configured:false}` or `{configured:true, status}` from the host cron status file); GET `/backups/:id`; POST `/backups` runs `pg_dump` of the platform DB (201, or 500 with the recorded error); POST `/backups/:id/verify` re-hashes the file (`{ok, reason?, record}`). There is no restore endpoint.

## Settings and webmail
GET `/settings` (`settings:manage`): read-only runtime settings (no secrets). GET `/webmail` (any authenticated user): `{url, sso:false}`; Mailcow has no mailbox SSO API, users sign in with their mailbox password.

## Health
GET `/health` (no auth): `{status:"ok"}`.

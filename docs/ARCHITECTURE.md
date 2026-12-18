# Architecture

```
Browser --HTTPS:8443--> web (nginx: static React client, proxies /api)
                          |  (TRUST_PROXY=1)
                          v
                        server (Express + Prisma) --> postgres (platform data)
                          |  HTTPS + X-API-Key
                          v
                        Mailcow (separate stack, mail.company.uz): Postfix, Dovecot, SOGo, Rspamd
```

- **Mailcow** (installed per its official docs, see MAILCOW-INSTALLATION.md) is the source of truth for mail configuration and delivers mail. The platform never touches Mailcow's compose files or containers.
- **Server** (`apps/server`): Express, Zod validation, Prisma/PostgreSQL, argon2id password hashes, JWT access (15 min) + rotating opaque refresh tokens. Every write goes to Mailcow first, then the local metadata row; `sync` reconciles differences (orphans are marked, never deleted in Mailcow).
- **Client** (`apps/client`): React + Vite + Tailwind + TanStack Query, English strings via react-i18next.
- **Mock Mailcow** (`apps/mailcow-mock`): in-memory stand-in for development and tests only. It proves the platform's code paths, not real mail delivery.
- **Data** (`prisma/schema.prisma`): Organization, User, Domain, DomainMember, Mailbox, MailAlias, DistributionList, AuditLog, RefreshToken, ServerStatus, BackupRecord. Mailbox passwords are never stored locally.
- **Distribution list** = Mailcow alias with several `goto` recipients plus local name/description.
- Platform and Mailcow share a host but not ports: Mailcow uses 25/80/110/143/443/465/587/993/995/4190; the platform web uses 8443 (the server and database are not published).

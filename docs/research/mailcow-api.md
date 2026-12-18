# Mailcow REST API: integration contract (research notes)

Researched 2026-12-18 against **mailcow-dockerized release `2026-12a`** (released 2026-12-17; the latest tag on the releases page). On the research date, `master` was byte-identical to `2026-12a` for every source file cited here.

## Sources (cited below as [S1]..[S12])

| ID | Source |
|----|--------|
| S1 | OpenAPI spec: https://github.com/mailcow/mailcow-dockerized/blob/2026-12a/data/web/api/openapi.yaml (`#Lnnn` = line) |
| S2 | Router: https://github.com/mailcow/mailcow-dockerized/blob/2026-12a/data/web/json_api.php |
| S3 | API-key auth: https://github.com/mailcow/mailcow-dockerized/blob/2026-12a/data/web/inc/sessions.inc.php#L50-L112 |
| S4 | Docs, API: https://docs.mailcow.email/manual-guides/mailcow-UI/u_e-mailcow_ui-api/ |
| S5 | Docs, system prerequisites: https://docs.mailcow.email/getstarted/prerequisite-system/ |
| S6 | Docs, DNS: https://docs.mailcow.email/getstarted/prerequisite-dns/ |
| S7 | Docs, backup: https://docs.mailcow.email/backup_restore/b_n_r-backup/ ; restore: https://docs.mailcow.email/backup_restore/b_n_r-restore/ |
| S8 | Script: https://github.com/mailcow/mailcow-dockerized/blob/2026-12a/helper-scripts/backup_and_restore.sh |
| S9 | Docs, reverse proxy: https://docs.mailcow.email/post_installation/reverse-proxy/r_p/ ; SSL (SKIP_LETS_ENCRYPT): https://docs.mailcow.email/post_installation/firststeps-ssl/ |
| S10 | Docs, install: https://docs.mailcow.email/getstarted/install/ ; config template: https://github.com/mailcow/mailcow-dockerized/blob/2026-12a/generate_config.sh |
| S11 | Docs, override usage: https://docs.mailcow.email/post_installation/firststeps-ip_bindings/#ipv6-binding , https://docs.mailcow.email/manual-guides/Docker/u_e-docker-cust_dockerfiles/ , https://docs.mailcow.email/third_party/gitea/third_party-gitea/ |
| S12 | Releases: https://github.com/mailcow/mailcow-dockerized/releases (latest -> `/releases/tag/2026-12a`) |

**Version caveat.** The spec was heavily rewritten in `2026-12`: it grew from 8,027 to 14,637 lines. Mailbox groups first appear in the `2026-11` spec, and `get/status/host/ip` first appears in `2026-12`. In `2026-10`, `edit/rl-domain/` and `edit/rl-mbox/` were written with a trailing slash. Specs up to `2026-10` documented far fewer routes. The routing itself lives in `json_api.php` [S2], so an older server may still serve undocumented routes. Every running instance serves its own spec at `https://<host>/api` [S4]. **Pin the target server version** (`GET /api/v1/get/status/version`) and check it before relying on newer routes.

---

## 1. Authentication

- **Header:** `X-API-Key: <key>`. The server strips everything outside `[a-zA-Z0-9-]` and looks the key up in the `api` table with `active='1'` [S3 L50-53, S1 L36-43, S4].
- **Access levels:** `access = 'rw'` gives read-write; anything else is read-only [S3 L64-68]. **Read-only keys may use `get` routes only** [S1 L8-10]. A write with a read-only key returns HTTP **403** `{"type":"error","msg":"API read/write access denied"}` [S1 Forbidden response]. **A key acts as an administrator** [S1 L12].
- **Failures:** an unknown or inactive key returns **401** `{"type":"error","msg":"authentication failed"}`. A disallowed IP returns 401 `api access denied for ip <addr>` [S1 Unauthorized, S3 L80].
- **IP allowlist:** each key has `allow_from` (IPs/CIDRs, separated by space, comma, semicolon or newline) and a `skip_ip_check` flag [S3 L57-60]. The docs say to use "Skip IP check" only when the API is not reachable from the internet [S4].
- **Creating keys in the UI:** System > Configuration > Access > Administrators, card "API", then "Add API key". The form has description, Read-Only/Read-Write, allowed IPs/CIDR, skip IP check and active [S4].
- **Creating keys in mailcow.conf (service keys):** `API_KEY=` (read-write), `API_KEY_READ_ONLY=` and `API_ALLOW_FROM=172.22.1.1,127.0.0.1` (comma-separated). Without a valid `API_ALLOW_FROM` entry, both keys are ignored. Allowed characters are `a-z A-Z 0-9 -`. The values apply on PHP-FPM start (`docker compose up -d`). The UI and API cannot change or delete these keys [S4, S10 generate_config.sh L416-424].
- **Sessions:** a valid key starts a PHP session, and clients that keep the cookie can omit the key. Rotating, disabling or deleting the key ends those sessions [S4, S3 L108-112]. *Implementation note: a stateless HTTP client is simplest. Do not persist cookies.*
- **Logging:** requests are logged under System > Information > Logs > API, and are also readable via `get/logs/api` [S4].
- **Role restriction:** the `status/*` routes run only when the session role is `admin` [S2 L1500-1501]. API keys are admin, so this works.

## 2. General request/response conventions [S1 L15-29]

- `get` routes use **GET**. All other routes use **POST** with `Content-Type: application/json`.
  - **add**: the body is the new object.
  - **edit**: the body is `{"items": [...], "attr": {...}}`, where `items` are the target IDs/names and `attr` holds the values to set.
  - **delete**: the body is a JSON array of IDs/names.
- **Write responses** are **HTTP 200 even on failure; always inspect `type`.** The body is one of:
  - An array of `Message` objects: `{type: "success"|"danger"|"warning"|"info", log: [...], msg: string | [langKey, ...placeholders]}`. `msg` is a language-file key such as `alias_added`, `domain_exists` or `mailbox_quota_exceeded` [S1 L45-72].
  - A single object, when no message was produced: `{"type":"success","msg":"Task completed"}` or `{"type":"error","msg":"Cannot add item"}` [S1 L77-93].
  - Example: `[{"type":"success","log":["mailbox","add","alias",{...}],"msg":["alias_added","alias@example.org"]}]` [S1 WriteResult].
  - **Treat `danger` and `error` as failures.**
- **Read responses** return the object or list. **An empty result is `{}` or `[]`**, and `all` routes with no rows return `{}`, not `[]`. Normalize both [S1 L26-27].
- **Other HTTP statuses:** an unknown route returns 404, invalid JSON returns 400, and a wrong method returns 405 [S1 L28-29].
- **Flags:** booleans are generally accepted as `0`/`1` or `"0"`/`"1"`. Read responses return integers `0`/`1` and also repeat them as `*_int` fields [S1 schemas].
- **Units:** **write bodies take quotas in MiB. Read responses return quotas and sizes in BYTES** [S1 L105-108, L4426, L6470, L727-728].

## 3. Domains

| Op | Method + path | Body |
|---|---|---|
| list | `GET /api/v1/get/domain/all` (optional `?tags=a,b`) | – |
| get | `GET /api/v1/get/domain/{domain}` (an alias-domain name returns its target) | – |
| add | `POST /api/v1/add/domain` | see below |
| edit | `POST /api/v1/edit/domain` | `{items:[domain...], attr:{...}}` |
| delete | `POST /api/v1/delete/domain` | `["example.org"]` |

Sources: [S1 L8465, L4419, L6465, L5608].

- **Add body** (quotas in MiB; fields not sent come from the domain template, default `Default`):
  - Required: `domain`.
  - Optional: `description`, `template`, `aliases` (max aliases), `mailboxes` (max mailboxes), `defquota` (MiB, ≠0), `maxquota` (MiB per mailbox, ≠0), `quota` (MiB, whole domain).
  - Flags: `active`, `gal`, `backupmx`, `relay_all_recipients`, `relay_unknown_only` (0/1).
  - Other: `tags[]` (≤25), `rl_value`, `rl_frame` (`s|m|h|d`), `dkim_selector`, `key_size` (empty/0 = no DKIM key), `restart_sogo` (0/1).
  - Add also creates a DKIM key and sets the rate limit. **SOGo sees a new domain only after a restart**, so send `restart_sogo: 1` [S1 L4419-4530].
  - Messages: `domain_added`, `dkim_added`, `rl_saved`. Errors: `domain_invalid`, `domain_exists`, `maxquota_empty`.
- **Edit attr:** the same names plus `relayhost` (transport ID, 0 = none).
  - Fields not sent keep their value. `aliases`, `maxquota` and `quota` sent as 0 or empty also keep their value.
  - `tags` are **added**, not replaced. Sending a tag the domain already has "ends the call without an answer after saving the rest" [S1 L6467-6474].
  - Errors: `max_quota_in_use`, `mailboxes_in_use`, `aliases_in_use`.
- **Delete** works only for domains **without mailboxes/resources** (error `domain_not_empty`). It deletes the domain's aliases and alias domains, but **the DKIM key is kept** [S1 L5608-5615].
- **Response fields** (`Domain` schema, sizes in bytes) [S1 L105-220]:
  - Identity and text: `domain_name`, `domain_h_name`, `description`.
  - Quotas and usage: `max_new_mailbox_quota`, `def_new_mailbox_quota`, `quota_used_in_domain` (string|int), `bytes_total` (string|int), `msgs_total` (string|int).
  - Counts and limits: `mboxes_in_domain`, `mboxes_left`, `max_num_aliases_for_domain`, `max_num_mboxes_for_domain`, `def_quota_for_mbox`, `max_quota_for_mbox`, `max_quota_for_domain`, `aliases_in_domain`, `aliases_left`.
  - Flags (each with an `*_int` copy): `backupmx`, `gal`, `active`, `relay_all_recipients`, `relay_unknown_only`.
  - Other: `relayhost`, `rl` (`{value, frame}` or `false`), `created` (`YYYY-MM-DD hh:mm:ss`), `modified`, `domain_admins` (comma string or `-`), `tags` (absent if none).
- **Related routes:** `search/domain` (DataTables-style server paging), alias domains (`get|add|edit|delete alias-domain`), domain templates, `delete/domain/tag/{domain}`.

## 4. Mailboxes

| Op | Method + path | Body |
|---|---|---|
| list | `GET /api/v1/get/mailbox/all`, `GET /api/v1/get/mailbox/all/{domain[,domain]}` | – |
| list (faster) | `GET /api/v1/get/mailbox/reduced[/{domains}]` | – |
| get | `GET /api/v1/get/mailbox/{address}` | – |
| add | `POST /api/v1/add/mailbox` | `MailboxAdd` |
| edit | `POST /api/v1/edit/mailbox` | `{items:[address...], attr: MailboxEdit}` |
| delete | `POST /api/v1/delete/mailbox` | `["user@example.org"]` |

Sources: [S1 L12138-12240, L9736, L4935, L6772, L5778].

- **Gotcha:** `get/mailbox/all/{domains}` with an unknown or foreign domain **adds all mailboxes the caller manages**. Validate the domain first [S1 L12170].
- **`get/mailbox/reduced`** omits `max_new_quota`, `spam_aliases`, `pushover_active`, `rl`, `rl_scope`, `is_relayed` and `sender_acl` [S1 L609-614].
- **Add body** (`MailboxAdd`) [S1 L714-848]:
  - Required: `local_part`, `domain`.
  - Identity and password: `name`, `password`, `password2` (checked against the password policy; empty for a shared mailbox).
  - Quota and state: `quota` (**MiB**, 0 = unlimited, which needs the `unlimited_quota` ACL), `active` (`1` active, `0` inactive, `2` login disabled but mail still accepted).
  - Other: `tags[]`, `template`, `authsource` (`mailcow` default), `protocol_access[]` (`imap|pop3|smtp|sieve|eas|dav`) or the individual `*_access`, `sogo_access`, `force_pw_update`, `force_tfa`, `tls_enforce_in/out`, `relayhost`, `shared`, `quarantine_notification`, `quarantine_category`, `tagged_mail_handler`, `acl[]`, `rl_value`, `rl_frame`.
  - Messages: `mailbox_added`. Errors: `object_exists`, `domain_not_found`, `password_complexity`, `max_mailbox_exceeded`, `mailbox_quota_exceeded`.
- **Edit attr** (`MailboxEdit`; fields not sent keep their value) [S1 L849-943]:
  - **Password change:** `password` + `password2`.
  - **Quota:** `quota` in MiB; empty keeps the current quota.
  - **Display name:** `name`; empty keeps the current name.
  - **Enable/disable:** `active` 1/0/2.
  - Other: `pw_recovery_email`, `force_pw_update`, `force_tfa`, `sogo_access`, `protocol_access[]`, `relayhost`, `shared`, `tags` (added only), `tagged_mail_handler`, `sender_acl`, `extended_sender_acl`, `authsource`.
- **Delete** removes the mailbox with all its data, including aliases that point only to it [S1 L5778-5786].
- **Response fields** (`Mailbox`) [S1 L609-713]:
  - Identity: `username`, `domain`, `local_part`, `name`.
  - State: `active` (0/1/2), `active_int`.
  - **Storage:** `quota` (**bytes**, 0 = unlimited), **`quota_used` (bytes)**, **`messages`** (count), `percent_in_use` (int, or `"- "` if unlimited), `percent_class`.
  - **Dates:** **`created`** (string), `modified`.
  - Logins: `last_imap_login`, `last_smtp_login`, `last_pop3_login`, `last_sso_login`, `last_sogo_login` (unix, 0 = never).
  - Other: `authsource`, `attributes{...}` (flags as `"0"`/`"1"` strings, `passwd_update`, `recovery_email`...), `custom_attributes`, `max_new_quota`, `spam_aliases`, `rl`, `rl_scope`, `is_relayed`, `sender_acl[]`, `tags`.
- **Related routes:** `edit/rename-mbox`, `get/last-login/{mailbox}[/{days}]`, `search/mailbox`, app passwords (`add|edit|delete app-passwd`, `get/app-passwd/all/{mailbox}`), mailbox templates, `delete/mailbox/tag/{mailbox}`.

## 5. Aliases (and "distribution lists")

| Op | Method + path | Body |
|---|---|---|
| list | `GET /api/v1/get/alias/all`, `GET /api/v1/get/alias/all/{domains}` | – |
| get | `GET /api/v1/get/alias/{id-or-address}` | – |
| add | `POST /api/v1/add/alias` | see below |
| edit | `POST /api/v1/edit/alias` | `{items:[id|address...], attr:{...}}` |
| delete | `POST /api/v1/delete/alias` | `[12, "info@example.org"]` |

Sources: [S1 L7582, L7674, L4029, L6317, L5464].

- **Add body:**
  - Required: `address` (several allowed, separated by space, comma, semicolon or newline; `@domain` = catch-all).
  - `goto`: **destinations separated by commas, spaces, semicolons or newlines**. Required unless one of `goto_null`, `goto_spam` or `goto_ham` = 1.
  - Flags: `active`, `sogo_visible`, `internal`, `sender_allowed`.
  - Comments: `public_comment`, `private_comment` (≤160 chars).
  - **Flags not sent default to 0. Send `active:1` explicitly, otherwise the alias is created inactive** [S1 L4035-4040].
  - Errors: `is_alias_or_mailbox`, `goto_invalid`, `external_goto_denied`, `max_alias_exceeded`.
- **Edit:** fields not sent keep their value **except the `goto_*` flags, which reset to 0**. `goto` **replaces** all destinations. Invalid destinations are silently dropped; if none remains, nothing is saved [S1 L6323-6330].
- **Response fields** (`Alias`) [S1 L1274-1334]:
  - Identity: `id`, `address`, `domain`, `in_primary_domain`.
  - Destinations: **`goto` (one comma-separated string)**, which may also be `null@localhost`, `spam@localhost` or `ham@localhost`.
  - Flags: `is_catch_all`, `internal`, `active`/`active_int`, `sogo_visible`/`sogo_visible_int`, `sender_allowed`.
  - Other: `public_comment`, `private_comment`, `group_id`, `group_name`, `created`, `modified`.
- **Distribution lists:**
  - Classic approach (all versions): **an alias with several `goto` recipients** is a distribution list. The spec's own example is `goto: anna@example.org,ben@example.org` for `sales@example.org` [S1 L4100-4107].
  - **New since `2026-11`:** "mailbox groups" (`add|edit|delete mailbox-group`, `get/mailbox-group/{id|all}`, `get/mailbox-group/member/{username}`). With an `address`, a group "is also a distribution list to its members", and the address counts against the domain alias limit [S1 L4979-4986, L2286-2460].
  - Aliases owned by a group (`group_id` set) **cannot be edited or deleted via the alias routes** (error `alias_group_managed`) [S1 L5470-5471, L1320-1324].
  - *Recommendation:* use plain multi-`goto` aliases for compatibility with older servers. Group routes require server version ≥ 2026-11.

## 6. DKIM

- **`GET /api/v1/get/dkim/{domain}`** returns `{pubkey, length ("1024"|"2048"|...), dkim_txt, dkim_selector, privkey}`.
  - `dkim_txt` is the value of the TXT record at `<selector>._domainkey.<domain>`, e.g. `v=DKIM1;k=rsa;t=s;s=email;p=...`.
  - `privkey` is empty unless `SHOW_DKIM_PRIV_KEYS` is enabled.
  - Sources: [S1 L8313-8344, L414-436].
- **`POST /api/v1/add/dkim`** takes `{domains: "a.org,b.org", dkim_selector: "dkim", key_size: 2048}`. **Existing keys are kept**, so to rotate a key, delete it first [S1 L4330-4370].
- Also available: `POST /api/v1/delete/dkim` (`["example.org"]`), `add/dkim_duplicate`, `add/dkim_import`.

## 7. Status / monitoring (admin only) [S1 L11111-11338, S2 L1500-1560]

| Path | Response |
|---|---|
| `GET /api/v1/get/status/containers` | Object keyed by container name: `{type:"info", container, state ("running"/"exited"/...), started_at (RFC3339), image}`. Returns `null` if dockerapi is unreachable. |
| `GET /api/v1/get/status/vmail` | `{type:"info", disk, used, total, used_percent}`. These are `df -H` strings such as `"65G"` and `"66%"`, not numbers. |
| `GET /api/v1/get/status/version` | `{version: "2026-12a"}` (release tag, or a short commit ID if not on a tag) |
| `GET /api/v1/get/status/host` | `{cpu:{cores,usage%}, memory:{total bytes, usage%, swap[]}, uptime s, system_time, architecture}` |
| `GET /api/v1/get/status/host/ip` | `{ipv4, ipv6}`. Queries `ipv4/ipv6.mailcow.email` on every call. Since 2026-12. |
| `GET /api/v1/get/status/container/{fullDockerId}` | Docker stats snapshots. Needs the full container ID, which the API does not list; an unknown ID times out after about 60 s. |

- **Solr status: does not exist.** Solr was replaced by Flatcurve for FTS in January 2025, and the API has no FTS status route. Sources: https://docs.mailcow.email/manual-guides/Dovecot/u_e-dovecot-fts/ and [S5] ("ClamAV and Flatcurve (FTS Engine)... SKIP_FTS=y").

## 8. Logs [S1 L9241-9735, L1922-2216, L3636-3855]

- **Paths:**
  - `GET /api/v1/get/logs/{type}`: newest 1000 entries.
  - `GET /api/v1/get/logs/{type}/{count}`: `count` is `N` (newest N) or a range `from-to` (newest = 1).
- **Order:** newest first. **Empty result:** `{}`.
- **Types:** `postfix`, `dovecot`, `sogo`, `rspamd-history`, `api`, `ratelimited`, `netfilter`, `acme`, `autodiscover`, `cron`, `sasl`, `ui`, `watchdog`. **`rspamd-stats`** takes no count.
- **No `fail2ban` log type:** use `netfilter`.

| Type | Entry fields |
|---|---|
| postfix, dovecot, sogo | `{time (unix, as string), program, priority, message}` |
| netfilter | `{time (int), priority ("info"/"warn"/"crit" = ban), message}` |
| api | `{time, uri, method, remote, data}` |
| ratelimited | `{time, rcpt, from, user, rl_info, rl_name, rl_hash, qid, ip, message_id, header_subject, header_from}` |
| rspamd-history | Rspamd history: `{unix_time, time_real, score, required_score, action, thresholds, ip, user, sender_smtp, sender_mime, rcpt_smtp[], rcpt_mime[], subject, message-id, size, is_skipped, symbols{...}}` |
| rspamd-stats | `{version, uptime, scanned, learned, actions{...}, spam_count, ham_count, statfiles[], fuzzy_hashes{}...}`; `{}` if Rspamd is unreachable |
| acme | `{time, message}` |
| autodiscover | `{time, ua, user, ip, service}` |
| cron | `{time, priority, task, message}` |
| sasl | `{service, app_password, username, real_rip, datetime}` |
| ui | `{id, task, type, msg, call, user, role, remote, time}` |
| watchdog | `{time, service, lvl, hpnow, hptotal, hpdiff}` |

## 9. Mail queue, quarantine, Fail2Ban/netfilter, rate limits

- **Mail queue:**
  - `GET /api/v1/get/mailq/all` returns at most 10,000 entries: `[{queue_name, queue_id, arrival_time (unix), message_size (bytes), forced_expire, sender, recipients[]}]` [S1 L10074-10101, L1547-1570].
  - `POST /api/v1/edit/mailq` with `{items:[qid...], attr:{action: hold|unhold|deliver|flush|super_delete}}`. `super_delete` empties the whole queue [S1 L7000-7062].
  - `POST /api/v1/delete/mailq` with `["QID", ...]`.
  - `GET /api/v1/get/postcat/{qid}` returns the raw message.
- **Quarantine:**
  - `GET /api/v1/get/quarantine/all` returns `[{id, qid, subject, virus_flag, score, rcpt, sender, action, created (unix), notified}]`.
  - `GET /api/v1/get/quarantine/{id}` returns the details.
  - `POST /api/v1/delete/qitem` with `[ids]`.
  - `POST /api/v1/edit/qitem` releases or learns items.
  - `POST /api/v1/edit/quarantine` changes the global settings. **Fields not sent are reset, and the current settings cannot be read via the API** [S1 L10327-10540, L5930-6017].
- **Fail2Ban / netfilter:**
  - `GET /api/v1/get/fail2ban` returns `{ban_time, ban_time_increment, max_ban_time, netban_ipv4, netban_ipv6, max_attempts, retry_window, banlist_id, manage_external, regex{}, whitelist, blacklist, perm_bans[{network,ip}], active_bans[{queued_for_unban, network, ip, banned_until}]}` [S1 L9148-9189].
  - `POST /api/v1/edit/fail2ban` with `{items:[networks], attr:{action: unban|whitelist|blacklist|unban-all|edit-regex|reset-regex}}`.
  - Saving settings means `attr` **without** `action`. **Caution:** `ban_time_increment` and `manage_external` become 0 if they are not sent [S1 L6649-6770].
  - `POST /api/v1/edit/fail2ban/banlist` rotates the banlist URL.
- **Rate limits:**
  - `GET /api/v1/get/rl-domain/{domain|all}` and `GET /api/v1/get/rl-mbox/{mailbox}`. A mailbox with no limit of its own returns `{}`.
  - `GET /api/v1/get/rl-mbox/all`.
  - `POST /api/v1/edit/rl-domain` or `POST /api/v1/edit/rl-mbox` with `{items, attr:{rl_value, rl_frame: s|m|h|d}}`. `rl_frame` is required even when removing a limit (`rl_value` 0 or empty).
  - `POST /api/v1/delete/rlhash` with `["RL..."]` resets a sender's counter. **It answers `1` (not JSON) or an empty body** [S1 L10874-11110].
- **Rspamd:** `get/logs/rspamd-stats`, `get/logs/rspamd-history`, `get/rspamd/actions`, and rspamd settings maps (`add|edit|delete rsetting`, `edit/rspamd-map`) [S1].

## 10. Not available via the API

- **Backup/restore: no API route.** The spec contains "backup" only as "backup MX". Backup runs only through the host script `helper-scripts/backup_and_restore.sh` [S1 grep, S7, S8]. A management platform therefore needs host/SSH access, or a cron job on the host, to trigger it.
- **Per-mailbox SOGo/webmail SSO:** no route. The only SSO route is **`POST /api/v1/add/sso/domain-admin`** with `{username}`. It returns `{token}`, valid for **30 s**, used as `https://<host>/domainadmin/mailbox?sso_token=<token>`, and bypasses the password and 2FA [S1 L4606-4652]. A domain-level SOGo SSO does not exist: UNVERIFIED beyond "not in spec".
- **Domain admins:** these **do exist**: `add|edit|delete domain-admin`, `get/domain-admin/{all|username}`, `edit/da-acl` [S1 L4543-4800, L8395-8464].
- **Other gaps:** no route for mailcow updates, container restart/stop (only SOGo restart, via `restart_sogo` on add/domain), mailcow.conf changes, TLS certificate management, or Solr/FTS status.
- **Container stats:** need a full Docker ID, which no route returns, so `status/container/{id}` is effectively unusable [S1 L11205-11208].

## 11. Backup: `helper-scripts/backup_and_restore.sh` [S7, S8]

- **Syntax:** `./helper-scripts/backup_and_restore.sh backup (vmail|crypt|redis|rspamd|postfix|mysql|all) [--delete-days N]`.
  - Example: `MAILCOW_BACKUP_LOCATION=/opt/backup THREADS=14 /opt/mailcow-dockerized/helper-scripts/backup_and_restore.sh backup all --delete-days 3`.
  - Do not copy the script elsewhere; run it from the mailcow directory.
- **Environment variables:**
  - `MAILCOW_BACKUP_LOCATION`: absolute path. Required for unattended runs; otherwise the script prompts. It must be writable by others (mode `xx5-7`) [S8 L5-46].
  - `THREADS`: 1-99, default 1. The docs recommend cores - 2.
- **Output:** `<location>/mailcow-<DATE>/` containing:
  - `mailcow.conf` and an `.<arch>` marker file.
  - `backup_vmail.tar.zst`, `backup_crypt.tar.zst`, `backup_redis.tar.zst` (after `redis-cli save`), `backup_rspamd.tar.zst`, `backup_postfix.tar.zst`.
  - `backup_mariadb.tar.zst` (made with `mariabackup`).
  - Each is a tar+zstd of the Docker volume `<project>_<name>-vol-1` [S8 L135-197]. Do not rename the folders.
- **Restore:** `./helper-scripts/backup_and_restore.sh restore` (it also honours `MAILCOW_BACKUP_LOCATION` and `THREADS`).
  - **Interactive:** pick the restore point, then the component (0 = all, crypt, rspamd, vmail, redis, postfix, SQL).
  - On a new host, install mailcow and have it running empty first.
  - Do not add `MAILDIR_SUB` if the old install lacked it.
  - Rspamd data from a different architecture is skipped [S7 restore].
- **Docs' alternative:** rsync `/opt/mailcow-dockerized` and `/var/lib/docker/volumes` [S7].

## 12. DNS records [S6]

```
mail              IN A      <ip>                 ; only for the MAILCOW_HOSTNAME domain
autodiscover      IN CNAME  mail.example.org.
autoconfig        IN CNAME  mail.example.org.
@                 IN MX 10  mail.example.org.
@                 IN TXT    "v=spf1 mx a -all"
dkim._domainkey   IN TXT    "v=DKIM1; k=rsa; t=s; s=email; p=..."   ; value from get/dkim/{domain}
_dmarc            IN TXT    "v=DMARC1; p=reject; rua=mailto:mailauth-reports@example.org"
; SRV (prio 0, weight 1):
_autodiscover._tcp 443 | _caldavs._tcp 443 (+TXT "path=/SOGo/dav/") | _carddavs._tcp 443 (+TXT "path=/SOGo/dav/")
_imap._tcp 143 | _imaps._tcp 993 | _pop3._tcp 110 | _pop3s._tcp 995 | _sieve._tcp 4190
_smtps._tcp 465 | _submission._tcp 587 | _submissions._tcp 465     -> target mail.example.org.
```

- **PTR:** the reverse DNS of the server's IPv4 (and IPv6, if used) must equal `MAILCOW_HOSTNAME` [S6].
- **Inbound ports** [S5]:

| Port | Service | Config variable |
|---|---|---|
| 25 | SMTP | `SMTP_PORT` |
| 465 | SMTPS | `SMTPS_PORT` |
| 587 | Submission | `SUBMISSION_PORT` |
| 143 | IMAP | `IMAP_PORT` |
| 993 | IMAPS | `IMAPS_PORT` |
| 110 | POP3 | `POP_PORT` |
| 995 | POP3S | `POPS_PORT` |
| 4190 | ManageSieve | `SIEVE_PORT` |
| 80/443 | HTTP/HTTPS | `HTTP_PORT` / `HTTPS_PORT` |

- **Outbound:** 25/465 to any host, DNS 53, and 443 to github, hub.docker.com and others [S5].
- **Firewall:** for host firewalling use the DOCKER-USER/FORWARD chain, not INPUT [S5].

## 13. Installation and deployment [S5, S10, S9, S11]

- **Hardware:** CPU 1 GHz. **RAM at least 6 GiB + 1 GiB swap**; 8 GiB is recommended for about 5-10 users. **Disk 20 GiB** without mail. Architecture x86_64 or ARM64.
- **Virtualization:** not supported on OpenVZ, Virtuozzo, LXC or NAS devices. KVM, ESX and Hyper-V are fine.
- **Saving RAM:** `SKIP_CLAMD=y` and `SKIP_FTS=y` [S5].
- **Supported OS (as of Aug 2025):** Debian 11-13, Ubuntu 22.04+, Alma 8/9 and Rocky 9 are supported. Alpine 3.19+ needs manual adjustments [S5].
- **Docker:** **Docker >= 24.0.0 and Compose >= 2.0.** Use Docker's own repository, not the distro package [S10 install].
- **Extra services:** put them in **`docker-compose.override.yml`** in the mailcow root. It is merged with `docker-compose.yml`, which updates overwrite.
  - Attach services to the `mailcow-network` network, as the Gitea/Gogs examples do.
  - Build flags and external-DNS templates are in `helper-scripts/docker-compose.override.yml.d/` [S11].
- **Behind an existing reverse proxy:**
  - In `mailcow.conf`, set `HTTP_BIND=127.0.0.1`, `HTTP_PORT=8080`, `HTTPS_BIND=127.0.0.1`, `HTTPS_PORT=8443` (example values). **Do not use ports 8081, 9081 or 65510.** Then run `docker compose up -d`.
  - mailcow trusts 172.22.1.1 as proxy. A proxy outside the private ranges must be listed in `TRUSTED_PROXIES`, otherwise netfilter bans the proxy.
  - Extra hostnames go in `ADDITIONAL_SERVER_NAMES` (comma-separated, no spaces).
  - IP:PORT syntax is not allowed for `HTTP_PORT`/`HTTPS_PORT`; use `*_BIND` [S9, S5].
- **Certificates:** to disable mailcow's ACME, set `SKIP_LETS_ENCRYPT=y` (default `n`) in `mailcow.conf` and recreate `acme-mailcow`. With an external ACME client, copy the certificate to `data/assets/ssl/cert.pem` and `key.pem` and restart postfix, dovecot and nginx [S9 firststeps-ssl, S9 r_p, S10 generate_config.sh L297-298].

## 14. Latest release

- **`2026-12a`**, published 2026-12-17 16:16 UTC. The previous tags are `2026-12`, `2026-11b`, `2026-11a` and `2026-11` [S12].

## UNVERIFIED / open items

- `https://demo.mailcow.email/api/` was not fetched. The spec was read from the repository instead; the demo serves the same file.
- Exact behaviour on servers older than `2026-12` was not checked route by route. Core route paths (domain, mailbox, alias, dkim, logs, status, mailq) predate the spec rewrite, but older field sets may differ. Examples: alias `group_id`/`group_name`, mailbox `active=2`. Verify against the target server's `/api`.
- Whether `active=2` ("login disabled, mail accepted") exists on older versions: UNVERIFIED.
- The GitHub REST API was rate-limited during research. The release tag and date come from the HTML releases page.

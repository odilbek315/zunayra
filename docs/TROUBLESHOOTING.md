# Troubleshooting

| Symptom | Likely cause / action |
|---|---|
| Server container restarts at start | `docker compose logs server`: invalid env (message lists the variable, e.g. secrets < 32 chars or equal), or postgres unreachable (`prisma migrate deploy` fails). |
| "Mail server unreachable" in the UI | Wrong `MAILCOW_BASE_URL`, container cannot resolve/reach Mailcow, or Mailcow is down. Test `docker compose exec server node -e "fetch(process.env.MAILCOW_BASE_URL+'/api/v1/get/status/version').then(r=>console.log(r.status))"`. |
| Mailcow answers 401 | API key wrong/inactive, or the platform host's public IP is not in the key's allowed IPs (research §1). 403 = key is read-only. |
| Login works but session drops immediately | Site served over HTTP: the refresh cookie is `Secure`. Use HTTPS. Also check `CORS_ORIGIN` matches the browser origin exactly (with port). |
| Everyone shares one rate limit / audit IPs are the proxy's | `TRUST_PROXY` not set; in compose it must be `1`. |
| 429 on login | Too many failed attempts; wait 15 minutes. |
| DNS check shows MISSING/INVALID | Wait for propagation; confirm with `dig`; check `DNS_SERVERS` is reachable; SPF must match the expected form exactly. |
| Mail not delivered / rejected | Port 25 blocked by provider, no PTR, bad IP reputation, missing SPF/DKIM/DMARC. Check Mailcow logs (Monitoring page) and the recipient's rejection message. |
| Backup "FAILED" | `pg_dump` missing or older than the server (version mismatch), or `BACKUP_DIR` not writable. See the error on the Backups page. |
| Mailcow backup "not configured" | `MAILCOW_BACKUP_STATUS_FILE` unset or file not mounted; run the cron script once. |
| Data differs from Mailcow | Use Sync on the domain (or all domains). |

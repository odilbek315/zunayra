# DNS configuration

Source: https://docs.mailcow.email/getstarted/prerequisite-dns/ (research §12). Replace `company.uz` / `mail.company.uz` / `203.0.113.10`.

## Hostnames
| Name | Type | Value |
|---|---|---|
| mail.company.uz | A | 203.0.113.10 (the mail server) |
| admin.company.uz | A | IP of the platform host (same host is fine) |
| autodiscover.company.uz, autoconfig.company.uz | CNAME | mail.company.uz. |

## Per mail domain (company.uz)
| Name | Type | Value |
|---|---|---|
| @ | MX 10 | mail.company.uz. |
| @ | TXT | `v=spf1 mx a -all` |
| dkim._domainkey | TXT | value from the platform (domain page > DNS) / Mailcow `get/dkim` |
| _dmarc | TXT | `v=DMARC1; p=reject; rua=mailto:mailauth-reports@company.uz` |
| SRV records | SRV | `_autodiscover._tcp` 443, `_imaps._tcp` 993, `_submission._tcp` 587, `_submissions._tcp` 465, `_pop3s._tcp` 995, `_sieve._tcp` 4190, `_caldavs/_carddavs._tcp` 443 (+TXT `path=/SOGo/dav/`), target `mail.company.uz.` |

The platform shows exactly these expected records per domain (`GET /api/domains/:id/dns-records`) and compares them with live DNS (`/dns-check`, using `DNS_SERVERS`). Its checks are stricter on SPF: it expects the exact token form above, so extra mechanisms (`+mx`, `include:`) are reported INVALID even if valid.

## PTR (reverse DNS)
The PTR of the server IPv4 (and IPv6 if used) must equal `MAILCOW_HOSTNAME` (`mail.company.uz`). It is set at the **hosting provider**, not in your DNS zone. Without it, large providers will reject or spam-folder your mail.

## Delivery caveat
Not verified: real delivery needs a public IP, an open port 25, a PTR record, a clean IP reputation and provider permission. Test with an external mailbox and check headers before relying on it.

# Mailbox management

Roles: SUPER_ADMIN, ADMIN, DOMAIN_ADMIN (scoped to assigned domains), VIEWER (read only). See API.md for the permission matrix.

## First start
Open `https://admin.company.uz:8443/register` once (works only while no user exists) to create the first SUPER_ADMIN and organization. Afterwards a SUPER_ADMIN creates users (Users page). Password policy: platform users 12+ characters, mailboxes 10+, each with a letter and a digit.

## Domains
Domains > Add. Quotas must satisfy default mailbox quota <= max mailbox quota <= total quota. After creating, copy the DNS records shown (DNS-CONFIGURATION.md) and run the DNS check. Deleting needs the exact domain name typed and removes its mail.

## Mailboxes
Create (local part, display name, initial password, quota), edit quota/name, reset password, disable (no login, no mail), block login (mail still accepted), enable, delete (type the address; data is lost). The mailbox address cannot be renamed. Passwords go straight to Mailcow and are never stored or logged by the platform.

## Aliases and distribution lists
An alias forwards one address to 1-200 recipients. A distribution list is the same Mailcow object with a name/description and add/remove member operations.

## Webmail
"Open Webmail" links to SOGo (`WEBMAIL_URL`). Mailcow has no mailbox SSO API: users sign in with their address and password.

## Sync
If something was changed directly in the Mailcow UI, use Sync (per domain, or all domains as SUPER_ADMIN). Objects missing in Mailcow are flagged; nothing is deleted in Mailcow by sync.

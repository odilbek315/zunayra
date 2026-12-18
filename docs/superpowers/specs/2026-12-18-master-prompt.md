# MASTER PROMPT — Private Corporate Email Server Based on Mailcow

Sen Senior DevOps Engineer, Backend Engineer, Software Architect va Cybersecurity Engineer sifatida ishlaysan.

Mening vazifam — Mailcow bazasida ishlaydigan, korxonalar uchun xususiy va mustaqil korporativ elektron pochta infratuzilmasini yaratish.

Bu loyiha kurs ishi hisoblanadi. Lekin natija shunchaki dizayn yoki demonstratsion maket emas, balki real serverda ishga tushirish, pochta qutilarini boshqarish, email yuborish va qabul qilish imkoniyatiga ega bo'lgan ishlaydigan tizim bo'lishi kerak.

**ASOSIY TAMOYIL: Mailcow'ning mavjud va sinovdan o'tgan email infratuzilmasini qayta yaratma. Mailcow'ni asosiy mail server sifatida ishlat va uning ustiga qo'shimcha boshqaruv platformasini ishlab chiq.**

---

# 1. LOYIHANING MAQSADI

Tizim korxonalar va tashkilotlarga o'z domenlari asosida xususiy elektron pochta xizmatini tashkil qilish imkonini berishi kerak.

Masalan:

- info@company.uz
- admin@company.uz
- sales@company.uz
- support@company.uz
- employee@company.uz

Administrator quyidagi imkoniyatlarga ega bo'lishi kerak:

- Domen qo'shish va boshqarish.
- Email foydalanuvchilarini yaratish.
- Pochta qutilari hajmini belgilash.
- Email alias yaratish.
- Guruhli email manzillarini boshqarish.
- Foydalanuvchilarni bloklash va faolsizlantirish.
- Email trafikini kuzatish.
- Spam va xavfsizlik holatini nazorat qilish.
- Pochta serveri holatini ko'rish.
- Zaxira nusxalarini boshqarish.

Foydalanuvchilar esa Webmail orqali email yuborishi va qabul qilishi kerak.

---

# 2. TEXNOLOGIK STACK

## Core email infrastructure

- Mailcow: dockerized email server.
- Postfix: SMTP.
- Dovecot: IMAP va POP3.
- Rspamd: spam filtering.
- SOGo: Webmail va groupware.
- ClamAV: antivirus, resurs imkoniyatiga qarab.
- ACME / Let's Encrypt: TLS sertifikatlari.
- Nginx yoki Mailcow tomonidan boshqariladigan reverse proxy konfiguratsiyasi.

Mailcow komponentlarining aniq tarkibi tanlangan versiyaning rasmiy hujjatlariga muvofiq aniqlansin.

## Custom management platform

Frontend:
- React
- TypeScript
- Vite
- Tailwind CSS
- shadcn/ui
- TanStack Query
- React Router

Backend:
- Node.js
- Express.js
- TypeScript
- Prisma ORM
- Zod
- JWT
- Pino

Database:
- PostgreSQL

Testing:
- Vitest
- Supertest
- Playwright

Infrastructure:
- Docker
- Docker Compose
- Nginx

Project structure:
- npm workspaces monorepo

**Muhim:** Mailcow o'zining mavjud database va servis arxitekturasidan foydalanadi. Custom boshqaruv platformasi uchun PostgreSQL alohida ishlatilishi mumkin. Mailcow database sxemasini o'zboshimchalik bilan o'zgartirma.

---

# 3. ARXITEKTURA

Tizim ikki asosiy qismdan iborat bo'lsin.

## A. Mailcow Email Infrastructure

Bu qism quyidagilarni bajaradi:

- Email qabul qilish.
- Email yuborish.
- SMTP.
- IMAP.
- Spam filtering.
- Virus scanning.
- Email autentifikatsiyasi.
- TLS encryption.
- Webmail.
- Mailbox management.

Mailcow'ning rasmiy API va qo'llab-quvvatlanadigan boshqaruv interfeyslaridan foydalan.

## B. Custom Management Platform

Bu qism administratorga yagona dashboard orqali email infratuzilmasini boshqarish va kuzatish imkonini beradi.

Tavsiya etilgan monorepo:

- apps/client
- apps/server
- docs
- infrastructure
- docker

Backend modullari:

- auth
- users
- domains
- mailboxes
- aliases
- distribution-lists
- quotas
- mailcow-integration
- monitoring
- audit-logs
- backup
- settings

---

# 4. MAILCOW INTEGRATION

Mailcow bilan integratsiya tizimning eng muhim qismlaridan biri.

Mailcow API orqali quyidagi operatsiyalarni amalga oshirish imkoniyatini yarat:

- Domain yaratish.
- Domain ma'lumotlarini olish.
- Domainni yangilash.
- Domainni o'chirish.
- Mailbox yaratish.
- Mailbox ma'lumotlarini olish.
- Mailboxni yangilash.
- Mailboxni o'chirish.
- Alias yaratish.
- Aliasni o'chirish.
- Distribution list boshqarish.
- Mailbox quota boshqarish.
- Mailcow servislarining holatini tekshirish.

Barcha API operatsiyalarini alohida `MailcowService` ichida tashkil qil.

API key va maxfiy konfiguratsiyalar faqat backend environment variables orqali saqlansin.

Mailcow API key hech qachon frontendga yuborilmasin.

API xatolari uchun:
- Timeout.
- Retry.
- Error mapping.
- Logging.
- Connection status.

kabi mexanizmlarni ishlab chiq.

Mailcow API'da mavjud bo'lmagan endpoint yoki imkoniyatni o'zingdan to'qima. Rasmiy API hujjatlarini tekshir va faqat qo'llab-quvvatlanadigan imkoniyatlardan foydalan.

---

# 5. AUTHENTICATION VA AUTHORIZATION

Management platforma uchun alohida authentication tizimi yarat.

Funksiyalar:

- Register.
- Login.
- Logout.
- JWT access token.
- Refresh token rotation.
- Password hashing.
- User profile.
- Password change.
- Session management.

Rollar:

- SUPER_ADMIN
- ADMIN
- DOMAIN_ADMIN
- VIEWER

Ruxsatlar:

SUPER_ADMIN:
- Barcha domenlar va tizim sozlamalarini boshqaradi.

ADMIN:
- O'ziga ruxsat berilgan domenlarni boshqaradi.

DOMAIN_ADMIN:
- Faqat o'z domenidagi mailbox va aliaslarni boshqaradi.

VIEWER:
- Statistikalarni ko'radi, lekin o'zgartirish kirita olmaydi.

Har bir API so'rovida permission tekshirilsin.

Bir tashkilot foydalanuvchisi boshqa tashkilot ma'lumotlariga kira olmasligi shart.

---

# 6. DOMAIN MANAGEMENT

Administrator quyidagi imkoniyatlarga ega bo'lsin:

- Yangi domen qo'shish.
- Domen ro'yxatini ko'rish.
- Domen ma'lumotlarini tahrirlash.
- Domenni faolsizlantirish.
- Domenni o'chirish.
- Domen uchun mailbox limitlarini belgilash.
- Domen uchun umumiy storage limitini belgilash.
- Domen DNS holatini tekshirish.

Domen qo'shilgandan so'ng tizim kerakli DNS yozuvlarini ko'rsatishi kerak.

Masalan:

- MX
- SPF
- DKIM
- DMARC
- A / AAAA
- PTR / Reverse DNS
- Autodiscover / Autoconfig, zarur bo'lsa

DNS yozuvlari konfiguratsiyasi Mailcow va real server hostname'iga mos bo'lsin.

DNS tekshiruvi natijasi:

- Configured
- Missing
- Invalid
- Pending
- Unknown

kabi holatlarni ko'rsatsin.

DNS yozuvlari avtomatik o'rnatildi deb noto'g'ri xabar berilmasin. DNS provayderi bilan alohida integratsiya mavjud bo'lmasa, foydalanuvchiga kerakli yozuvlarni ko'rsatish va tekshirish bilan cheklan.

---

# 7. MAILBOX MANAGEMENT

Mailbox boshqaruvi to'liq ishlashi kerak.

Administrator:

- Yangi email hisob yaratishi.
- Email manzilini o'zgartirishi.
- Mailbox hajmini belgilashi.
- Mailbox quota ni o'zgartirishi.
- Parolni belgilashi yoki reset qilishi.
- Mailboxni vaqtincha bloklashi.
- Mailboxni faolsizlantirishi.
- Mailboxni o'chirishi.
- Mailbox statistikalarini ko'rishi mumkin bo'lsin.

Har bir mailbox uchun:

- Email address.
- Display name.
- Domain.
- Storage quota.
- Used storage.
- Active status.
- Created date.

ko'rsatilsin.

Parollarni ochiq holda saqlama va loglarga yozma.

---

# 8. EMAIL ALIAS VA DISTRIBUTION LISTS

Alias funksiyasi:

Masalan:

info@company.uz → manager@company.uz

support@company.uz → employee1@company.uz, employee2@company.uz

Administrator:

- Alias yaratishi.
- Aliasni o'zgartirishi.
- Aliasni o'chirishi.
- Bir nechta recipient qo'shishi.
- Distribution list yaratishi.
- Guruh a'zolarini boshqarishi mumkin bo'lsin.

Mailcow tomonidan qo'llab-quvvatlanadigan cheklovlar hisobga olinsin.

---

# 9. WEBMAIL

Foydalanuvchilar elektron pochtadan foydalanishi uchun Mailcow tarkibidagi SOGo Webmail integratsiyasini taqdim et.

Quyidagi funksiyalar ishlashi kerak:

- Email yuborish.
- Email qabul qilish.
- Inbox.
- Sent.
- Drafts.
- Trash.
- Spam.
- Attachments.
- Contacts.
- Calendar.
- Search.
- Folder management.

Custom dashboard ichida Webmail'ga qulay o'tish imkoniyati bo'lsin.

Webmail autentifikatsiyasi va sessiya xavfsizligi Mailcow/SOGo'ning qo'llab-quvvatlanadigan mexanizmlari orqali amalga oshirilsin.

Agar single sign-on to'liq va xavfsiz amalga oshirilmasa, alohida Webmail login ishlat. Parollarni frontendda yoki backendning custom database'ida ortiqcha nusxalashga urinma.

---

# 10. EMAIL SECURITY

Xavfsizlikka alohida e'tibor ber.

Quyidagilarni sozlash va hujjatlashtirish kerak:

- TLS encryption.
- SMTP authentication.
- SPF.
- DKIM.
- DMARC.
- Rspamd spam filtering.
- Brute-force protection.
- Rate limiting.
- Antivirus scanning.
- Secure password policy.
- Account suspension.
- Security event logging.
- Firewall recommendations.
- Admin API protection.

Spam filtering uchun Rspamd ishlat.

Mail serverni open relay holatiga tushirib qo'yma.

SMTP server faqat ruxsat etilgan va autentifikatsiyadan o'tgan foydalanuvchilarga relay imkoniyatini bersin.

Mail serverni ochiq internetga chiqarishdan oldin barcha kerakli xavfsizlik tekshiruvlari bajarilsin.

---

# 11. MONITORING VA STATISTICS

Dashboard quyidagi ko'rsatkichlarni ko'rsatsin:

## Server monitoring

- Mail server status.
- SMTP status.
- IMAP status.
- Webmail status.
- Database status.
- Disk usage.
- RAM usage.
- CPU usage.
- Docker container status.
- TLS certificate status.

## Email statistics

- Sent emails.
- Received emails.
- Queued emails.
- Failed deliveries.
- Spam detected.
- Rejected messages.
- Active mailboxes.
- Total mailbox storage.
- Domain statistics.

## Logs

- Mail logs.
- Authentication failures.
- Delivery errors.
- Spam events.
- Admin actions.

Loglarni ko'rsatishda maxfiy ma'lumotlar, email body yoki parollar oshkor qilinmasin.

Monitoring uchun Mailcow'ning mavjud imkoniyatlaridan foydalan. Keraksiz yangi monitoring infratuzilmasini qo'shma.

---

# 12. BACKUP VA RESTORE

Bu tizim uchun backup juda muhim.

Quyidagilarni zaxiralash imkoniyatini yarat:

- Mailbox data.
- Mailcow konfiguratsiyasi.
- Database.
- DKIM keys.
- Custom management database.
- Muhim environment konfiguratsiyalari.

Talablar:

- Backup jadvali.
- Manual backup.
- Backup status.
- Backup history.
- Restore instructions.
- Backup integrity check.

Backup fayllari xavfsiz joyda saqlansin.

Parollar, API keylar va boshqa maxfiy ma'lumotlar backupda himoyalangan bo'lsin.

Restore jarayoni hujjatlashtirilsin va imkon bo'lsa test muhitida tekshirilsin.

Backup mavjudligi restore sinovidan o'tganini anglatmaydi.

---

# 13. DATABASE MODELS

Custom management platform uchun Prisma orqali quyidagi modellarni yarat:

1. User
2. Organization
3. Domain
4. DomainMember
5. Mailbox
6. MailAlias
7. DistributionList
8. AuditLog
9. RefreshToken
10. ServerStatus
11. BackupRecord

Mailcow'dagi mailbox va domain ma'lumotlari bilan custom database orasida sinxronizatsiya mexanizmi bo'lsin.

Mailcow asosiy email konfiguratsiyasi uchun source of truth hisoblanadi.

Custom database esa boshqaruv platformasi, tashkilotlar, rollar, audit va qo'shimcha metama'lumotlarni saqlaydi.

Sinxronizatsiyada:
- Duplicate record.
- Partial failure.
- API timeout.
- Inconsistent state.
- Failed update.

holatlari hisobga olinsin.

Har bir muhim operatsiya natijasi qayd etilsin.

---

# 14. FRONTEND DASHBOARD

Professional korporativ boshqaruv paneli yarat.

Sahifalar:

1. Login.
2. Dashboard.
3. Organizations.
4. Domains.
5. Mailboxes.
6. Mailbox details.
7. Aliases.
8. Distribution lists.
9. DNS configuration.
10. Server monitoring.
11. Email statistics.
12. Security events.
13. Backup management.
14. Audit logs.
15. Settings.
16. User management.

Dashboard dizayni:

- Zamonaviy.
- Minimalistik.
- Professional.
- Responsive.
- Dark/light mode.
- Sidebar navigation.
- Charts.
- Tables.
- Search.
- Filters.
- Pagination.
- Loading states.
- Empty states.
- Error states.
- Toast notifications.

Interfeys ingliz tilida bo'lsin, lekin keyinchalik o'zbekcha lokalizatsiya qo'shish oson bo'ladigan qilib tuzilsin.

Har bir boshqaruv funksiyasi real backend API bilan bog'lansin. Mock data production rejimida ishlatilmasin.

---

# 15. API STRUCTURE

REST API yarat.

Tavsiya etilgan endpointlar:

Authentication:
- POST /api/auth/register
- POST /api/auth/login
- POST /api/auth/refresh
- POST /api/auth/logout
- GET /api/auth/me

Domains:
- GET /api/domains
- POST /api/domains
- GET /api/domains/:id
- PUT /api/domains/:id
- DELETE /api/domains/:id
- GET /api/domains/:id/dns-check

Mailboxes:
- GET /api/mailboxes
- POST /api/mailboxes
- GET /api/mailboxes/:id
- PUT /api/mailboxes/:id
- DELETE /api/mailboxes/:id
- POST /api/mailboxes/:id/reset-password
- POST /api/mailboxes/:id/disable

Aliases:
- GET /api/aliases
- POST /api/aliases
- PUT /api/aliases/:id
- DELETE /api/aliases/:id

Monitoring:
- GET /api/monitoring/health
- GET /api/monitoring/services
- GET /api/monitoring/resources

Statistics:
- GET /api/statistics/overview
- GET /api/statistics/email-traffic
- GET /api/statistics/mailboxes

Backup:
- GET /api/backups
- POST /api/backups
- GET /api/backups/:id

Audit:
- GET /api/audit-logs

Endpointlar real integratsiya imkoniyatlariga moslashtirilsin. Mailcow API'da mavjud bo'lmagan imkoniyatlarni ishlayotgandek ko'rsatma.

---

# 16. SECURITY VA ENGINEERING TALABLARI

- Barcha secretlar environment variables orqali saqlansin.
- Mailcow API key frontendga chiqarilmasin.
- JWT xavfsiz ishlatilsin.
- Password hashing qo'llanilsin.
- Input validation Zod bilan bajarilsin.
- Rate limiting bo'lsin.
- CORS aniq sozlansin.
- Security headers ishlatilsin.
- SQL injection va XSS himoyasi bo'lsin.
- Har bir endpoint authorization tekshirsin.
- Audit loglar yuritilsin.
- Muhim operatsiyalarda confirmation talab qilinsin.
- O'chirishdan oldin ma'lumotlar yo'qolishi oqibatlari ko'rsatilsin.
- Mailcow konfiguratsiyasi o'zboshimchalik bilan buzilmasin.

**Muhim:** Mailcow boshqaradigan Docker Compose fayllarini to'g'ridan-to'g'ri o'zgartirishdan saqlan. Qo'shimcha servislarni Mailcow'ning rasmiy tavsiya etilgan integratsiya usullariga muvofiq tashkil qil.

---

# 17. TESTING

Unit tests:
- Authentication.
- Role permissions.
- Domain validation.
- Mailbox validation.
- Mailcow API client.
- Error handling.
- DNS checking.
- Statistics calculations.

Integration tests:
- Register/login.
- Domain management.
- Mailbox creation.
- Alias management.
- Authorization.
- Mailcow API integration.

E2E tests:
- Login.
- Dashboard ochish.
- Domain qo'shish.
- Mailbox yaratish.
- Mailbox ro'yxatini ko'rish.
- DNS statusni tekshirish.
- Monitoring dashboardni ochish.

Tashqi Mailcow server mavjud bo'lmasa, integration testlar uchun mock server yoki test adapter ishlat. Lekin mock test natijasini real email yuborish muvaffaqiyatli ishlaganining isboti sifatida ko'rsatma.

---

# 18. DEPLOYMENT

Mailcow odatda alohida Linux serverda Docker orqali ishlaydi.

Deployment arxitekturasi:

- Linux server.
- Mailcow Dockerized.
- Custom backend.
- Custom frontend.
- Custom PostgreSQL.
- DNS configuration.
- TLS certificates.
- Firewall.

Mailcow va custom platformaning portlari, hostname va reverse proxy konfiguratsiyasi bir-biriga xalaqit bermasligi kerak.

Serverda quyidagilar hujjatlashtirilsin:

- DNS records.
- Hostname.
- PTR record.
- Firewall ports.
- SMTP ports.
- IMAP ports.
- HTTPS.
- Certificate management.
- Docker requirements.
- Storage requirements.

Mail server hosting provayderi SMTP portlarini cheklashi mumkinligini hisobga ol.

Port 25, reverse DNS va IP reputatsiyasi tekshirilmasdan real email delivery kafolatlanmasin.

Mailcow'ni o'rnatish va yangilashda uning rasmiy hujjatlariga amal qil.

---

# 19. DOCUMENTATION

Quyidagi hujjatlarni yarat:

- README.md
- docs/ARCHITECTURE.md
- docs/MAILCOW-INSTALLATION.md
- docs/DNS-CONFIGURATION.md
- docs/MAILBOX-MANAGEMENT.md
- docs/API.md
- docs/SECURITY.md
- docs/BACKUP-RESTORE.md
- docs/DEPLOYMENT.md
- docs/TROUBLESHOOTING.md

Har bir hujjat real amalga oshirilgan konfiguratsiyaga mos bo'lsin.

---

# 20. ISHNI BAJARISH BOSQICHLARI

1. Repository audit.
2. Architecture va infrastructure planning.
3. Mailcow deployment preparation.
4. Custom project foundation.
5. Database va Prisma.
6. Authentication va authorization.
7. Mailcow API integration.
8. Domain management.
9. Mailbox management.
10. Alias va distribution lists.
11. DNS validation.
12. Dashboard UI.
13. Monitoring.
14. Backup management.
15. Security hardening.
16. Automated testing.
17. Docker deployment.
18. Documentation.
19. Final verification.

Har bir bosqich tugagach, tegishli testlarni bajargin va xatolarni tuzat.

---

# 21. FINAL ACCEPTANCE CRITERIA

- Mailcow infratuzilmasi to'g'ri sozlangan.
- Custom boshqaruv platformasi ishga tushadi.
- Administrator login qila oladi.
- Domen qo'shish imkoniyati ishlaydi.
- Mailbox yaratish va boshqarish ishlaydi.
- Alias yaratish ishlaydi.
- DNS yozuvlari tekshiriladi.
- Mailcow API integratsiyasi ishlaydi.
- Dashboard haqiqiy ma'lumotlarni ko'rsatadi.
- Server monitoring ishlaydi.
- Audit loglar yoziladi.
- Backup va restore yo'riqnomasi mavjud.
- Xavfsizlik tekshiruvlari bajarilgan.
- Testlar o'tgan.
- Docker deployment hujjatlashtirilgan.
- Real email yuborish va qabul qilish imkoniyati test qilingan yoki buning uchun zarur tashqi shartlar aniq ko'rsatilgan.

---

# 22. FINAL REPORT

1. Yaratilgan arxitektura.
2. Mailcow konfiguratsiyasi.
3. Custom backend.
4. Frontend sahifalari.
5. Database modellari.
6. API endpointlar.
7. Email xavfsizlik konfiguratsiyasi.
8. DNS talablari.
9. Mailcow integratsiyasi.
10. Test natijalari.
11. Deployment holati.
12. Hali bajarilmagan vazifalar.
13. Real serverga o'rnatish bo'yicha ko'rsatmalar.

Bajarilmagan ishlarni yashirma.

---

# YAKUNIY TOPSHIRIQ

Repository'ni tekshir va loyihani amalda ishlab chiqishni boshla. Faqat reja yozib to'xtab qolma. Mavjud imkoniyatlar doirasida barcha bosqichlarni amalga oshir, kod yoz, integratsiya qil, test qil va hujjatlashtir.

Mailcow'ning rasmiy hujjatlari va API imkoniyatlarini tekshirmasdan taxminiy konfiguratsiya yaratma.

Agar real domen, public IP, DNS yoki serverga kirish imkoniyati mavjud bo'lmasa, local/test muhitida bajarish mumkin bo'lgan qismlarni yakunla va production uchun qolgan tashqi talablarni aniq hujjatlashtir.

Bir urinishda ish yakunlanmasa, bajarilgan ishlarni, muammolarni va keyingi vazifalarni yozib qoldir. Loyihani tugatdim deb yolg'on xabar berma.

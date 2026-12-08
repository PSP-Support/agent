# استقرار شاه شاهان روی سرور لینوکسی

# نصب خودکار با یک دستور

برای نصب تازه روی Ubuntu/Debian، فقط این دستور را در SSH سرور اجرا کنید:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/PSP-Support/agent/main/install.sh)
```

نصب‌کننده فقط دو مقدار می‌پرسد:
1. توکن ربات تلگرام
2. شناسه عددی مدیر اصلی

رمز PostgreSQL، کلید نشست پنل و رمز بکاپ به‌صورت تصادفی روی سرور تولید و در فایل `.env` با دسترسی محدود ذخیره می‌شوند. Docker، Compose و Nginx نیز در صورت نیاز نصب و تنظیم می‌شوند. سرویس از شاخه `main` دریافت و اجرا خواهد شد.

این نصب‌کننده برای نصب اولیه Ubuntu/Debian طراحی شده است. اگر `/opt/king-of-kings/.env` از قبل وجود داشته باشد، برای جلوگیری از بازنویسی تنظیمات و اطلاعات محرمانه نصب متوقف می‌شود.

**محدودیت مهم پنل:** نسخه فعلی ورود مدیر را با کد رسمی Telegram Gateway انجام می‌دهد. توکن Gateway و شماره مقصد از توکن ربات و شناسه مدیر قابل استخراج نیستند. بنابراین نصب‌کننده فقط ربات و زیرساخت را با دو ورودی راه‌اندازی می‌کند؛ برای فعال شدن ورود پنل باید Gateway جداگانه تنظیم شود. نصب اولیه از HTTP استفاده می‌کند و تا زمان اتصال دامنه و HTTPS نباید برای ورود پنل از اینترنت عمومی استفاده شود.

---

این راهنما برای Ubuntu 22.04/24.04 و سرور اختصاصی با دسترسی sudo نوشته شده است. روش پیشنهادی Docker Compose است؛ PostgreSQL داخل شبکه خصوصی Docker می‌ماند و پنل فقط روی localhost منتشر می‌شود تا Nginx اتصال HTTPS را مدیریت کند.

## ۱) پیش‌نیازها

- دامنه یا زیردامنه‌ای که رکورد A آن به IP سرور اشاره کند
- Docker Engine و افزونه Docker Compose
- Git، Nginx، Certbot و دسترسی sudo
- پورت‌های ورودی 22، 80 و 443؛ پورت دیتابیس 5432 نباید عمومی شود

نسخه‌ها را بررسی کنید:

```bash
docker --version
docker compose version
git --version
nginx -v
```

## ۲) دریافت نسخه رسمی

```bash
sudo mkdir -p /opt/king-of-kings
sudo chown "$USER":"$USER" /opt/king-of-kings
git clone https://github.com/PSP-Support/agent.git /opt/king-of-kings
cd /opt/king-of-kings
git switch main
git pull --ff-only origin main
```

## ۳) ساخت تنظیمات محرمانه

```bash
cp .env.example .env
chmod 600 .env
openssl rand -hex 32
```

خروجی دستور آخر را برای `WEB_ADMIN_SESSION_SECRET` قرار دهید. یک مقدار تصادفی جداگانه نیز برای `DB_PASSWORD` و `BACKUP_PASSPHRASE` بسازید. مقادیر را در مخزن Git یا پیام عمومی قرار ندهید.

فایل را باز کنید:

```bash
nano .env
```

این موارد را تنظیم کنید:

- `APP_ENV=production`
- `BOT_TOKEN`: توکن ربات اصلی
- `OWNER_TELEGRAM_ID`: شناسه عددی مالک
- `WEB_ADMIN_SESSION_SECRET`: رشته تصادفی حداقل ۳۲ نویسه
- `DB_PASSWORD`: رمز تصادفی PostgreSQL؛ فقط حروف و اعداد hex توصیه می‌شود
- `PUBLIC_BASE_URL=https://YOUR-DOMAIN`
- `TELEGRAM_GATEWAY_TOKEN`: توکن رسمی Telegram Gateway برای کد ورود پنل
- `BACKUP_ENABLED=true`
- `BACKUP_INTERVAL_HOURS=6`
- `BACKUP_PASSPHRASE`: رمز قوی و مستقل برای بکاپ‌های رمزگذاری‌شده
- `BACKUP_KEEP=8`
- `PORT=3000`

مقادیر TEST_* را برای اجرای تولیدی پر نکنید. `DATABASE_URL` در Compose به PostgreSQL داخلی متصل می‌شود. در نتیجه پورت 5432 را روی فایروال باز نکنید.

## ۴) راه‌اندازی برنامه

```bash
mkdir -p backups
chmod 700 backups
docker compose config
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 bot
```

آزمون سلامت محلی:

```bash
curl --fail http://127.0.0.1:3000/health
```

پاسخ مورد انتظار شامل `"status":"ok"` است. این آزمون فقط سلامت endpoint را می‌سنجد؛ ورود تلگرام، ارسال کد Gateway و عملکرد همه قابلیت‌های بازی باید جداگانه آزمایش شوند.

## ۵) اتصال دامنه و HTTPS با Nginx

ابتدا رکورد DNS دامنه را به IP سرور متصل کنید. سپس فایل زیر را بسازید و دامنه را جایگزین کنید:

```bash
sudo nano /etc/nginx/sites-available/king-of-kings
```

محتوا:

```nginx
server {
    listen 80;
    server_name YOUR-DOMAIN;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }
}
```

فعال‌سازی و دریافت گواهی:

```bash
sudo ln -s /etc/nginx/sites-available/king-of-kings /etc/nginx/sites-enabled/king-of-kings
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d YOUR-DOMAIN
```

پس از فعال شدن HTTPS، مقدار `PUBLIC_BASE_URL` را در `.env` روی آدرس HTTPS واقعی قرار دهید و سرویس را بازسازی/راه‌اندازی کنید:

```bash
docker compose up -d
```

پنل از مسیر `https://YOUR-DOMAIN/login` و سلامت سرویس از `https://YOUR-DOMAIN/health` در دسترس خواهد بود.

## ۶) بررسی پس از نصب

- `docker compose ps`: هر دو سرویس باید در حال اجرا باشند.
- `docker compose logs --tail=200 bot`: خطای اتصال دیتابیس یا ربات نباید وجود داشته باشد.
- `curl -fsS https://YOUR-DOMAIN/health`: پاسخ سلامت دریافت شود.
- در تلگرام، ربات را با حساب آزمایشی/مالک بررسی کنید.
- ورود پنل و دریافت کد رسمی Telegram Gateway را آزمایش کنید.
- یک بکاپ تهیه و امکان بازیابی آن را در دیتابیس آزمایشی بررسی کنید.
- مطمئن شوید فقط مالک به پنل مدیریتی دسترسی دارد.

## ۷) به‌روزرسانی امن

پیش از هر به‌روزرسانی، بکاپ PostgreSQL بگیرید:

```bash
cd /opt/king-of-kings
mkdir -p backups
docker compose exec -T db pg_dump -U shah shah > "backups/pre-update-$(date -u +%Y%m%d-%H%M%S).sql"
git pull --ff-only origin main
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 bot
```

اگر نسخه جدید مشکل داشت، سرویس را بی‌بررسی به نسخه قبلی یا دیتابیس قدیمی برنگردانید؛ ابتدا لاگ‌ها و سازگاری schema را بررسی کنید.

## نکات عملیاتی و امنیتی

- فایل `.env`، کلیدهای Gateway، توکن ربات و رمز بکاپ را در Git ثبت نکنید.
- از `backups/` نسخه‌ای خارج از همین سرور نیز نگه دارید.
- پورت PostgreSQL عمومی نیست؛ اتصال فقط از شبکه داخلی Compose انجام می‌شود.
- برنامه در حال حاضر با یک فرایند polling ربات اجرا می‌شود؛ دو replica هم‌زمان از همین ربات راه‌اندازی نکنید تا خطای تداخل polling رخ ندهد.
- این راهنما و فایل Compose آماده‌سازی شده‌اند؛ نصب واقعی، اتصال دامنه، TLS و آزمون زنده تا زمان اجرای مراحل روی سرور تأییدشده محسوب نمی‌شوند.

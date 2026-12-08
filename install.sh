#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="/opt/king-of-kings"
REPO_URL="https://github.com/PSP-Support/agent.git"
BRANCH="main"
SERVICE_NAME="king-of-kings"

say() { printf '\n\033[1;36m[شاه شاهان]\033[0m %s\n' "$*"; }
fail() { printf '\n\033[1;31mخطا:\033[0m %s\n' "$*" >&2; exit 1; }

if [[ ! -r /dev/tty || ! -w /dev/tty ]]; then
  fail "این نصب‌کننده باید از ترمینال تعاملی اجرا شود."
fi

if [[ "$EUID" -eq 0 ]]; then SUDO=""; else
  command -v sudo >/dev/null 2>&1 || fail "برای نصب به دسترسی root یا sudo نیاز است."
  SUDO="sudo"
fi

say "نصب خودکار شاه شاهان روی سرور لینوکس"
printf 'فقط دو مقدار از شما دریافت می‌شود؛ رمز دیتابیس و کلیدهای امنیتی خودکار ساخته می‌شوند.\n\n'

read -r -s -p "توکن ربات تلگرام: " BOT_TOKEN </dev/tty
printf '\n' >/dev/tty
read -r -p "شناسه عددی مدیر اصلی تلگرام: " OWNER_ID </dev/tty

[[ "$BOT_TOKEN" =~ ^[0-9]{5,}:[A-Za-z0-9_-]{20,}$ ]] || fail "فرمت توکن ربات معتبر نیست."
[[ "$OWNER_ID" =~ ^[1-9][0-9]{3,19}$ ]] || fail "شناسه مدیر باید یک عدد صحیح مثبت باشد."

command -v apt-get >/dev/null 2>&1 || fail "این نصب‌کننده فعلاً برای Ubuntu/Debian طراحی شده است."
$SUDO apt-get update
$SUDO apt-get install -y ca-certificates curl git openssl nginx

if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  say "نصب Docker Engine و افزونه Compose"
  curl -fsSL https://get.docker.com | $SUDO sh
fi

if [[ -d "$APP_DIR/.git" ]]; then
  say "به‌روزرسانی نسخه موجود از شاخه main"
  $SUDO git -C "$APP_DIR" fetch origin "$BRANCH"
  $SUDO git -C "$APP_DIR" checkout "$BRANCH"
  $SUDO git -C "$APP_DIR" pull --ff-only origin "$BRANCH"
elif [[ -e "$APP_DIR" ]]; then
  fail "$APP_DIR از قبل وجود دارد اما مخزن Git نیست؛ برای جلوگیری از حذف فایل‌ها نصب متوقف شد."
else
  $SUDO git clone --branch "$BRANCH" --single-branch "$REPO_URL" "$APP_DIR"
fi

$SUDO mkdir -p "$APP_DIR/backups"
$SUDO chmod 700 "$APP_DIR/backups"

# Never overwrite an existing production .env: it may contain live credentials.
if [[ -e "$APP_DIR/.env" ]]; then
  fail "فایل .env از قبل وجود دارد. برای جلوگیری از بازنویسی تنظیمات/اطلاعات محرمانه، نصب متوقف شد."
fi

DB_PASSWORD="$(openssl rand -hex 32)"
SESSION_SECRET="$(openssl rand -hex 48)"
BACKUP_PASSPHRASE="$(openssl rand -hex 40)"
PUBLIC_IP="$(curl -4fsS --max-time 8 https://api.ipify.org 2>/dev/null || true)"
if [[ -z "$PUBLIC_IP" ]]; then
  PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
fi
if [[ -z "$PUBLIC_IP" ]]; then PUBLIC_IP="127.0.0.1"; fi

umask 077
$SUDO tee "$APP_DIR/.env" >/dev/null <<ENV
APP_ENV=production
BOT_TOKEN=$BOT_TOKEN
OWNER_TELEGRAM_ID=$OWNER_ID
DB_PASSWORD=$DB_PASSWORD
WEB_ADMIN_SESSION_SECRET=$SESSION_SECRET
PUBLIC_BASE_URL=http://$PUBLIC_IP
BACKUP_ENABLED=true
BACKUP_INTERVAL_HOURS=6
BACKUP_PASSPHRASE=$BACKUP_PASSPHRASE
BACKUP_DIR=/backups
BACKUP_KEEP=8
DATABASE_SSL=false
PORT=3000
ENV
$SUDO chmod 600 "$APP_DIR/.env"
unset BOT_TOKEN DB_PASSWORD SESSION_SECRET BACKUP_PASSPHRASE

say "آماده‌سازی Nginx برای دسترسی وب"
$SUDO tee /etc/nginx/sites-available/king-of-kings >/dev/null <<'NGINX'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    client_max_body_size 50m;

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
NGINX
$SUDO rm -f /etc/nginx/sites-enabled/default
$SUDO ln -sfn /etc/nginx/sites-available/king-of-kings /etc/nginx/sites-enabled/king-of-kings
$SUDO nginx -t
$SUDO systemctl enable --now nginx

say "ساخت و اجرای سرویس‌ها"
cd "$APP_DIR"
$SUDO docker compose config >/dev/null
$SUDO docker compose up -d --build
$SUDO systemctl enable docker

say "بررسی اولیه سرویس"
sleep 8
if curl -fsS http://127.0.0.1:3000/health >/dev/null; then
  printf '\n\033[1;32mنصب اولیه موفق بود.\033[0m\n'
else
  printf '\nسرویس هنوز آماده پاسخ‌گویی نیست؛ گزارش زیر را بررسی کنید:\n'
  $SUDO docker compose ps
  $SUDO docker compose logs --tail=80 bot
fi

cat <<INFO

آدرس فعلی پنل: http://$PUBLIC_IP/login
آدرس بررسی سلامت: http://$PUBLIC_IP/health
مسیر نصب: $APP_DIR
مشاهده گزارش: cd $APP_DIR && sudo docker compose logs -f bot
راه‌اندازی مجدد: cd $APP_DIR && sudo docker compose restart
به‌روزرسانی: cd $APP_DIR && sudo git pull --ff-only origin main && sudo docker compose up -d --build

مهم:
- این نصب اولیه از HTTP استفاده می‌کند. تا پیش از اتصال دامنه و فعال‌سازی HTTPS،
  ورود به پنل یا ارسال اطلاعات محرمانه را از اینترنت عمومی انجام ندهید.
- ورود پنل در نسخه فعلی به توکن رسمی Telegram Gateway و شماره مقصد تأیید نیاز دارد.
  این دو مورد از BOT_TOKEN و شناسه مدیر قابل استخراج نیستند؛ بنابراین پنل پس از نصب
  تا زمان تنظیم Gateway برای ورود آماده نخواهد بود. توکن Gateway را در چت ارسال نکنید.
- از پوشه backups خارج از این سرور نیز نسخه پشتیبان نگه دارید.
INFO

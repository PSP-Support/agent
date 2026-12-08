#!/usr/bin/env bash
set -Eeuo pipefail
APP_DIR="\${KOK_APP_DIR:-/opt/king-of-kings}"
BACKUP_DIR="\${KOK_BACKUP_DIR:-$APP_DIR/backups}"
BRANCH=main
C=$'\033[1;36m'; G=$'\033[1;32m'; R=$'\033[1;31m'; Y=$'\033[1;33m'; Z=$'\033[0m'
cd "$APP_DIR" 2>/dev/null || { echo "مسیر پروژه پیدا نشد: $APP_DIR"; exit 1; }
[[ -f docker-compose.yml ]] || { echo "docker-compose.yml پیدا نشد."; exit 1; }
command -v docker >/dev/null && docker compose version >/dev/null || { echo "Docker Compose در دسترس نیست."; exit 1; }
if [[ "$EUID" -ne 0 ]]; then SUDO=sudo; else SUDO=; fi
pause(){ read -r -p "برای بازگشت Enter بزنید..." _; }
confirm(){ local a; read -r -p "$1 (y/N): " a; [[ "$a" == y || "$a" == Y ]]; }
ok(){ printf '%s●%s %s\n' "$G" "$Z" "$1"; }
err(){ printf '%s●%s %s\n' "$R" "$Z" "$1"; }
state(){ local s; s="$(docker compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | awk -v n="$1" '$1==n {print $2;exit}')"; [[ "$s" == running ]] && printf '%sروشن%s' "$G" "$Z" || printf '%sخاموش%s' "$R" "$Z"; }
sysstate(){ systemctl is-active --quiet "$1" 2>/dev/null && printf '%sفعال%s' "$G" "$Z" || printf '%sغیرفعال%s' "$R" "$Z"; }
backup(){
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  local f="$BACKUP_DIR/kok-full-$(date -u +%Y%m%d-%H%M%S).dump"
  if docker compose exec -T db pg_dump -U shah -d shah -Fc >"$f" && [[ -s "$f" ]]; then
    chmod 600 "$f"; ok "بکاپ ذخیره شد: $f"
    find "$BACKUP_DIR" -maxdepth 1 -type f -name 'kok-full-*.dump' -printf '%T@ %p\n' | sort -nr | tail -n +9 | cut -d' ' -f2- | while IFS= read -r old; do [[ -n "$old" ]] && rm -f -- "$old"; done
  else rm -f "$f"; err "ساخت بکاپ ناموفق بود."; return 1; fi
}
health(){
  echo; printf "ربات/پنل: "; state bot; echo
  printf "PostgreSQL: "; state db; echo
  printf "Nginx: "; sysstate nginx; echo
  printf "Docker: "; sysstate docker; echo
  if curl -fsS --max-time 3 http://127.0.0.1:3000/health >/dev/null 2>&1; then ok "پاسخ health دریافت شد."; else err "health پاسخ نداد."; fi
  echo "وضعیت اتصال واقعی تلگرام از بررسی محلی قابل تأیید نیست."
}
header(){
  clear 2>/dev/null || true
  local m d c l ip
  m="$(free -b | awk '/^Mem:/ {printf "%d",100*$3/$2}')"
  d="$(df -P "$APP_DIR" | awk 'NR==2 {gsub(/%/,"",$5);print $5}')"
  c="$(top -bn1 2>/dev/null | awk -F'[, ]+' '/Cpu\(s\)/ {for(i=1;i<=NF;i++)if($i=="id"){printf "%d",100-$(i-1);exit}}')"
  l="$(awk '{print $1}' /proc/loadavg)"; ip="$(hostname -I | awk '{print $1}')"
  printf '%s╭──────────── KING OF KINGS ────────────╮%s\n' "$C" "$Z"
  printf '│       SERVER CONTROL CENTER           │\n'
  printf '├───────────────────────────────────────┤\n'
  printf '│ BOT/PANEL  %-12s DATABASE %-8s│\n' "$(state bot)" "$(state db)"
  printf '│ NGINX      %-12s TELEGRAM %-8s│\n' "$(sysstate nginx)" "نامشخص"
  printf '├───────────────────────────────────────┤\n'
  printf '│ RAM %s%%  DISK %s%%  CPU %s%% LOAD %s │\n' "\${m:-?}" "\${d:-?}" "\${c:-?}" "\${l:-?}"
  printf '│ IP: %-33s│\n' "\${ip:-?}"
  printf '├───────────────────────────────────────┤\n'
  printf '│ [1] راه‌اندازی سرویس‌ها  [2] راه‌اندازی مجدد │\n'
  printf '│ [3] توقف سرویس‌ها        [4] به‌روزرسانی main │\n'
  printf '│ [5] بررسی به‌روزرسانی    [6] بکاپ دیتابیس    │\n'
  printf '│ [7] بازیابی بکاپ         [8] تاریخچه بکاپ    │\n'
  printf '│ [9] مشاهده گزارش‌ها      [10] بررسی سلامت    │\n'
  printf '│ [11] اطلاعات سرور        [12] تنظیمات پروژه  │\n'
  printf '│ [0] خروج                                  │\n'
  printf '╰───────────────────────────────────────╯\n'
}
update(){
  confirm "ابتدا بکاپ بگیرم و سپس main را به‌روزرسانی کنم؟" || return
  backup || return
  [[ -z "$(git status --porcelain)" ]] || { err "تغییر محلی در Git وجود دارد؛ متوقف شد."; return; }
  [[ "$(git branch --show-current)" == main ]] || { err "شاخه فعلی main نیست."; return; }
  git fetch origin main && git pull --ff-only origin main || { err "دریافت تغییرات ناموفق بود."; return; }
  docker compose config >/dev/null && docker compose up -d --build
}
restore(){
  local f
  read -r -p "مسیر کامل فایل kok-full-*.dump: " f
  [[ -f "$f" && "$f" == *.dump ]] || { err "فایل بکاپ معتبر نیست."; return; }
  confirm "تمام داده‌های فعلی جایگزین می‌شوند. ادامه؟" || return
  backup || return
  docker compose stop bot || return
  if cat "$f" | docker compose exec -T db pg_restore -U shah -d shah --clean --if-exists --no-owner --exit-on-error; then ok "بازیابی انجام شد."; else err "بازیابی ناموفق بود؛ بکاپ ایمنی باقی است."; fi
  docker compose start bot || true
}
while true; do
 header
 read -r -p "انتخاب شما: " n
 case "$n" in
  1) docker compose up -d; pause;;
  2) docker compose restart; pause;;
  3) if confirm "ربات و پنل متوقف شوند؟"; then docker compose stop; fi; pause;;
  4) update; pause;;
  5) git fetch origin main; echo "محلی: $(git rev-parse --short HEAD)"; echo "مخزن: $(git rev-parse --short origin/main)"; echo "عقب‌ماندگی: $(git rev-list --count HEAD..origin/main) commit"; pause;;
  6) backup; pause;;
  7) restore; pause;;
  8) find "$BACKUP_DIR" -maxdepth 1 -type f -printf '%TY-%Tm-%Td %TH:%TM  %s bytes  %p\n' 2>/dev/null | sort -r | head -n 30; pause;;
  9) echo "[1] ربات/پنل [2] دیتابیس [3] همه [4] Nginx"; read -r -p "انتخاب: " x; case "$x" in 1) docker compose logs --tail=120 -f bot;; 2) docker compose logs --tail=120 -f db;; 3) docker compose logs --tail=120 -f;; 4) journalctl -u nginx -n 120 -f;; esac;;
  10) health; pause;;
  11) echo "OS: $(. /etc/os-release; echo "$PRETTY_NAME")"; echo "Kernel: $(uname -r)"; uptime; nproc; free -h; df -h "$APP_DIR"; docker --version; docker compose version; pause;;
  12) echo "مسیر: $APP_DIR"; echo "شاخه: $(git branch --show-current)"; echo "Commit: $(git rev-parse --short HEAD)"; echo ".env: $([[ -f .env ]] && echo موجود || echo مفقود)"; echo "بکاپ: $BACKUP_DIR"; echo "مقادیر محرمانه نمایش داده نمی‌شوند."; pause;;
  0) exit 0;;
  *) echo "گزینه نامعتبر."; sleep 1;;
 esac
done

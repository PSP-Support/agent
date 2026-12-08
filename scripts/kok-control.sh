#!/usr/bin/env bash
set -Eeuo pipefail
APP_DIR="${KOK_APP_DIR:-/opt/king-of-kings}"
BACKUP_DIR="${KOK_BACKUP_DIR:-$APP_DIR/backups}"
BRANCH=main
C=$'\033[1;36m'; G=$'\033[1;32m'; R=$'\033[1;31m'; Y=$'\033[1;33m'; Z=$'\033[0m'
cd "$APP_DIR" 2>/dev/null || { echo "Project directory not found: $APP_DIR"; exit 1; }
[[ -f docker-compose.yml ]] || { echo "docker-compose.yml not found."; exit 1; }
command -v docker >/dev/null && docker compose version >/dev/null || { echo "Docker Compose is not available."; exit 1; }
if [[ "$EUID" -ne 0 ]]; then SUDO=sudo; else SUDO=; fi
pause(){ read -r -p "Press Enter to return..." _; }
confirm(){ local a; read -r -p "$1 (y/N): " a; [[ "$a" == y || "$a" == Y ]]; }
ok(){ printf '%s●%s %s\n' "$G" "$Z" "$1"; }
err(){ printf '%s●%s %s\n' "$R" "$Z" "$1"; }
state(){ local s; s="$(docker compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | awk -v n="$1" '$1==n {print $2;exit}')"; [[ "$s" == running ]] && printf '%sRUNNING%s' "$G" "$Z" || printf '%sSTOPPED%s' "$R" "$Z"; }
state_plain(){ local s; s="$(docker compose ps --format '{{.Service}} {{.State}}' 2>/dev/null | awk -v n="$1" '$1==n {print $2;exit}')"; [[ "$s" == running ]] && printf 'RUNNING' || printf 'STOPPED'; }
sysstate(){ systemctl is-active --quiet "$1" 2>/dev/null && printf '%sACTIVE%s' "$G" "$Z" || printf '%sINACTIVE%s' "$R" "$Z"; }
sysstate_plain(){ systemctl is-active --quiet "$1" 2>/dev/null && printf 'ACTIVE' || printf 'INACTIVE'; }
backup(){
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  local f="$BACKUP_DIR/kok-full-$(date -u +%Y%m%d-%H%M%S).dump"
  if docker compose exec -T db pg_dump -U shah -d shah -Fc >"$f" && [[ -s "$f" ]]; then
    chmod 600 "$f"; ok "Safety backup saved: $f"
  else rm -f "$f"; err "Safety backup failed."; return 1; fi
}
send_backup_telegram(){
  local file="$1" name
  name="$(basename "$file")"
  echo "Sending backup to the Telegram owner account..."
  if docker compose exec -T bot python3 - "$name" <<'PYTELEGRAM'
import json, os, pathlib, sys, urllib.request, uuid
name = pathlib.Path(sys.argv[1]).name
path = pathlib.Path("/backups") / name
token = (os.getenv("BOT_TOKEN") or "").strip()
chat_id = (os.getenv("OWNER_TELEGRAM_ID") or "").strip()
if not token or not chat_id:
    raise SystemExit("BOT_TOKEN or OWNER_TELEGRAM_ID is not configured in the bot container.")
if not path.is_file():
    raise SystemExit("Backup file is not available in the bot container.")
size = path.stat().st_size
if size > 50 * 1024 * 1024:
    raise SystemExit("Backup exceeds Telegram Bot API document size limit (50 MB). Local backup was retained.")
boundary = "----KOKBackup" + uuid.uuid4().hex
caption = "King of Kings database backup: " + name
parts = []
def field(key, value):
    parts.append((f"--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n").encode())
field("chat_id", chat_id)
field("caption", caption)
parts.append((f"--{boundary}\r\nContent-Disposition: form-data; name=\"document\"; filename=\"{name}\"\r\nContent-Type: application/octet-stream\r\n\r\n").encode())
parts.append(path.read_bytes())
parts.append(f"\r\n--{boundary}--\r\n".encode())
body = b"".join(parts)
request = urllib.request.Request(
    f"https://api.telegram.org/bot{token}/sendDocument",
    data=body,
    headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    method="POST",
)
with urllib.request.urlopen(request, timeout=120) as response:
    result = json.loads(response.read().decode("utf-8"))
if not result.get("ok"):
    raise SystemExit("Telegram rejected the backup document.")
print("Backup delivered to Telegram successfully.")
PYTELEGRAM
  then
    ok "Telegram delivery completed."
  else
    err "Telegram delivery failed. The local backup is safe in the backup directory."
  fi
}
backup_menu(){
  local choice stamp f tmp
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  echo "[1] PostgreSQL SQL"
  echo "[2] JSON package (SQL payload)"
  echo "[3] PostgreSQL Custom"
  read -r -p "Backup format: " choice
  stamp="$(date -u +%Y%m%d-%H%M%S)"
  case "$choice" in
    1)
      f="$BACKUP_DIR/kok-full-$stamp.sql"
      if docker compose exec -T db pg_dump -U shah -d shah --clean --if-exists --no-owner --no-privileges >"$f" && [[ -s "$f" ]]; then chmod 600 "$f"; ok "SQL backup saved: $f"; else rm -f "$f"; err "SQL backup failed."; return 1; fi;;
    2)
      tmp="$(mktemp "$BACKUP_DIR/kok-json-XXXXXX.sql")"; f="$BACKUP_DIR/kok-full-$stamp.json"
      if docker compose exec -T db pg_dump -U shah -d shah --clean --if-exists --no-owner --no-privileges >"$tmp" && [[ -s "$tmp" ]]; then
        python3 - "$tmp" "$f" <<'PYJSON'
import base64, json, pathlib, sys
from datetime import datetime, timezone
sql = pathlib.Path(sys.argv[1]).read_bytes()
payload = {"format":"king-of-kings-postgresql-json-v1","description":"JSON package containing a base64-encoded PostgreSQL plain SQL dump","created_utc":datetime.now(timezone.utc).isoformat(),"database":"shah","sql_base64":base64.b64encode(sql).decode("ascii")}
pathlib.Path(sys.argv[2]).write_text(json.dumps(payload, indent=2), encoding="utf-8")
PYJSON
        chmod 600 "$f"; ok "JSON backup package saved: $f"
      else rm -f "$f"; err "JSON backup failed."; rm -f "$tmp"; return 1; fi
      rm -f "$tmp";;
    3)
      f="$BACKUP_DIR/kok-full-$stamp.dump"
      if docker compose exec -T db pg_dump -U shah -d shah -Fc >"$f" && [[ -s "$f" ]]; then chmod 600 "$f"; ok "Custom backup saved: $f"; else rm -f "$f"; err "Custom backup failed."; return 1; fi;;
    *) err "Invalid backup format."; return 1;;
  esac
  send_backup_telegram "$f"
}
health(){
  echo; printf "Bot/Panel: "; state bot; echo
  printf "PostgreSQL: "; state db; echo
  printf "Nginx: "; sysstate nginx; echo
  printf "Docker: "; sysstate docker; echo
  if curl -fsS --max-time 3 http://127.0.0.1:3000/health >/dev/null 2>&1; then ok "Health endpoint responded."; else err "Health endpoint did not respond."; fi
  echo "Telegram connectivity cannot be verified by this local check."
}
header(){
  clear 2>/dev/null || true
  local m d c l ip
  m="$(free -b | awk '/^Mem:/ {printf "%d",100*$3/$2}')"
  d="$(df -P "$APP_DIR" | awk 'NR==2 {gsub(/%/,"",$5);print $5}')"
  c="$(top -bn1 2>/dev/null | awk -F'[, ]+' '/Cpu\(s\)/ {for(i=1;i<=NF;i++)if($i=="id"){printf "%d",100-$(i-1);exit}}')"
  l="$(awk '{print $1}' /proc/loadavg)"; ip="$(hostname -I | awk '{print $1}')"
  printf '%s╭───────────────────────────────────────╮%s\n' "$C" "$Z"
  printf '│              BOT CONTROL              │\n'
  printf '│      KING OF KINGS SERVER CENTER      │\n'
  printf '├───────────────────────────────────────┤\n'
  printf '│ %-37s │\n' "BOT: $(state_plain bot)  DB: $(state_plain db)"
  printf '│ %-37s │\n' "NGINX: $(sysstate_plain nginx)  TG: UNKNOWN"
  printf '├───────────────────────────────────────┤\n'
  printf '│ %-37s │\n' "RAM: ${m:-?}%  DISK: ${d:-?}%  CPU: ${c:-?}%"
  printf '│ %-37s │\n' "LOAD: ${l:-?}  IP: ${ip:-?}"
  printf '├───────────────────────────────────────┤\n'
  printf '│ [1]  Start Services                   │\n'
  printf '│ [2]  Restart Services                 │\n'
  printf '│ [3]  Stop Services                    │\n'
  printf '│ [4]  Update main                      │\n'
  printf '│ [5]  Check Updates                    │\n'
  printf '│ [6]  Database Backup                  │\n'
  printf '│ [7]  Restore Backup                   │\n'
  printf '│ [8]  Backup History                   │\n'
  printf '│ [9]  View Logs                        │\n'
  printf '│ [10] Health Check                     │\n'
  printf '│ [11] Server Info                      │\n'
  printf '│ [12] Project Settings                 │\n'
  printf '│ [0]  Exit                             │\n'
  printf '╰───────────────────────────────────────╯\n'
}
update(){
  confirm "Create a backup before updating main?" || return
  backup || return
  [[ -z "$(git status --porcelain)" ]] || { err "Local Git changes detected; update aborted."; return; }
  [[ "$(git branch --show-current)" == main ]] || { err "Current branch is not main."; return; }
  git fetch origin main && git pull --ff-only origin main || { err "Git update failed."; return; }
  docker compose config >/dev/null && docker compose up -d --build
}
restore(){
  local f ext tmp sqlfile
  read -r -p "Full path to .sql, .dump, or .json backup: " f
  [[ -f "$f" ]] || { err "Backup file does not exist."; return; }
  ext="${f##*.}"
  case "$ext" in sql|dump|json) ;; *) err "Unsupported backup format."; return;; esac
  tmp=""
  if [[ "$ext" == json ]]; then
    tmp="$(mktemp "$BACKUP_DIR/restore-XXXXXX.sql")"
    if ! python3 - "$f" "$tmp" <<'PYRESTORE'
import base64, json, pathlib, sys
obj=json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
if obj.get("format") != "king-of-kings-postgresql-json-v1":
    raise SystemExit("Unsupported JSON backup package.")
data=base64.b64decode(obj["sql_base64"], validate=True)
if b"PostgreSQL database dump" not in data[:4096]:
    raise SystemExit("JSON payload is not a PostgreSQL SQL dump.")
pathlib.Path(sys.argv[2]).write_bytes(data)
PYRESTORE
    then rm -f "$tmp"; err "JSON backup validation failed."; return; fi
  fi
  confirm "This will replace current database data. Continue?" || { [[ -n "$tmp" ]] && rm -f "$tmp"; return; }
  backup || { [[ -n "$tmp" ]] && rm -f "$tmp"; return; }
  docker compose stop bot || { [[ -n "$tmp" ]] && rm -f "$tmp"; return; }
  if [[ "$ext" == dump ]]; then
    if docker compose exec -T db pg_restore -U shah -d shah --clean --if-exists --no-owner --exit-on-error <"$f"; then ok "Custom database restore completed."; else err "Restore failed; safety backup was retained."; fi
  else
    sqlfile="$f"; [[ -n "$tmp" ]] && sqlfile="$tmp"
    if docker compose exec -T db psql -v ON_ERROR_STOP=1 -U shah -d shah <"$sqlfile"; then ok "SQL database restore completed."; else err "Restore failed; safety backup was retained."; fi
  fi
  docker compose start bot || true
  [[ -n "$tmp" ]] && rm -f "$tmp"
}
while true; do
 header
 read -r -p "Your choice: " n
 case "$n" in
  1) docker compose up -d; pause;;
  2) docker compose restart; pause;;
  3) if confirm "Stop the bot and panel services?"; then docker compose stop; fi; pause;;
  4) update; pause;;
  5) git fetch origin main; echo "Local: $(git rev-parse --short HEAD)"; echo "Remote: $(git rev-parse --short origin/main)"; echo "Commits behind: $(git rev-list --count HEAD..origin/main) commit"; pause;;
  6) backup_menu; pause;;
  7) restore; pause;;
  8) find "$BACKUP_DIR" -maxdepth 1 -type f -printf '%TY-%Tm-%Td %TH:%TM  %s bytes  %p\n' 2>/dev/null | sort -r | head -n 30; pause;;
  9) echo "[1] Bot/Panel [2] Database [3] All [4] Nginx"; read -r -p "Select: " x; case "$x" in 1) docker compose logs --tail=120 -f bot;; 2) docker compose logs --tail=120 -f db;; 3) docker compose logs --tail=120 -f;; 4) journalctl -u nginx -n 120 -f;; esac;;
  10) health; pause;;
  11) echo "OS: $(. /etc/os-release; echo "$PRETTY_NAME")"; echo "Kernel: $(uname -r)"; uptime; nproc; free -h; df -h "$APP_DIR"; docker --version; docker compose version; pause;;
  12) echo "Project path: $APP_DIR"; echo "Branch: $(git branch --show-current)"; echo "Commit: $(git rev-parse --short HEAD)"; echo ".env: $([[ -f .env ]] && echo Present || echo Missing)"; echo "Backup directory: $BACKUP_DIR"; echo "Secret values are never displayed."; pause;;
  0) exit 0;;
  *) echo "Invalid option."; sleep 1;;
 esac
done

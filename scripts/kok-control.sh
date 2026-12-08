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
sysstate(){ systemctl is-active --quiet "$1" 2>/dev/null && printf '%sACTIVE%s' "$G" "$Z" || printf '%sINACTIVE%s' "$R" "$Z"; }
backup(){
  mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
  local f="$BACKUP_DIR/kok-full-$(date -u +%Y%m%d-%H%M%S).dump"
  if docker compose exec -T db pg_dump -U shah -d shah -Fc >"$f" && [[ -s "$f" ]]; then
    chmod 600 "$f"; ok "Backup saved: $f"
    find "$BACKUP_DIR" -maxdepth 1 -type f -name 'kok-full-*.dump' -printf '%T@ %p\n' | sort -nr | tail -n +9 | cut -d' ' -f2- | while IFS= read -r old; do [[ -n "$old" ]] && rm -f -- "$old"; done
  else rm -f "$f"; err "Backup failed."; return 1; fi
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
  printf '│             KING OF KINGS             │\n'
  printf '│          SERVER CONTROL CENTER        │\n'
  printf '├───────────────────────────────────────┤\n'
  printf '│ BOT/PANEL: %-10s DATABASE: %-8s│\n' "$(state bot)" "$(state db)"
  printf '│ NGINX:     %-10s TELEGRAM: UNKNOWN  │\n' "$(sysstate nginx)"
  printf '├───────────────────────────────────────┤\n'
  printf '│ RAM: %-3s%%  DISK: %-3s%%  CPU: %-3s%%    │\n' "${m:-?}" "${d:-?}" "${c:-?}"
  printf '│ LOAD: %-6s  IP: %-22s│\n' "${l:-?}" "${ip:-?}"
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
  local f
  read -r -p "Full path to kok-full-*.dump file: " f
  [[ -f "$f" && "$f" == *.dump ]] || { err "Backup file is invalid."; return; }
  confirm "This will replace current database data. Continue?" || return
  backup || return
  docker compose stop bot || return
  if cat "$f" | docker compose exec -T db pg_restore -U shah -d shah --clean --if-exists --no-owner --exit-on-error; then ok "Database restore completed."; else err "Restore failed; safety backup was retained."; fi
  docker compose start bot || true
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
  6) backup; pause;;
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

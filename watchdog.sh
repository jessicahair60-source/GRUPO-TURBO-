#!/bin/bash
LOG="/root/grupo-turbo/watchdog.log"
APP="grupo-turbo"
PORT=3100

log() {
  echo "$(date '+%Y-%m-%d %H:%M:%S') $1" >> "$LOG"
}

if [ -f "$LOG" ] && [ $(wc -l < "$LOG") -gt 500 ]; then
  tail -n 300 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

# Skip if PM2 is not installed or does not manage $APP (e.g., when running in Docker/Dokploy).
if ! command -v pm2 >/dev/null 2>&1 || ! pm2 describe "$APP" >/dev/null 2>&1; then
  exit 0
fi

# Robust status check: pm2 pid returns the PID if running, empty otherwise.
# (The old python3-based parse returned "online\nerror" and restarted the app
# every minute even when healthy — killing the Evolution/WhatsApp websocket.)
PID=$(pm2 pid "$APP" 2>/dev/null | tr -d '[:space:]')

# Check /api/healthz instead of / so transient PostgreSQL/EJS latency does not trigger unnecessary restarts.
HEALTH_URL="http://localhost:$PORT/api/healthz"
HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 --max-time 8 "$HEALTH_URL" 2>/dev/null || echo "000")

if [ -z "$PID" ] || [ "$PID" = "0" ] || [ "$HTTP_CODE" = "000" ] || [ "$HTTP_CODE" = "502" ] || [ "$HTTP_CODE" = "503" ]; then
  log "ALERTA: PID=$PID | HTTP=$HTTP_CODE ($HEALTH_URL). Reiniciando $APP..."
  cd /root/grupo-turbo || exit 1
  pm2 restart "$APP" 2>&1 | tail -3 >> "$LOG"
  sleep 5
  pm2 save 2>/dev/null
  FINAL_CODE=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 --max-time 8 "$HEALTH_URL" 2>/dev/null || echo "000")
  log "Apos reinicio: HTTP $FINAL_CODE"
fi

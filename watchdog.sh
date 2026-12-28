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

# Robust status check: pm2 pid returns the PID if running, empty otherwise.
# (The old python3-based parse returned "online\nerror" and restarted the app
# every minute even when healthy — killing the Evolution/WhatsApp websocket.)
PID=$(pm2 pid "$APP" 2>/dev/null | tr -d '[:space:]')

HTTP_CODE=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 --max-time 8 http://localhost:$PORT/ 2>/dev/null || echo "000")

if [ -z "$PID" ] || [ "$HTTP_CODE" = "000" ] || [ "$HTTP_CODE" = "502" ] || [ "$HTTP_CODE" = "503" ]; then
  log "ALERTA: PID=$PID | HTTP=$HTTP_CODE. Reiniciando $APP..."
  cd /root/grupo-turbo
  pm2 restart $APP 2>&1 | tail -3 >> "$LOG"
  sleep 5
  pm2 save 2>/dev/null
  FINAL_CODE=$(curl -s -o /dev/null -w "%{http_code}" --connect-timeout 5 --max-time 8 http://localhost:$PORT/ 2>/dev/null || echo "000")
  log "Apos reinicio: HTTP $FINAL_CODE"
fi

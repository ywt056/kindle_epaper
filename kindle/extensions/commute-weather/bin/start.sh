#!/bin/sh
# KUAL 選單呼叫：在背景啟動看板（與 KUAL 脫離，關掉介面後仍會繼續跑）
EXT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PID_FILE="/tmp/commute-weather.pid"
MODE="${1:-daily}"

if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  kill "$(cat "$PID_FILE")" 2>/dev/null
  sleep 1
fi

if command -v setsid >/dev/null 2>&1; then
  setsid /bin/sh "$EXT_DIR/bin/loop.sh" "$MODE" </dev/null >/dev/null 2>&1 &
else
  nohup /bin/sh "$EXT_DIR/bin/loop.sh" "$MODE" </dev/null >/dev/null 2>&1 &
fi
exit 0

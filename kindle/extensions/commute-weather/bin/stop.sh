#!/bin/sh
# 停止看板並恢復閱讀介面（看板休眠中時，按一下電源鍵也會自動停止）
EXT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
. "$EXT_DIR/bin/common.sh"
touch "$STOP_FILE"
if [ -f "$PID_FILE" ] && kill -0 "$(cat "$PID_FILE")" 2>/dev/null; then
  kill "$(cat "$PID_FILE")" 2>/dev/null
else
  clear_rtc_alarm
  lipc-set-prop com.lab126.powerd preventScreenSaver 0 2>/dev/null
  initctl status lab126_gui 2>/dev/null | grep -q running || start_gui
fi
rm -f "$PID_FILE"
exit 0

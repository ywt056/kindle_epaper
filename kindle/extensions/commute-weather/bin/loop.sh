#!/bin/sh
# 單車天氣看板主迴圈
# 用法：loop.sh daily | once | test-rtc
EXT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
. "$EXT_DIR/bin/common.sh"

MODE="${1:-daily}"
echo $$ > "$PID_FILE"
rm -f "$STOP_FILE"

restore_and_exit() {
  log "結束（$1），恢復閱讀介面"
  clear_rtc_alarm
  show_text "Restoring Kindle UI... (30-60s)"
  start_gui
  rm -f "$PID_FILE"
  exit 0
}
trap 'restore_and_exit signal' INT TERM

# 下載並顯示最新圖片；成功回傳 0
update_screen() {
  _ok=1
  if wifi_on; then
    if fetch status.txt "$CACHE_DIR/status.txt"; then
      sync_clock_from_header "$STATE_DIR/headers.txt"
      _want=$(taipei_tomorrow)
      _got=$(tr -d '\r\n ' < "$CACHE_DIR/status.txt")
      if [ "$_got" = "$_want" ]; then
        fetch layout.txt "$CACHE_DIR/layout.txt" && load_layout "$CACHE_DIR/layout.txt"
        [ -f "$CACHE_DIR/notice.png" ] || fetch notice.png "$CACHE_DIR/notice.png"
        if fetch weather.png "$CACHE_DIR/weather.new.png"; then
          mv -f "$CACHE_DIR/weather.new.png" "$CACHE_DIR/weather.png"
          _ok=0
        fi
      else
        log "雲端圖片日期 $_got，但需要 $_want（GitHub 這次可能還沒跑完或失敗）"
      fi
    fi
    # 電量貼圖：第一次全部下載存起來，之後離線也能顯示正確電量
    if [ ! -f "$CACHE_DIR/battery/100.png" ]; then
      mkdir -p "$CACHE_DIR/battery"
      _lv=0
      while [ $_lv -le 100 ]; do
        fetch "battery/$_lv.png" "$CACHE_DIR/battery/$_lv.png"
        _lv=$((_lv + 5))
      done
    fi
  fi
  wifi_off
  _b=$(battery_level)
  _b5=$(( (_b + 2) / 5 * 5 )); [ $_b5 -gt 100 ] && _b5=100
  BATTERY_PNG="$CACHE_DIR/battery/$_b5.png"

  if [ $_ok -eq 0 ]; then
    show_full "$CACHE_DIR/weather.png"
  elif [ -f "$CACHE_DIR/weather.png" ]; then
    # 失敗：重畫舊圖並加上「更新失敗」提示條
    show_full "$CACHE_DIR/weather.png"
    [ -f "$CACHE_DIR/notice.png" ] && show_at "$CACHE_DIR/notice.png" "$NOTICE_X" "$NOTICE_Y"
  else
    show_text "Update failed. Check Wi-Fi and BASE_URL in commute.conf"
  fi
  [ -f "$BATTERY_PNG" ] && show_at "$BATTERY_PNG" "$BATTERY_X" "$BATTERY_Y"
  log "更新$( [ $_ok -eq 0 ] && echo 成功 || echo 失敗 )，電量 $(battery_level)%"
  return $_ok
}

if [ -z "$BASE_URL" ] || echo "$BASE_URL" | grep -q 'YOUR-NAME'; then
  log "commute.conf 的 BASE_URL 還沒設定"
  show_text "Please set BASE_URL in extensions/commute-weather/commute.conf"
  sleep 10
  rm -f "$PID_FILE"
  exit 1
fi

if find_fbink; then log "使用 FBInk：$FBINK"; else log "找不到 FBInk，改用內建 eips"; fi
log "=== 啟動（模式：$MODE）==="

stop_gui
lipc-set-prop com.lab126.powerd flIntensity "$FRONTLIGHT" 2>/dev/null
update_screen

case "$MODE" in
  once)
    sleep 30
    restore_and_exit once
    ;;
  test-rtc)
    sleep_until $(( $(now_epoch) + 120 ))
    _r=$?
    if [ $_r -eq 0 ]; then
      log "RTC 測試成功：2 分鐘後自動醒來（$RTC_METHOD）"
      show_text "RTC test OK ($RTC_METHOD). Restoring UI..."
    else
      log "RTC 測試：提早醒來或被停止"
    fi
    sleep 5
    restore_and_exit test-rtc
    ;;
esac

# 每日模式
while :; do
  sleep_until "$(next_wake_epoch)" || restore_and_exit "停止"
  update_screen
done

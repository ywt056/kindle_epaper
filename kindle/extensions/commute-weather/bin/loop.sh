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

# 下載最新圖片到 cache；成功回傳 0。任何一步失敗就停止，不會一直重試
download_all() {
  _ok=1
  if wifi_on; then
    if fetch status.txt "$CACHE_DIR/status.txt"; then
      sync_clock_from_header "$STATE_DIR/headers.txt"
      _got=$(tr -d '\r\n ' < "$CACHE_DIR/status.txt")
      # 正確的圖：18:00 後應該是「明天」的預報；18:00 前，今天的預報也算最新
      if [ "$_got" = "$(taipei_tomorrow)" ] || { [ "$_got" = "$(taipei_today)" ] && ! past_wake_time; }; then
        _fresh=1
      else
        _fresh=0
        log "雲端圖片是 $_got 的預報，不是最新的（GitHub 這次可能沒跑或失敗）"
      fi
      fetch layout.txt "$CACHE_DIR/layout.txt" && load_layout "$CACHE_DIR/layout.txt"
      [ -f "$CACHE_DIR/notice.png" ] || fetch notice.png "$CACHE_DIR/notice.png"
      if fetch weather.png "$CACHE_DIR/weather.new.png"; then
        mv -f "$CACHE_DIR/weather.new.png" "$CACHE_DIR/weather.png"
        if [ $_fresh -eq 1 ]; then _ok=0; else _ok=2; fi
      fi
      # 電量貼圖：第一次全部下載存起來，之後離線也能顯示；有一張失敗就先停
      if [ ! -f "$CACHE_DIR/battery/100.png" ]; then
        mkdir -p "$CACHE_DIR/battery"
        _lv=0
        while [ $_lv -le 100 ]; do
          fetch "battery/$_lv.png" "$CACHE_DIR/battery/$_lv.png" || break
          _lv=$((_lv + 5))
        done
      fi
    else
      log_net
    fi
  fi
  return $_ok
}

# 下載失敗就關掉 Wi-Fi、等一下再整個重來，最多 RETRIES 次
download_with_retry() {
  _n=1
  while :; do
    download_all
    _rc=$?
    [ $_rc -ne 1 ] && return $_rc
    [ $_n -ge "$RETRIES" ] && return 1
    log "第 $_n 次下載失敗，${RETRY_GAP} 秒後重試"
    wifi_off
    sleep "$RETRY_GAP"
    _n=$((_n + 1))
  done
}

# 把 cache 裡的圖畫到螢幕上
render_screen() {
  if [ "$1" -eq 0 ]; then
    show_full "$CACHE_DIR/weather.png"
  elif [ "$1" -eq 2 ]; then
    # 下載到了，但不是最新預報：照樣顯示並加上提示條
    show_full "$CACHE_DIR/weather.png"
    [ -f "$CACHE_DIR/notice.png" ] && show_at "$CACHE_DIR/notice.png" "$NOTICE_X" "$NOTICE_Y"
  elif [ -f "$CACHE_DIR/weather.png" ]; then
    # 失敗：重畫舊圖並加上「更新失敗」提示條
    show_full "$CACHE_DIR/weather.png"
    [ -f "$CACHE_DIR/notice.png" ] && show_at "$CACHE_DIR/notice.png" "$NOTICE_X" "$NOTICE_Y"
  else
    show_text "Update failed (no network?). See extensions/commute-weather/log.txt"
  fi
  _b=$(battery_level)
  _b5=$(( (_b + 2) / 5 * 5 )); [ $_b5 -gt 100 ] && _b5=100
  [ -f "$CACHE_DIR/battery/$_b5.png" ] && show_at "$CACHE_DIR/battery/$_b5.png" "$BATTERY_X" "$BATTERY_Y"
  case "$1" in 0) _res=成功 ;; 2) _res="完成，但預報不是最新" ;; *) _res=失敗 ;; esac
  log "更新$_res，電量 ${_b}%"
}

if [ -z "$BASE_URL" ] || echo "$BASE_URL" | grep -q 'YOUR-NAME'; then
  log "commute.conf 的 BASE_URL 還沒設定"
  show_text "Please set BASE_URL in extensions/commute-weather/commute.conf"
  sleep 10
  rm -f "$PID_FILE"
  exit 1
fi

find_fbink
log "顯示圖片：$( [ "$FBINK_IMG" = "1" ] && echo "FBInk $FBINK" || echo "eips（Kindle 內建）" )；文字：${FBINK:-eips}"
log "=== 啟動（模式：$MODE）==="

# 第一次：趁閱讀介面還在（網路一定正常）先下載，再關掉介面顯示
download_with_retry
_first=$?
wifi_off
stop_gui
lipc-set-prop com.lab126.powerd flIntensity "$FRONTLIGHT" 2>/dev/null
render_screen $_first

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
  download_with_retry
  _r=$?
  wifi_off
  render_screen $_r
done

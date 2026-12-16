#!/bin/sh
# 單車天氣看板：Kindle Paperwhite 3（韌體 5.16.x，BusyBox ash）共用函式
# 由 loop.sh / start.sh / stop.sh 載入，不直接執行。

EXT_DIR="${EXT_DIR:-/mnt/us/extensions/commute-weather}"
CONF="$EXT_DIR/commute.conf"
STATE_DIR="$EXT_DIR/state"
CACHE_DIR="$EXT_DIR/cache"
LOG="$EXT_DIR/log.txt"
PID_FILE="/tmp/commute-weather.pid"
STOP_FILE="$EXT_DIR/STOP"

BASE_URL=""
WAKE_TIME="18:00"
FRONTLIGHT=0
TLS_MODE="auto"
DISPLAY_TOOL="eips"
WIFI_WAIT=120      # 等 Wi-Fi 連上的秒數
NET_WAIT=90        # 連上後，等到真的能上網的秒數
RETRIES=3          # 整個下載失敗時，最多試幾次
RETRY_GAP=120      # 每次重試前等幾秒（期間會關掉再打開 Wi-Fi）
# 主圖中電量與提示條的位置（會被雲端的 layout.txt 覆蓋）
BATTERY_X=790
BATTERY_Y=1182
NOTICE_X=0
NOTICE_Y=1372

# 去掉 Windows 記事本可能加入的換行字元（\r）再載入
if [ -f "$CONF" ]; then
  tr -d '\r' < "$CONF" > /tmp/commute-weather.conf
  . /tmp/commute-weather.conf
fi
mkdir -p "$STATE_DIR" "$CACHE_DIR" 2>/dev/null

# 讀取雲端的 layout.txt：只接受「名稱=數字」，絕不直接執行下載來的檔案
load_layout() {
  [ -f "$1" ] || return 0
  for _k in BATTERY_X BATTERY_Y NOTICE_X NOTICE_Y; do
    _v=$(grep "^$_k=" "$1" 2>/dev/null | head -n 1 | cut -d= -f2 | tr -d '\r ')
    case "$_v" in
      ''|*[!0-9]*) ;;
      *) eval "$_k=$_v" ;;
    esac
  done
}
load_layout "$CACHE_DIR/layout.txt"

log() {
  if [ -f "$LOG" ] && [ "$(wc -c < "$LOG" 2>/dev/null || echo 0)" -gt 200000 ] 2>/dev/null; then
    mv -f "$LOG" "$LOG.old" 2>/dev/null
  fi
  echo "[$(date -u '+%Y-%m-%d %H:%M:%S') UTC] $*" >> "$LOG" 2>/dev/null
}

# ───── 日期計算（不依賴 busybox date -d，全用整數運算）─────

# 西元日期 → 自 1970-01-01 起的天數（Howard Hinnant 演算法）
days_from_civil() {
  _y=$1; _m=$2; _d=$3
  [ "$_m" -le 2 ] && _y=$((_y - 1))
  _era=$((_y / 400))
  _yoe=$((_y - _era * 400))
  if [ "$_m" -gt 2 ]; then _mp=$((_m - 3)); else _mp=$((_m + 9)); fi
  _doy=$(((153 * _mp + 2) / 5 + _d - 1))
  _doe=$((_yoe * 365 + _yoe / 4 - _yoe / 100 + _doy))
  echo $((_era * 146097 + _doe - 719468))
}

# 天數 → YYYY-MM-DD
civil_from_days() {
  _z=$(($1 + 719468))
  _era=$((_z / 146097))
  _doe=$((_z - _era * 146097))
  _yoe=$(((_doe - _doe / 1460 + _doe / 36524 - _doe / 146096) / 365))
  _y=$((_yoe + _era * 400))
  _doy=$((_doe - (365 * _yoe + _yoe / 4 - _yoe / 100)))
  _mp=$(((5 * _doy + 2) / 153))
  _d=$((_doy - (153 * _mp + 2) / 5 + 1))
  if [ "$_mp" -lt 10 ]; then _m=$((_mp + 3)); else _m=$((_mp - 9)); fi
  [ "$_m" -le 2 ] && _y=$((_y + 1))
  printf '%04d-%02d-%02d\n' "$_y" "$_m" "$_d"
}

now_epoch() { date -u +%s; }

# 台灣時間「今天」的日期
taipei_today() {
  civil_from_days $((($(now_epoch) + 8 * 3600) / 86400))
}

# 現在（台灣時間）是否已過每天更新的時間
past_wake_time() {
  _h=${WAKE_TIME%%:*}; _mi=${WAKE_TIME##*:}
  _h=${_h#0}; _mi=${_mi#0}
  _nowmin=$(( (($(now_epoch) + 8 * 3600) % 86400) / 60 ))
  [ "$_nowmin" -ge $(( ${_h:-0} * 60 + ${_mi:-0} )) ]
}

# 台灣時間「明天」的日期（雲端圖片的 status.txt 應該等於這個）
taipei_tomorrow() {
  civil_from_days $((($(now_epoch) + 8 * 3600) / 86400 + 1))
}

# 下一次喚醒的 UTC epoch（WAKE_TIME 為台灣時間；多等 90 秒讓雲端部署完成）
next_wake_epoch() {
  _now=$(now_epoch)
  _h=${WAKE_TIME%%:*}; _mi=${WAKE_TIME##*:}
  _h=${_h#0}; _mi=${_mi#0}
  _utc_min=$(( ((${_h:-0} * 60 + ${_mi:-0}) - 480 + 1440) % 1440 ))
  _t=$(( (_now / 86400) * 86400 + _utc_min * 60 + 90 ))
  while [ "$_t" -le $((_now + 300)) ]; do _t=$((_t + 86400)); done
  echo "$_t"
}

# 用 HTTP Date 標頭校正時鐘（Kindle 停掉介面後不會自己對時）
sync_clock_from_header() {
  _hdr=$(grep -i '^date:' "$1" 2>/dev/null | head -n 1 | tr -d '\r')
  # 例：Date: Tue, 15 Dec 2026 10:01:30 GMT
  set -- $_hdr
  [ $# -ge 6 ] || return 0
  _dd=${3#0}; _mon=$4; _yy=$5; _hms=$6
  case "$_mon" in
    Jan) _mm=1 ;; Feb) _mm=2 ;; Mar) _mm=3 ;; Apr) _mm=4 ;; May) _mm=5 ;; Jun) _mm=6 ;;
    Jul) _mm=7 ;; Aug) _mm=8 ;; Sep) _mm=9 ;; Oct) _mm=10 ;; Nov) _mm=11 ;; Dec) _mm=12 ;;
    *) return 0 ;;
  esac
  _H=$(echo "$_hms" | cut -d: -f1); _M=$(echo "$_hms" | cut -d: -f2); _S=$(echo "$_hms" | cut -d: -f3)
  _srv=$(( $(days_from_civil "$_yy" "$_mm" "$_dd") * 86400 + ${_H#0} * 3600 + ${_M#0} * 60 + ${_S#0} ))
  _diff=$(( _srv - $(now_epoch) ))
  [ "$_diff" -lt 0 ] && _diff=$(( -_diff ))
  if [ "$_diff" -gt 60 ]; then
    if date -u -s "$(printf '%04d-%02d-%02d %s' "$_yy" "$_mm" "$_dd" "$_hms")" >/dev/null 2>&1; then
      hwclock -u -w 2>/dev/null
      log "時鐘校正：相差 ${_diff} 秒，已更新"
    fi
  fi
}

# ───── 顯示 ─────

FBINK=""
find_fbink() {
  for f in /mnt/us/koreader/fbink /mnt/us/libkh/bin/fbink /mnt/us/usbnet/bin/fbink \
           /var/local/kmc/bin/fbink /usr/local/bin/fbink /usr/bin/fbink "$EXT_DIR/bin/fbink"; do
    if [ -x "$f" ]; then
      FBINK="$f"
      [ "$DISPLAY_TOOL" = "fbink" ] && FBINK_IMG=1
      return 0
    fi
  done
  FBINK=""
  return 1
}

# FBInk 能不能畫圖片（越獄附帶的 FBInk 可能是不支援圖片的精簡版）
# 預設用 Kindle 內建的 eips 顯示圖片；commute.conf 設 DISPLAY_TOOL="fbink" 才改用 FBInk
FBINK_IMG=0

# 全螢幕顯示（完整刷新，消除殘影）。FBInk 失敗就自動改用 Kindle 內建的 eips
show_full() {
  if [ -n "$FBINK" ] && [ "$FBINK_IMG" = "1" ]; then
    if "$FBINK" -q -c -f -g file="$1" 2>"$STATE_DIR/fbink.err"; then
      return 0
    fi
    FBINK_IMG=0
    log "FBInk 無法顯示圖片，改用 eips：$(head -c 160 "$STATE_DIR/fbink.err" | tr '\n' ' ')"
  fi
  eips -c >/dev/null 2>&1
  if ! eips -f -g "$1" >"$STATE_DIR/eips.out" 2>&1; then
    log "eips 顯示失敗：$(head -c 160 "$STATE_DIR/eips.out" | tr '\n' ' ')"
    return 1
  fi
  return 0
}

# 在指定像素位置貼上小圖
show_at() {
  if [ -n "$FBINK" ] && [ "$FBINK_IMG" = "1" ]; then
    "$FBINK" -q -g file="$1",x="$2",y="$3" 2>/dev/null && return 0
  fi
  eips -g "$1" -x "$2" -y "$3" >/dev/null 2>&1
}

# 在螢幕下方顯示一行狀態（不清除畫面）
show_status() {
  if [ -n "$FBINK" ]; then
    "$FBINK" -q -y -2 -m "$1" 2>/dev/null
  else
    eips 2 60 "$1" >/dev/null 2>&1
  fi
}

show_text() {
  if [ -n "$FBINK" ]; then
    "$FBINK" -q -c -f -m -M "$1" 2>/dev/null
  else
    eips -c >/dev/null 2>&1
    eips 2 30 "$1" >/dev/null 2>&1
  fi
}

# ───── 電源與 Wi-Fi ─────

battery_level() {
  _b=$(lipc-get-prop com.lab126.powerd battLevel 2>/dev/null | tr -dc '0-9')
  [ -z "$_b" ] && _b=$(gasgauge-info -c 2>/dev/null | tr -dc '0-9')
  echo "${_b:-0}"
}

is_charging() {
  [ "$(lipc-get-prop com.lab126.powerd isCharging 2>/dev/null | tr -dc '0-9')" = "1" ]
}

# 記錄網路狀態，方便從 log 判斷問題
log_net() {
  _ip=$(ifconfig wlan0 2>/dev/null | grep -o 'inet addr:[0-9.]*' | cut -d: -f2)
  _dns=$(grep -m 1 '^nameserver' /etc/resolv.conf 2>/dev/null | cut -d' ' -f2)
  _gw=$(route -n 2>/dev/null | awk '$1=="0.0.0.0"{print $2; exit}')
  log "網路狀態：cmState=$(lipc-get-prop com.lab126.wifid cmState 2>/dev/null | tr -d '\r\n ') IP=${_ip:-無} 閘道=${_gw:-無} DNS=${_dns:-無}"
}

# 確認真的能上網：要有 IP、預設路由，而且解析得到網址（最多再等 NET_WAIT 秒）
wait_internet() {
  _host=$(echo "$BASE_URL" | sed 's#^[a-z]*://##; s#/.*##')
  _i=0
  while [ $_i -lt $(( NET_WAIT / 2 )) ]; do
    if ifconfig wlan0 2>/dev/null | grep -q 'inet addr' \
       && route -n 2>/dev/null | grep -q '^0\.0\.0\.0'; then
      if ! command -v nslookup >/dev/null 2>&1 || nslookup "$_host" >/dev/null 2>&1; then
        return 0
      fi
    fi
    sleep 2
    _i=$((_i + 1))
  done
  log "已連上 Wi-Fi，但 ${NET_WAIT} 秒內仍無法確認能上網，照樣嘗試下載"
  log_net
  return 0
}

wifi_on() {
  lipc-set-prop com.lab126.cmd wirelessEnable 1 2>/dev/null
  _i=0
  while [ $_i -lt "$WIFI_WAIT" ]; do
    _st=$(lipc-get-prop com.lab126.wifid cmState 2>/dev/null | tr -d '\r\n ')
    if [ "$_st" = "CONNECTED" ]; then
      wait_internet
      return $?
    fi
    sleep 1
    _i=$((_i + 1))
  done
  log "Wi-Fi 連線逾時（cmState=$_st）"
  log_net
  return 1
}

wifi_off() {
  lipc-set-prop com.lab126.cmd wirelessEnable 0 2>/dev/null
}

# ───── 下載 ─────

# fetch <網址路徑> <存檔位置>
fetch() {
  _url="$BASE_URL/$1?t=$(now_epoch)"
  _k=""
  [ "$TLS_MODE" = "insecure" ] && _k="-k"
  curl -4 -sS -f -L $_k --connect-timeout 10 --max-time 30 --retry 1 --retry-delay 3 \
       -D "$STATE_DIR/headers.txt" -o "$2.part" "$_url" 2>"$STATE_DIR/curl.err"
  _rc=$?
  if [ $_rc -ne 0 ] && [ "$TLS_MODE" = "auto" ]; then
    case $_rc in
      35|51|58|60|77)
        log "HTTPS 憑證驗證失敗（curl $_rc），改用不驗證模式重試"
        curl -4 -sS -f -L -k --connect-timeout 10 --max-time 30 --retry 1 --retry-delay 3 \
             -D "$STATE_DIR/headers.txt" -o "$2.part" "$_url" 2>"$STATE_DIR/curl.err"
        _rc=$?
        ;;
    esac
  fi
  if [ $_rc -eq 0 ] && [ -s "$2.part" ]; then
    mv -f "$2.part" "$2"
    return 0
  fi
  rm -f "$2.part"
  log "下載失敗 $1（curl $_rc）：$(head -n 1 "$STATE_DIR/curl.err" 2>/dev/null)"
  return 1
}

# ───── 原生介面 ─────

stop_gui() {
  lipc-set-prop com.lab126.powerd preventScreenSaver 1 2>/dev/null
  if initctl status lab126_gui >/dev/null 2>&1; then
    initctl stop lab126_gui >/dev/null 2>&1
    echo lab126_gui > "$STATE_DIR/gui_job"
  elif initctl status framework >/dev/null 2>&1; then
    initctl stop framework >/dev/null 2>&1
    echo framework > "$STATE_DIR/gui_job"
  else
    /etc/init.d/framework stop >/dev/null 2>&1
    echo initd > "$STATE_DIR/gui_job"
  fi
  sleep 2
}

start_gui() {
  if [ -n "$FBINK" ]; then "$FBINK" -q -c -f 2>/dev/null; else eips -c >/dev/null 2>&1; fi
  wifi_on_quiet
  lipc-set-prop com.lab126.powerd preventScreenSaver 0 2>/dev/null
  _job=$(cat "$STATE_DIR/gui_job" 2>/dev/null)
  case "$_job" in
    lab126_gui) initctl start lab126_gui >/dev/null 2>&1 ;;
    framework) initctl start framework >/dev/null 2>&1 ;;
    initd) /etc/init.d/framework start >/dev/null 2>&1 ;;
    *)
      initctl start lab126_gui >/dev/null 2>&1 || initctl start framework >/dev/null 2>&1 \
        || /etc/init.d/framework start >/dev/null 2>&1
      ;;
  esac
  rm -f "$STATE_DIR/gui_job"
  # 等介面起來後，主動打開首頁並整頁刷新，避免只剩上方工作列、其他全白
  ( sleep 25
    lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home 2>/dev/null
    sleep 5
    lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home 2>/dev/null
  ) >/dev/null 2>&1 &
}

wifi_on_quiet() {
  lipc-set-prop com.lab126.cmd wirelessEnable 1 2>/dev/null
}

# ───── RTC 休眠 ─────

# 設定幾秒後由硬體時鐘喚醒；回傳 0 表示有找到可用的喚醒裝置
set_rtc_alarm() {
  _secs=$1
  if [ -w /sys/devices/platform/mxc_rtc.0/wakeup_enable ]; then
    echo "$_secs" > /sys/devices/platform/mxc_rtc.0/wakeup_enable 2>/dev/null && { RTC_METHOD=mxc; return 0; }
  fi
  for _r in rtc1 rtc0; do
    _w=/sys/class/rtc/$_r/wakealarm
    if [ -w "$_w" ]; then
      echo 0 > "$_w" 2>/dev/null
      if echo "+$_secs" > "$_w" 2>/dev/null && [ -n "$(cat "$_w" 2>/dev/null)" ]; then
        RTC_METHOD=$_r
        return 0
      fi
    fi
  done
  RTC_METHOD=none
  return 1
}

clear_rtc_alarm() {
  for _r in rtc1 rtc0; do { echo 0 > /sys/class/rtc/$_r/wakealarm; } 2>/dev/null; done
}

# 睡到指定 epoch。回傳 0 = 時間到了；回傳 2 = 被提早叫醒（使用者按了電源鍵）
sleep_until() {
  _target=$1
  while :; do
    [ -f "$STOP_FILE" ] && return 2
    _now=$(now_epoch)
    _left=$((_target - _now))
    [ "$_left" -le 5 ] && return 0

    if set_rtc_alarm "$_left"; then
      log "休眠 ${_left} 秒（$RTC_METHOD），電量 $(battery_level)%"
      sync
      echo mem > /sys/power/state 2>/dev/null
      _rc=$?
      _woke=$(now_epoch)
      clear_rtc_alarm
      if [ $_rc -ne 0 ] || [ $((_woke - _now)) -lt 3 ]; then
        # 進不了深度睡眠（例如接著 USB）：改用一般等待，每 60 秒檢查一次
        _chunk=$((_target - _woke)); [ $_chunk -gt 60 ] && _chunk=60
        [ $_chunk -gt 0 ] && sleep $_chunk
        continue
      fi
      if [ $((_target - _woke)) -gt 120 ]; then
        # 提早醒來：充電中就繼續睡，否則視為使用者按了電源鍵
        if is_charging; then
          log "提早醒來（充電中），繼續休眠"
          sleep 5
          continue
        fi
        log "提早醒來（電源鍵），結束看板模式"
        return 2
      fi
      return 0
    else
      log "找不到可用的 RTC 喚醒裝置，改用一般等待（會比較耗電）"
      _chunk=$_left; [ $_chunk -gt 60 ] && _chunk=60
      sleep $_chunk
    fi
  done
}

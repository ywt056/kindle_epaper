# 單車通勤天氣看板（Kindle Paperwhite 3）

每天傍晚自動產生「明天出門／回程會不會下雨」的天氣圖，讓舊的 Kindle Paperwhite 3（第 7 代）當電子紙看板。
**不需要家裡開著任何電腦**：圖片由 GitHub Actions 每天產生、放在 GitHub Pages，Kindle 每天 18:00 醒來下載一次，其餘時間深度睡眠。

<img src="docs/preview.png" width="360" alt="預覽">

- **判斷標準**：降雨機率 ≤30% 可騎、31–50% 帶雨衣、>50% 不騎（以中央氣象署鄉鎮預報為準，Open-Meteo 僅供參考）
- **資訊列**：日出日落、明早濕度、新店測站 AQI、Kindle 電量
- **容錯**：氣象署失敗會自動改用 Open-Meteo；兩者都失敗就不更新，Kindle 會在舊圖下方顯示「更新失敗」

```
GitHub Actions（每天 17:20、17:45）
  抓 氣象署 / Open-Meteo / 環境部 → 畫圖 → 部署到 GitHub Pages
                                              │
Kindle（每天 18:01 醒來）── 下載圖片 → 顯示 → 貼上電量 → 關 Wi-Fi → 睡到明天
```

---

## 一、雲端設定（GitHub，只要做一次）

### 1. 存入 API 金鑰

到 repo 的 **Settings → Secrets and variables → Actions → New repository secret**，新增兩個：

| Name | 內容 |
|---|---|
| `CWA_API_KEY` | 中央氣象署授權碼（`CWA-` 開頭） |
| `MOENV_API_KEY` | 環境部 API Key（沒有也能跑，只是不顯示 AQI） |

> 金鑰只存在 GitHub 的加密設定裡，不會出現在程式碼、網頁或執行紀錄中。

### 2. 開啟 GitHub Pages

**Settings → Pages → Build and deployment → Source** 選 **GitHub Actions**。

### 3. 手動跑第一次

**Actions → 每日產生單車天氣圖 → Run workflow**。約 1–2 分鐘後，打開

```
https://你的帳號.github.io/repo名稱/
```

看到天氣圖就成功了。之後每天會自動跑。

---

## 二、Kindle 設定

### 事前準備

1. Kindle 已用 **LanguageBreak** 越獄，並裝好 **hotfix、KUAL、MRPI**（教學：kindlemodding.org）
2. **關閉自動更新**，避免越獄被系統更新蓋掉
3. 建議安裝 **KOReader**：它附帶的 FBInk 顯示圖片比較穩定。沒有也可以，會改用 Kindle 內建的 `eips`
4. Kindle 已連上家裡的 Wi-Fi

### 安裝

1. 在 GitHub repo 頁面按 **Code → Download ZIP**，解壓縮
2. 用 USB 線把 Kindle 接上電腦，把 `kindle/extensions/commute-weather` 整個資料夾，複製到 Kindle 的 `extensions` 資料夾裡
3. 用記事本打開 Kindle 上的 `extensions/commute-weather/commute.conf`，把 `BASE_URL` 改成你的 GitHub Pages 網址
4. 退出 USB

### 第一次使用：依序測試

打開 **KUAL → 單車天氣看板**：

1. **測試：立即更新一次** → 應該會顯示天氣圖，30 秒後回到閱讀畫面
2. **測試：休眠 2 分鐘後自動喚醒** → 螢幕顯示天氣圖後 Kindle 會睡著，**不要碰它**，2 分鐘後會自己醒來並顯示「RTC test OK」，然後回到閱讀畫面
3. 兩個都成功後，選 **開始（每天自動更新）**

### 日常使用

- **想用 Kindle 看書**：按一下電源鍵，看板會自動結束、回到閱讀畫面（約 30–60 秒）
- **想恢復看板**：KUAL → 單車天氣看板 → 開始
- **充電**：看板模式下可以直接插充電器，設計上會繼續睡到下次更新（若插上後看板結束，再從 KUAL 開始即可）
- **電量**：畫面右下角會顯示。一天只醒來約 1 分鐘，充一次應該能用很久（實際要看電池老化程度）

---

## 三、修改設定

**雲端（`config.json`，在 GitHub 網頁上直接編輯即可）**

- `commuteTimes`：出門／回程時間
- `rainThresholds`：`ok`（可騎上限）、`caution`（帶雨衣上限）
- `location`：地點。換縣市時要一起改 `cwaDatasetId`（新北市是 `F-D0047-069`）
- `aqiStation`：環境部測站名稱
- 更新時間在 `.github/workflows/daily.yml` 的 `cron`（UTC 時間，台灣 = UTC+8）

**Kindle（`commute.conf`）**：`WAKE_TIME`（醒來時間，要比雲端產圖晚）、`FRONTLIGHT`（前光）。

---

## 四、疑難排解

Kindle 的紀錄檔在 `extensions/commute-weather/log.txt`（USB 連電腦就能打開）。

| 紀錄裡看到 | 原因與處理 |
|---|---|
| `BASE_URL 還沒設定` | 編輯 `commute.conf` |
| `Wi-Fi 連線逾時` | 確認 Kindle 記得家裡 Wi-Fi，或路由器離太遠 |
| `HTTPS 憑證驗證失敗…改用不驗證模式` | 舊 Kindle 的憑證庫太舊，已自動處理（只影響天氣圖片下載） |
| `雲端圖片日期 …，但需要 …` | GitHub 今天的排程沒跑或失敗，到 Actions 頁面看錯誤訊息 |
| `找不到可用的 RTC 喚醒裝置` | 這台 Kindle 無法定時喚醒，會改用一般等待（很耗電），請回報 |
| 每次一睡就馬上醒來 | 可能接著 USB 或電腦，拔掉再試 |

**注意**：Kindle 端的腳本（RTC 喚醒、介面停止／恢復）是依 PW3 的系統寫的，但還沒在實機上驗證過，所以請先跑上面兩個測試。

---

## 開發

```sh
npm install
npm test                 # 用模擬資料跑 4 種情境（正常、氣象署失敗、AQI 失敗、全部失敗）
CWA_API_KEY=… node src/build.mjs   # 用真實資料產圖到 public/
```

天氣圖示與部分版面改寫自 [reink-weather](https://github.com/thomson1973/reink-weather)（MIT License）。

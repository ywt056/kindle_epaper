// 產生 Kindle 看板圖片，輸出到 public/（由 GitHub Actions 部署到 GitHub Pages）
// 用法：node src/build.mjs
//   環境變數：CWA_API_KEY（必要）、MOENV_API_KEY（選用，沒有就不顯示 AQI）
//   測試用：FIXTURE_DIR=test/fixtures NOW=2026-12-15T18:00:00+08:00

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { PNG } from 'pngjs';
import {
  cwaDaySummary,
  cwaSlot,
  fetchAqi,
  fetchCwa,
  fetchOpenMeteo,
  omDaySummary,
  omSlot,
  omSun,
  parseAqi,
  parseCwaTownship,
  taipeiDate,
  taipeiParts,
  tomorrowParts,
} from './data.mjs';
import {
  BATTERY_BOX,
  NOTICE_BOX,
  renderBatterySvg,
  renderCommuteSvg,
  renderNoticeSvg,
} from './render.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const config = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
const OUT = resolve(ROOT, process.env.OUT_DIR ?? 'public');
const FIXTURES = process.env.FIXTURE_DIR ? resolve(ROOT, process.env.FIXTURE_DIR) : null;
const WEEKDAYS = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
const pad = (n) => String(n).padStart(2, '0');

function fontOptions() {
  const candidates = (process.env.FONT_FILES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .concat([
      '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
      '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
      '/usr/share/fonts/opentype/noto/NotoSansCJK-Medium.ttc',
    ])
    .filter((f) => existsSync(f));
  if (candidates.length === 0) throw new Error('找不到中文字型（請安裝 fonts-noto-cjk）');
  return { loadSystemFonts: false, defaultFontFamily: 'Noto Sans CJK TC', fontFiles: candidates };
}

/** SVG → 8-bit 灰階 PNG（Kindle eips／FBInk 都能直接顯示） */
function svgToGrayPng(svg, font) {
  const img = new Resvg(svg, { background: '#FFFFFF', font }).render();
  const { width, height, pixels } = img;
  const png = new PNG({ width, height, colorType: 0, inputColorType: 0, inputHasAlpha: false, bitDepth: 8 });
  const gray = Buffer.alloc(width * height);
  for (let i = 0, j = 0; j < gray.length; i += 4, j += 1) {
    const a = pixels[i + 3] / 255;
    const lum = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    gray[j] = Math.round(lum * a + 255 * (1 - a));
  }
  png.data = gray;
  return PNG.sync.write(png, { colorType: 0, inputColorType: 0, inputHasAlpha: false });
}

async function loadOrFetch(name, fetcher) {
  if (FIXTURES) {
    const f = join(FIXTURES, `${name}.json`);
    if (!existsSync(f)) throw new Error(`測試資料 ${name}.json 不存在（模擬失敗）`);
    return JSON.parse(readFileSync(f, 'utf8'));
  }
  return fetcher();
}

async function main() {
  const now = process.env.NOW ? new Date(process.env.NOW) : new Date();
  const t = tomorrowParts(now);
  const g = taipeiParts(now);
  const loc = config.location;
  const notes = [];
  const sources = [];

  const cwaKey = (process.env.CWA_API_KEY ?? '').trim();
  const moenvKey = (process.env.MOENV_API_KEY ?? '').trim();

  const [cwaRes, omRes, aqiRes] = await Promise.allSettled([
    FIXTURES || cwaKey
      ? loadOrFetch('cwa', () => fetchCwa({ apiKey: cwaKey, datasetId: loc.cwaDatasetId, township: loc.township }))
      : Promise.reject(new Error('沒有設定 CWA_API_KEY')),
    loadOrFetch('open-meteo', () => fetchOpenMeteo({ lat: loc.lat, lon: loc.lon })),
    FIXTURES || moenvKey
      ? loadOrFetch('aqi', () => fetchAqi({ apiKey: moenvKey, station: config.aqiStation })).then((j) =>
          FIXTURES ? parseAqi(j, config.aqiStation) : j,
        )
      : Promise.reject(new Error('沒有設定 MOENV_API_KEY')),
  ]);

  let cwa = null;
  if (cwaRes.status === 'fulfilled') {
    try {
      cwa = parseCwaTownship(cwaRes.value, loc.township);
    } catch (e) {
      console.warn(`[警告] 氣象署資料解析失敗：${e.message}`);
    }
  } else {
    console.warn(`[警告] ${cwaRes.reason?.message ?? cwaRes.reason}`);
  }
  const om = omRes.status === 'fulfilled' ? omRes.value : null;
  if (!om) console.warn(`[警告] ${omRes.reason?.message ?? omRes.reason}`);

  if (!cwa && !om) {
    throw new Error('氣象署和 Open-Meteo 都抓不到資料，這次不更新（保留上一張圖）');
  }

  const slots = config.commuteTimes.map(({ label, time }) => {
    const [hh, mm] = time.split(':').map(Number);
    const target = taipeiDate(t.y, t.m, t.d, hh, mm);
    const fromCwa = cwa ? cwaSlot(cwa, target) : null;
    const fromOm = om ? omSlot(om, t.y, t.m, t.d, hh) : null;
    const base = fromCwa ?? fromOm ?? {};
    return {
      label,
      time,
      ...base,
      altRainProbability: fromCwa && fromOm?.rainProbability != null ? fromOm.rainProbability : undefined,
    };
  });
  if (cwa) sources.push('CWA');
  if (om) sources.push('Open-Meteo');
  if (!cwa) notes.push('氣象署資料失敗，改用 Open-Meteo');

  const dayStart = taipeiDate(t.y, t.m, t.d, 6, 0);
  const dayEnd = taipeiDate(t.y, t.m, t.d, 18, 0);
  let day = cwa ? cwaDaySummary(cwa, dayStart, dayEnd) : {};
  if (day.minC === undefined && om) day = omDaySummary(om, t.y, t.m, t.d, 6, 18);

  const sun = om ? omSun(om, t.y, t.m, t.d) : {};

  let aqi;
  let aqiTime = '';
  if (aqiRes.status === 'fulfilled' && aqiRes.value) {
    aqi = aqiRes.value.aqi;
    const m = /(\d{2}):(\d{2})/.exec(aqiRes.value.publishTime ?? '');
    aqiTime = m ? ` ${m[1]}:${m[2]}` : '';
    sources.push('環境部');
  } else {
    console.warn(`[警告] AQI：${aqiRes.reason?.message ?? '查無測站資料'}`);
  }

  const morning = slots[0];
  const data = {
    locationLabel: `${loc.county}${loc.township}`,
    targetDateLabel: `${t.m}月${t.d}日 ${WEEKDAYS[t.dow]}`,
    generatedLabel: `${g.m}/${g.d} ${pad(g.hh)}:${pad(g.mm)}`,
    slots,
    dayMinC: day.minC,
    dayMaxC: day.maxC,
    dayMaxRain: day.maxRain,
    sunrise: sun.sunrise,
    sunset: sun.sunset,
    humidityPercent: morning?.humidity,
    humidityLabelText: `濕度・明早 ${morning?.time ?? ''}`,
    aqi,
    aqiLabelText: `AQI・${config.aqiStation}${aqiTime}`,
    nextUpdateLabel: `明天 ${config.kindleWakeTime}`,
    sourcesLabel: sources.join(' / '),
    notes,
  };

  const font = fontOptions();
  const thresholds = config.rainThresholds;
  mkdirSync(join(OUT, 'battery'), { recursive: true });

  writeFileSync(join(OUT, 'weather.png'), svgToGrayPng(renderCommuteSvg(data, { thresholds }), font));
  for (let lv = 0; lv <= 100; lv += 5) {
    writeFileSync(join(OUT, 'battery', `${lv}.png`), svgToGrayPng(renderBatterySvg(lv), font));
  }
  writeFileSync(join(OUT, 'notice.png'), svgToGrayPng(renderNoticeSvg(), font));

  // Kindle 用的小設定檔（純文字，shell 好讀）
  const targetDate = `${t.y}-${pad(t.m)}-${pad(t.d)}`;
  writeFileSync(join(OUT, 'status.txt'), `${targetDate}\n`);
  writeFileSync(
    join(OUT, 'layout.txt'),
    `BATTERY_X=${BATTERY_BOX.x}\nBATTERY_Y=${BATTERY_BOX.y}\nNOTICE_X=${NOTICE_BOX.x}\nNOTICE_Y=${NOTICE_BOX.y}\n`,
  );
  writeFileSync(join(OUT, 'data.json'), JSON.stringify({ generatedAt: now.toISOString(), targetDate, ...data }, null, 2));
  writeFileSync(
    join(OUT, 'index.html'),
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>單車通勤天氣</title><body style="margin:0;background:#888;text-align:center"><img src="weather.png?${Date.now()}" style="max-width:100%;height:auto;box-shadow:0 0 12px #0006"></body>`,
  );

  const summary = slots.map((s) => `${s.label} ${s.time} 降雨 ${s.rainProbability ?? '--'}%`).join('，');
  console.log(`完成：${targetDate}｜${summary}${notes.length ? `｜${notes.join('；')}` : ''}`);
}

main().catch((err) => {
  console.error(`[錯誤] ${err.message}`);
  process.exit(1);
});

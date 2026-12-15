// 抓取並整理天氣資料：中央氣象署（主要）、Open-Meteo（日出日落、備援）、環境部（AQI）
// API key 只從環境變數讀取，不寫進程式碼或輸出。

const CWA_BASE = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore';
const OPEN_METEO = 'https://api.open-meteo.com/v1/forecast';
const MOENV_AQI = 'https://data.moenv.gov.tw/api/v2/aqx_p_432';

const TPE_OFFSET_MS = 8 * 3600 * 1000;

/** 取得台北時間的日期部件 */
export function taipeiParts(date) {
  const d = new Date(date.getTime() + TPE_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
    dow: d.getUTCDay(),
  };
}

const pad = (n) => String(n).padStart(2, '0');

/** 指定台北日期 + 時:分 的 Date（UTC epoch） */
export function taipeiDate(y, m, d, hh = 0, mm = 0) {
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - TPE_OFFSET_MS);
}

/** 明天（台北時間）的年月日 */
export function tomorrowParts(now) {
  const p = taipeiParts(now);
  const t = taipeiDate(p.y, p.m, p.d + 1, 12, 0);
  return taipeiParts(t);
}

async function fetchJson(url, { headers = {}, label, timeoutMs = 20_000, redact = [] } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    if (!res.ok) {
      throw new Error(`${label} HTTP ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    let msg = err instanceof Error ? err.message : String(err);
    for (const s of redact) if (s) msg = msg.replaceAll(s, '[REDACTED]');
    throw new Error(`${label} 失敗：${msg}`);
  } finally {
    clearTimeout(timer);
  }
}

// ───────── 中央氣象署 F-D0047（鄉鎮 3 天逐 3 小時） ─────────

/** CWA 天氣現象代碼 → 圖示類別（對應 reink-weather 的分類） */
export function mapCwaCode(code, text = '') {
  const n = Number.parseInt(String(code ?? '').trim(), 10);
  if (!Number.isInteger(n) || n <= 0) return 'unknown';
  if (n === 1) return 'clear';
  if ([2, 3, 4].includes(n)) return 'partly_cloudy';
  if ([5, 6, 7].includes(n)) return 'cloudy';
  if ([15, 16, 17, 18, 22, 33, 34, 35, 36, 37, 40, 41].includes(n)) return 'thunderstorm';
  if ([8, 9, 10, 11, 12, 13, 14, 19, 20, 21, 23, 29, 30, 31, 32, 38, 39].includes(n)) {
    return /(豪雨|大雨|暴雨)/.test(text) ? 'heavy_rain' : 'rain';
  }
  if ([24, 25, 26, 27, 28].includes(n)) return 'fog';
  return 'unknown';
}

function elementMap(location) {
  const map = new Map();
  for (const el of location.WeatherElement ?? []) map.set(el.ElementName, el.Time ?? []);
  return map;
}

/** 以「時間點」記錄的元素（溫度、濕度、風…）：取不晚於 target 的最近一筆 */
function pointAt(times, target, key) {
  let best = null;
  for (const t of times) {
    const at = Date.parse(t.DataTime);
    if (Number.isNaN(at) || at > target.getTime()) continue;
    if (!best || at > best.at) best = { at, v: t.ElementValue?.[0] };
  }
  if (!best) {
    // 若都晚於目標（理論上不會），退而取最早一筆
    const first = times[0];
    best = first ? { v: first.ElementValue?.[0] } : null;
  }
  const raw = best?.v?.[key];
  return raw;
}

/** 以「時段」記錄的元素（降雨機率、天氣現象）：取涵蓋 target 的時段 */
function rangeAt(times, target) {
  const ms = target.getTime();
  for (const t of times) {
    const s = Date.parse(t.StartTime);
    const e = Date.parse(t.EndTime);
    if (s <= ms && ms < e) return t;
  }
  return null;
}

function num(raw) {
  const n = Number(String(raw ?? '').trim());
  return Number.isFinite(n) ? n : undefined;
}

export function parseCwaTownship(json, township) {
  const locs = json?.records?.Locations?.[0]?.Location ?? [];
  const loc = locs.find((l) => l.LocationName === township) ?? locs[0];
  if (!loc) throw new Error(`CWA 回應中找不到「${township}」`);
  return elementMap(loc);
}

export function cwaSlot(elements, target) {
  const pop = rangeAt(elements.get('3小時降雨機率') ?? [], target);
  const wx = rangeAt(elements.get('天氣現象') ?? [], target);
  const popVal = num(pop?.ElementValue?.[0]?.ProbabilityOfPrecipitation);
  if (popVal === undefined) return null;
  const weatherText = wx?.ElementValue?.[0]?.Weather ?? '';
  return {
    rainProbability: popVal,
    weatherText,
    condition: mapCwaCode(wx?.ElementValue?.[0]?.WeatherCode, weatherText),
    tempC: num(pointAt(elements.get('溫度') ?? [], target, 'Temperature')),
    apparentC: num(pointAt(elements.get('體感溫度') ?? [], target, 'ApparentTemperature')),
    humidity: num(pointAt(elements.get('相對濕度') ?? [], target, 'RelativeHumidity')),
    windSpeedMs: num(pointAt(elements.get('風速') ?? [], target, 'WindSpeed')),
    windDirection: shortWindDir(pointAt(elements.get('風向') ?? [], target, 'WindDirection')),
  };
}

/** 「偏東風」「東北風」→「東」「東北」 */
function shortWindDir(raw) {
  if (!raw) return undefined;
  return String(raw).replace(/^偏/, '').replace(/風$/, '') || undefined;
}

/** 明天指定時段的溫度範圍與最高降雨機率 */
export function cwaDaySummary(elements, startDate, endDate) {
  const s = startDate.getTime();
  const e = endDate.getTime();
  const temps = (elements.get('溫度') ?? [])
    .filter((t) => {
      const at = Date.parse(t.DataTime);
      return at >= s && at <= e;
    })
    .map((t) => num(t.ElementValue?.[0]?.Temperature))
    .filter((v) => v !== undefined);
  const pops = (elements.get('3小時降雨機率') ?? [])
    .filter((t) => Date.parse(t.EndTime) > s && Date.parse(t.StartTime) < e)
    .map((t) => num(t.ElementValue?.[0]?.ProbabilityOfPrecipitation))
    .filter((v) => v !== undefined);
  return {
    minC: temps.length ? Math.min(...temps) : undefined,
    maxC: temps.length ? Math.max(...temps) : undefined,
    maxRain: pops.length ? Math.max(...pops) : undefined,
  };
}

export async function fetchCwa({ apiKey, datasetId, township }) {
  const url = new URL(`${CWA_BASE}/${datasetId}`);
  url.searchParams.set('format', 'JSON');
  url.searchParams.set('LocationName', township);
  // 金鑰放在 Header，不出現在網址或紀錄裡
  return fetchJson(url, { headers: { Authorization: apiKey }, label: '中央氣象署', redact: [apiKey] });
}

// ───────── Open-Meteo（日出日落、備援） ─────────

/** WMO weather code → 圖示類別與中文 */
export function mapWmo(code) {
  const c = Number(code);
  if (c === 0) return ['clear', '晴'];
  if (c === 1 || c === 2) return ['partly_cloudy', '晴時多雲'];
  if (c === 3) return ['cloudy', '陰'];
  if (c === 45 || c === 48) return ['fog', '霧'];
  if ([51, 53, 55, 56, 57, 61, 80].includes(c)) return ['rain', '短暫雨'];
  if ([63, 81].includes(c)) return ['rain', '雨'];
  if ([65, 66, 67, 82].includes(c)) return ['heavy_rain', '大雨'];
  if ([95, 96, 99].includes(c)) return ['thunderstorm', '雷雨'];
  return ['unknown', '—'];
}

export async function fetchOpenMeteo({ lat, lon }) {
  const url = new URL(OPEN_METEO);
  url.searchParams.set('latitude', String(lat));
  url.searchParams.set('longitude', String(lon));
  url.searchParams.set('timezone', 'Asia/Taipei');
  url.searchParams.set('forecast_days', '3');
  url.searchParams.set('wind_speed_unit', 'ms');
  url.searchParams.set(
    'hourly',
    'temperature_2m,apparent_temperature,relative_humidity_2m,precipitation_probability,weather_code,wind_speed_10m,wind_direction_10m',
  );
  url.searchParams.set('daily', 'sunrise,sunset');
  return fetchJson(url, { label: 'Open-Meteo' });
}

function degToDir(deg) {
  if (deg === undefined || deg === null) return undefined;
  const dirs = ['北', '東北', '東', '東南', '南', '西南', '西', '西北'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** Open-Meteo 時間字串為台北當地時間 "2026-12-16T06:00" */
function omKey(y, m, d, hh) {
  return `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:00`;
}

export function omSlot(om, y, m, d, hh) {
  const h = om?.hourly;
  if (!h?.time) return null;
  const i = h.time.indexOf(omKey(y, m, d, hh));
  if (i < 0) return null;
  const [condition, weatherText] = mapWmo(h.weather_code?.[i]);
  return {
    rainProbability: h.precipitation_probability?.[i] ?? undefined,
    weatherText,
    condition,
    tempC: h.temperature_2m?.[i],
    apparentC: h.apparent_temperature?.[i],
    humidity: h.relative_humidity_2m?.[i],
    windSpeedMs: h.wind_speed_10m?.[i],
    windDirection: degToDir(h.wind_direction_10m?.[i]),
  };
}

export function omSun(om, y, m, d) {
  const dl = om?.daily;
  if (!dl?.time) return {};
  const i = dl.time.indexOf(`${y}-${pad(m)}-${pad(d)}`);
  if (i < 0) return {};
  const hm = (s) => (typeof s === 'string' && s.includes('T') ? s.split('T')[1].slice(0, 5) : undefined);
  return { sunrise: hm(dl.sunrise?.[i]), sunset: hm(dl.sunset?.[i]) };
}

export function omDaySummary(om, y, m, d, fromH, toH) {
  const h = om?.hourly;
  if (!h?.time) return {};
  const temps = [];
  const pops = [];
  for (let hh = fromH; hh <= toH; hh += 1) {
    const i = h.time.indexOf(omKey(y, m, d, hh));
    if (i < 0) continue;
    if (h.temperature_2m?.[i] !== undefined) temps.push(h.temperature_2m[i]);
    if (h.precipitation_probability?.[i] !== undefined && h.precipitation_probability[i] !== null)
      pops.push(h.precipitation_probability[i]);
  }
  return {
    minC: temps.length ? Math.min(...temps) : undefined,
    maxC: temps.length ? Math.max(...temps) : undefined,
    maxRain: pops.length ? Math.max(...pops) : undefined,
  };
}

// ───────── 環境部 AQI（測站即時值） ─────────

export async function fetchAqi({ apiKey, station }) {
  const url = new URL(MOENV_AQI);
  url.searchParams.set('api_key', apiKey);
  url.searchParams.set('format', 'JSON');
  url.searchParams.set('limit', '5');
  url.searchParams.set('filters', `sitename,EQ,${station}`);
  const json = await fetchJson(url, { label: '環境部 AQI', redact: [apiKey, encodeURIComponent(apiKey)] });
  return parseAqi(json, station);
}

export function parseAqi(json, station) {
  const records = Array.isArray(json) ? json : (json?.records ?? []);
  const rec = records.find((r) => (r.sitename ?? r.SiteName) === station) ?? records[0];
  if (!rec) return null;
  const aqi = num(rec.aqi ?? rec.AQI);
  if (aqi === undefined) return null;
  return { aqi, publishTime: rec.publishtime ?? rec.PublishTime };
}

// 單車通勤天氣看板：Kindle Paperwhite 3（1072×1448 直式）SVG 版面
// 版面元件與天氣圖示改寫自 reink-weather（MIT License, © thomson1973）

import { renderDropletIcon, renderWeatherIcon } from './icons.mjs';

export const WIDTH = 1072;
export const HEIGHT = 1448;

/** 電量區塊：主圖留白，由 Kindle 在本地把 battery/NN.png 貼在這個位置 */
export const BATTERY_BOX = { x: 790, y: 1182, w: 224, h: 64 };
/** 更新失敗提示：Kindle 抓圖失敗時貼在頁尾 */
export const NOTICE_BOX = { x: 0, y: 1372, w: WIDTH, h: 76 };

export const DEFAULT_THRESHOLDS = { ok: 30, caution: 50 };

export function escapeXml(v) {
  return String(v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function verdictOf(p, t) {
  if (p === undefined) return 'unknown';
  if (p <= t.ok) return 'ok';
  if (p <= t.caution) return 'caution';
  return 'bad';
}

function aqiLabel(aqi) {
  if (aqi <= 50) return '良好';
  if (aqi <= 100) return '普通';
  if (aqi <= 150) return '敏感族群不健康';
  if (aqi <= 200) return '不健康';
  if (aqi <= 300) return '非常不健康';
  return '危害';
}

function humidityLabel(h) {
  if (h >= 85) return '非常潮濕';
  if (h >= 70) return '偏潮濕';
  if (h >= 40) return '舒適';
  return '偏乾燥';
}

function beaufort(ms) {
  const limits = [0.3, 1.6, 3.4, 5.5, 8.0, 10.8, 13.9, 17.2, 20.8, 24.5, 28.5, 32.7];
  const i = limits.findIndex((v) => ms < v);
  return i === -1 ? 12 : i;
}

const toMin = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

function headline(slots, verdicts) {
  if (verdicts.includes('unknown')) {
    return { title: '預報資料不完整', detail: '請參考下方數值自行判斷', overall: 'caution' };
  }
  const overall = verdicts.includes('bad') ? 'bad' : verdicts.includes('caution') ? 'caution' : 'ok';
  if (overall === 'ok') return { title: '明天適合騎車', detail: '出門與回程都不太會下雨', overall };
  const flagged = slots
    .filter((_, i) => verdicts[i] !== 'ok')
    .map((s) => `${s.label} ${s.time}`)
    .join('、');
  if (overall === 'caution') return { title: '可以騎，但記得帶雨衣', detail: `${flagged} 有機會下雨`, overall };
  return { title: '明天不建議騎車', detail: `${flagged} 降雨機率超過 50%`, overall };
}

/**
 * @param {object} data
 *  locationLabel, targetDateLabel, generatedLabel, slots[2], dayMinC, dayMaxC, dayMaxRain,
 *  sunrise, sunset, humidityPercent, humidityLabelText, aqi, aqiLabelText, nextUpdateLabel,
 *  sourcesLabel, notes[]
 */
export function renderCommuteSvg(data, { fontFamily = 'Noto Sans CJK TC', thresholds = DEFAULT_THRESHOLDS } = {}) {
  const W = WIDTH;
  const H = HEIGHT;
  const M = 48;
  const CW = W - M * 2;
  const p = [];
  const text = (x, y, s, size, weight = 700, fill = '#000000', anchor = 'start') =>
    `<text x="${x}" y="${y}" text-anchor="${anchor}" font-family="${fontFamily}" font-size="${size}" font-weight="${weight}" fill="${fill}">${escapeXml(s)}</text>`;

  p.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="#FFFFFF"/>`);

  // Header
  p.push(text(M, 84, data.locationLabel, 52));
  p.push(text(W - M, 62, `明天 ${data.targetDateLabel}`, 30, 700, '#000000', 'end'));
  p.push(text(W - M, 98, `單車通勤預報・更新 ${data.generatedLabel}`, 21, 500, '#555555', 'end'));
  p.push(`<line x1="${M}" y1="122" x2="${W - M}" y2="122" stroke="#000000" stroke-width="4"/>`);

  // Verdict banner
  const verdicts = data.slots.map((s) => verdictOf(s.rainProbability, thresholds));
  const head = headline(data.slots, verdicts);
  const dark = head.overall !== 'ok';
  const by = 146;
  const bh = 150;
  p.push(
    `<rect x="${M}" y="${by}" width="${CW}" height="${bh}" rx="22" fill="${dark ? '#000000' : '#FFFFFF'}" stroke="#000000" stroke-width="4"/>`,
  );
  const fg = dark ? '#FFFFFF' : '#000000';
  const cx = M + 82;
  const cy = by + bh / 2;
  p.push(`<circle cx="${cx}" cy="${cy}" r="46" fill="none" stroke="${fg}" stroke-width="7"/>`);
  if (head.overall === 'ok') {
    p.push(
      `<path d="M${cx - 22} ${cy + 2} L${cx - 6} ${cy + 18} L${cx + 24} ${cy - 16}" fill="none" stroke="${fg}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  } else if (head.overall === 'caution') {
    p.push(`<line x1="${cx}" y1="${cy - 24}" x2="${cx}" y2="${cy + 8}" stroke="${fg}" stroke-width="8" stroke-linecap="round"/>`);
    p.push(`<circle cx="${cx}" cy="${cy + 24}" r="5.5" fill="${fg}"/>`);
  } else {
    p.push(
      `<path d="M${cx - 18} ${cy - 18} L${cx + 18} ${cy + 18} M${cx + 18} ${cy - 18} L${cx - 18} ${cy + 18}" stroke="${fg}" stroke-width="8" stroke-linecap="round"/>`,
    );
  }
  p.push(text(M + 156, by + 70, head.title, 50, 700, fg));
  p.push(text(M + 158, by + 116, head.detail, 26, 500, fg));

  // Commute cards
  const cy0 = 326;
  const gap = 24;
  const cardW = (CW - gap) / 2;
  const cardH = 680;
  data.slots.slice(0, 2).forEach((s, i) => {
    const x = M + i * (cardW + gap);
    const v = verdicts[i];
    const mid = x + cardW / 2;
    p.push(
      `<rect x="${x}" y="${cy0}" width="${cardW}" height="${cardH}" rx="22" fill="#FFFFFF" stroke="#000000" stroke-width="${v === 'ok' ? 3 : 5}"/>`,
    );
    p.push(
      `<path d="M${x} ${cy0 + 22} A22 22 0 0 1 ${x + 22} ${cy0} L${x + cardW - 22} ${cy0} A22 22 0 0 1 ${x + cardW} ${cy0 + 22} L${x + cardW} ${cy0 + 96} L${x} ${cy0 + 96} Z" fill="${v === 'bad' ? '#000000' : '#EDEDED'}"/>`,
    );
    p.push(`<line x1="${x}" y1="${cy0 + 96}" x2="${x + cardW}" y2="${cy0 + 96}" stroke="#000000" stroke-width="2.5"/>`);
    p.push(text(mid, cy0 + 66, `${s.label}  ${s.time}`, 40, 700, v === 'bad' ? '#FFFFFF' : '#000000', 'middle'));

    p.push(renderWeatherIcon(s.condition ?? 'unknown', { x: mid - 75, y: cy0 + 122, size: 150 }));
    p.push(text(mid, cy0 + 322, s.weatherText || '—', 32, 700, '#000000', 'middle'));

    const pop = s.rainProbability;
    p.push(renderDropletIcon(mid - 112, cy0 + 360, 50, '#000000'));
    p.push(text(mid + 30, cy0 + 406, pop === undefined ? '--' : `${Math.round(pop)}%`, 72, 700, '#000000', 'middle'));
    const barX = x + 36;
    const barW = cardW - 72;
    const bp = Math.max(0, Math.min(100, pop ?? 0));
    p.push(`<rect x="${barX}" y="${cy0 + 434}" width="${barW}" height="20" rx="10" fill="#E2E2E2" stroke="#444444" stroke-width="1.5"/>`);
    if (bp > 0) {
      p.push(
        `<rect x="${barX}" y="${cy0 + 434}" width="${Math.max(14, Math.round((barW * bp) / 100))}" height="20" rx="10" fill="${bp > thresholds.ok ? '#000000' : '#666666'}"/>`,
      );
    }
    for (const th of [thresholds.ok, thresholds.caution]) {
      const tx = barX + (barW * th) / 100;
      p.push(`<line x1="${tx}" y1="${cy0 + 428}" x2="${tx}" y2="${cy0 + 460}" stroke="#000000" stroke-width="2.5"/>`);
    }
    if (s.altRainProbability !== undefined) {
      p.push(text(mid, cy0 + 488, `Open-Meteo 參考 ${Math.round(s.altRainProbability)}%`, 20, 500, '#555555', 'middle'));
    }

    p.push(`<line x1="${x + 28}" y1="${cy0 + 512}" x2="${x + cardW - 28}" y2="${cy0 + 512}" stroke="#CCCCCC" stroke-width="2"/>`);
    const colL = x + cardW * 0.27;
    const colR = x + cardW * 0.73;
    p.push(text(colL, cy0 + 556, '氣溫', 22, 700, '#555555', 'middle'));
    p.push(text(colL, cy0 + 614, s.tempC === undefined ? '--' : `${Math.round(s.tempC)}°`, 46, 700, '#000000', 'middle'));
    if (s.apparentC !== undefined) {
      p.push(text(colL, cy0 + 652, `體感 ${Math.round(s.apparentC)}°`, 22, 500, '#333333', 'middle'));
    }
    p.push(text(colR, cy0 + 556, '風', 22, 700, '#555555', 'middle'));
    if (s.windSpeedMs !== undefined) {
      p.push(text(colR, cy0 + 614, `${beaufort(s.windSpeedMs)} 級`, 46, 700, '#000000', 'middle'));
      p.push(
        text(colR, cy0 + 652, `${s.windDirection ? `${s.windDirection} ` : ''}${Number(s.windSpeedMs).toFixed(1)} m/s`, 22, 500, '#333333', 'middle'),
      );
    } else {
      p.push(text(colR, cy0 + 614, '--', 46, 700, '#000000', 'middle'));
    }
  });

  // 全天概況
  const dy = 1062;
  p.push(text(M, dy, '明天白天', 26, 700));
  const range =
    data.dayMinC !== undefined && data.dayMaxC !== undefined
      ? `${Math.round(data.dayMinC)}–${Math.round(data.dayMaxC)}°C`
      : '--°C';
  const rain = data.dayMaxRain !== undefined ? `最高降雨 ${Math.round(data.dayMaxRain)}%` : '';
  p.push(text(M + 132, dy, `${range}${rain ? ` ・ ${rain}` : ''}`, 26, 500, '#222222'));
  const morning = data.slots[0];
  if (morning && data.sunrise && toMin(morning.time) < toMin(data.sunrise)) {
    p.push(text(W - M, dy, '出門時天還沒亮，記得開車燈', 24, 700, '#000000', 'end'));
  }

  // Info panel
  const iy = 1100;
  const ih = 236;
  const cellW = CW / 4;
  p.push(`<rect x="${M}" y="${iy}" width="${CW}" height="${ih}" rx="18" fill="#FFFFFF" stroke="#000000" stroke-width="2.5"/>`);
  for (let i = 1; i < 4; i += 1) {
    const lx = M + cellW * i;
    p.push(`<line x1="${lx}" y1="${iy + 26}" x2="${lx}" y2="${iy + ih - 26}" stroke="#BBBBBB" stroke-width="2"/>`);
  }
  const cmid = (i) => M + cellW * i + cellW / 2;
  const label = (i, s) => text(cmid(i), iy + 56, s, 22, 700, '#555555', 'middle');

  p.push(label(0, '日出 ／ 日落'));
  p.push(text(cmid(0), iy + 126, `↑ ${data.sunrise ?? '--:--'}`, 34, 700, '#000000', 'middle'));
  p.push(text(cmid(0), iy + 184, `↓ ${data.sunset ?? '--:--'}`, 34, 700, '#000000', 'middle'));

  p.push(label(1, data.humidityLabelText ?? '相對濕度'));
  if (data.humidityPercent !== undefined) {
    p.push(text(cmid(1), iy + 140, `${Math.round(data.humidityPercent)}%`, 52, 700, '#000000', 'middle'));
    p.push(text(cmid(1), iy + 192, humidityLabel(data.humidityPercent), 22, 500, '#333333', 'middle'));
  } else {
    p.push(text(cmid(1), iy + 140, '--', 52, 700, '#000000', 'middle'));
  }

  p.push(label(2, data.aqiLabelText ?? 'AQI'));
  if (data.aqi !== undefined) {
    p.push(text(cmid(2), iy + 140, String(Math.round(data.aqi)), 52, 700, '#000000', 'middle'));
    const tag = aqiLabel(data.aqi);
    const bad = data.aqi > 100;
    const tw = Math.max(80, tag.length * 22 + 30);
    p.push(
      `<rect x="${cmid(2) - tw / 2}" y="${iy + 166}" width="${tw}" height="36" rx="18" fill="${bad ? '#000000' : '#FFFFFF'}" stroke="#000000" stroke-width="2"/>`,
    );
    p.push(text(cmid(2), iy + 192, tag, 21, 700, bad ? '#FFFFFF' : '#000000', 'middle'));
  } else {
    p.push(text(cmid(2), iy + 140, '--', 52, 700, '#000000', 'middle'));
  }

  // 電量格：只畫標題與「下次更新」，數值由 Kindle 本地貼上 BATTERY_BOX
  p.push(label(3, 'Kindle 電量'));
  if (data.nextUpdateLabel) {
    p.push(text(cmid(3), iy + 214, `下次 ${data.nextUpdateLabel}`, 21, 500, '#333333', 'middle'));
  }

  // Footer
  const notes = (data.notes ?? []).join('・');
  p.push(
    text(M, H - 40, `來源：${data.sourcesLabel}・≤${thresholds.ok}% 可騎、${thresholds.ok + 1}–${thresholds.caution}% 帶雨衣、>${thresholds.caution}% 不騎`, 19, 500, '#555555'),
  );
  if (notes) p.push(text(W - M, H - 40, notes, 19, 700, '#000000', 'end'));

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n${p.join('\n')}\n</svg>`;
}

/** 電量貼圖（BATTERY_BOX 大小） */
export function renderBatterySvg(level, { fontFamily = 'Noto Sans CJK TC' } = {}) {
  const { w, h } = BATTERY_BOX;
  const lv = Math.max(0, Math.min(100, Math.round(level)));
  const bx = 16;
  const by = 12;
  const bw = 76;
  const bh = 40;
  const fill = Math.max(4, Math.round(((bw - 12) * lv) / 100));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="${w}" height="${h}" fill="#FFFFFF"/>
<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="7" fill="#FFFFFF" stroke="#000000" stroke-width="3.5"/>
<rect x="${bx + bw}" y="${by + 12}" width="7" height="16" rx="2" fill="#000000"/>
${lv > 0 ? `<rect x="${bx + 6}" y="${by + 6}" width="${fill}" height="${bh - 12}" rx="3" fill="${lv <= 20 ? '#666666' : '#000000'}"/>` : ''}
<text x="${bx + bw + 20}" y="${by + 35}" font-family="${fontFamily}" font-size="36" font-weight="700" fill="#000000">${lv}%</text>
</svg>`;
}

/** 更新失敗提示條（NOTICE_BOX 大小） */
export function renderNoticeSvg({ fontFamily = 'Noto Sans CJK TC' } = {}) {
  const { w, h } = NOTICE_BOX;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="${w}" height="${h}" fill="#000000"/>
<text x="${w / 2}" y="${h / 2 + 11}" text-anchor="middle" font-family="${fontFamily}" font-size="28" font-weight="700" fill="#FFFFFF">⚠ 今天的更新失敗，畫面是之前的預報，請另外確認天氣</text>
</svg>`;
}

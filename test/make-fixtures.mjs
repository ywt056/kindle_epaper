// 產生模擬 API 回應（格式比照中央氣象署 F-D0047、Open-Meteo、環境部 aqx_p_432 的真實結構）
// 情境：2026-12-15 18:00 發布，明天（12/16）06:00 多雲 10%、16:00 陰短暫雨 40%
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
mkdirSync(DIR, { recursive: true });
const pad = (n) => String(n).padStart(2, '0');
const iso = (d, h) => `2026-12-${pad(d)}T${pad(h)}:00:00+08:00`;

// 逐小時（12/15 18:00 → 12/18 18:00）
const hours = [];
for (let d = 15; d <= 18; d += 1) for (let h = 0; h < 24; h += 1) if (!(d === 15 && h < 18) && !(d === 18 && h > 18)) hours.push([d, h]);
const tempOf = (d, h) => Math.round(15 + 4 * Math.sin(((h - 9) / 24) * 2 * Math.PI) - (d - 15) * 0.5);
const blocks = hours.filter(([, h]) => h % 3 === 0);

const popOf = (d, h) => {
  if (d === 16 && h >= 15 && h < 18) return 40;
  if (d === 16 && h >= 12 && h < 15) return 30;
  if (d === 16 && h >= 6 && h < 9) return 10;
  return 20;
};
const wxOf = (d, h) => (popOf(d, h) >= 40 ? ['陰短暫雨', '08'] : popOf(d, h) >= 30 ? ['多雲時陰', '05'] : ['多雲', '04']);

const cwa = {
  success: 'true',
  records: {
    Locations: [
      {
        DatasetDescription: '臺灣各縣市鄉鎮未來3天天氣預報',
        LocationsName: '新北市',
        Dataid: 'D0047-069',
        Location: [
          {
            LocationName: '新店區',
            Geocode: '65000060',
            Latitude: '24.969216',
            Longitude: '121.533375',
            WeatherElement: [
              { ElementName: '溫度', Time: hours.map(([d, h]) => ({ DataTime: iso(d, h), ElementValue: [{ Temperature: String(tempOf(d, h)) }] })) },
              { ElementName: '相對濕度', Time: hours.map(([d, h]) => ({ DataTime: iso(d, h), ElementValue: [{ RelativeHumidity: String(h < 9 ? 88 : 76) }] })) },
              { ElementName: '體感溫度', Time: hours.map(([d, h]) => ({ DataTime: iso(d, h), ElementValue: [{ ApparentTemperature: String(tempOf(d, h) - 2) }] })) },
              { ElementName: '風速', Time: blocks.map(([d, h]) => ({ DataTime: iso(d, h), ElementValue: [{ WindSpeed: h >= 12 ? '4' : '2', BeaufortScale: h >= 12 ? '3' : '2' }] })) },
              { ElementName: '風向', Time: blocks.map(([d, h]) => ({ DataTime: iso(d, h), ElementValue: [{ WindDirection: '東北風' }] })) },
              {
                ElementName: '3小時降雨機率',
                Time: blocks.map(([d, h]) => ({ StartTime: iso(d, h), EndTime: h === 21 ? iso(d + 1, 0) : iso(d, h + 3), ElementValue: [{ ProbabilityOfPrecipitation: String(popOf(d, h)) }] })),
              },
              {
                ElementName: '天氣現象',
                Time: blocks.map(([d, h]) => ({ StartTime: iso(d, h), EndTime: h === 21 ? iso(d + 1, 0) : iso(d, h + 3), ElementValue: [{ Weather: wxOf(d, h)[0], WeatherCode: wxOf(d, h)[1] }] })),
              },
            ],
          },
        ],
      },
    ],
  },
};

const omTimes = [];
for (let d = 15; d <= 17; d += 1) for (let h = 0; h < 24; h += 1) omTimes.push([d, h]);
const openMeteo = {
  latitude: 24.97,
  longitude: 121.53,
  timezone: 'Asia/Taipei',
  hourly: {
    time: omTimes.map(([d, h]) => `2026-12-${pad(d)}T${pad(h)}:00`),
    temperature_2m: omTimes.map(([d, h]) => tempOf(d, h) + 0.4),
    apparent_temperature: omTimes.map(([d, h]) => tempOf(d, h) - 1.5),
    relative_humidity_2m: omTimes.map(() => 80),
    precipitation_probability: omTimes.map(([d, h]) => (d === 16 && h === 16 ? 55 : d === 16 && h === 6 ? 15 : 20)),
    weather_code: omTimes.map(([d, h]) => (d === 16 && h === 16 ? 61 : 3)),
    wind_speed_10m: omTimes.map(() => 2.8),
    wind_direction_10m: omTimes.map(() => 50),
  },
  daily: {
    time: ['2026-12-15', '2026-12-16', '2026-12-17'],
    sunrise: ['2026-12-15T06:32', '2026-12-16T06:33', '2026-12-17T06:33'],
    sunset: ['2026-12-15T17:09', '2026-12-16T17:09', '2026-12-17T17:10'],
  },
};

// 環境部 v2 API（format=JSON）回傳陣列
const aqi = [
  { sitename: '新店', county: '新北市', aqi: '42', pollutant: '', status: '良好', publishtime: '2026/12/15 17:00:00' },
];

writeFileSync(join(DIR, 'cwa.json'), JSON.stringify(cwa));
writeFileSync(join(DIR, 'open-meteo.json'), JSON.stringify(openMeteo));
writeFileSync(join(DIR, 'aqi.json'), JSON.stringify(aqi));
console.log('fixtures written');

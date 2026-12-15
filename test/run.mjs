// 以模擬資料跑幾種情境，確認產圖與降級行為
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'test', 'fixtures');
const TMP = join(ROOT, 'test', 'out');
rmSync(TMP, { recursive: true, force: true });

function scenario(name, drop = []) {
  const dir = join(TMP, `fx-${name}`);
  mkdirSync(dir, { recursive: true });
  for (const f of ['cwa', 'open-meteo', 'aqi']) {
    if (!drop.includes(f)) cpSync(join(FIX, `${f}.json`), join(dir, `${f}.json`));
  }
  const out = join(TMP, name);
  try {
    const stdout = execFileSync('node', ['src/build.mjs'], {
      cwd: ROOT,
      env: { ...process.env, FIXTURE_DIR: dir, OUT_DIR: out, NOW: '2026-12-15T18:00:00+08:00' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, out, stdout };
  } catch (e) {
    return { ok: false, out, stdout: e.stdout, stderr: e.stderr };
  }
}

// 1. 正常
const a = scenario('normal');
assert.ok(a.ok, a.stderr);
const d = JSON.parse(readFileSync(join(a.out, 'data.json'), 'utf8'));
assert.equal(d.targetDate, '2026-12-16');
assert.equal(d.slots[0].rainProbability, 10);
assert.equal(d.slots[1].rainProbability, 40);
assert.equal(d.slots[1].altRainProbability, 55);
assert.equal(d.slots[0].tempC !== undefined, true);
assert.equal(d.sunrise, '06:33');
assert.equal(d.aqi, 42);
assert.equal(readFileSync(join(a.out, 'status.txt'), 'utf8').trim(), '2026-12-16');
for (const f of ['weather.png', 'notice.png', 'battery/0.png', 'battery/75.png', 'battery/100.png', 'layout.txt']) {
  assert.ok(existsSync(join(a.out, f)), `缺少 ${f}`);
}
console.log('✓ 正常：', a.stdout.trim());

// 2. 氣象署失敗 → 改用 Open-Meteo
const b = scenario('no-cwa', ['cwa']);
assert.ok(b.ok, b.stderr);
const db = JSON.parse(readFileSync(join(b.out, 'data.json'), 'utf8'));
assert.equal(db.slots[1].rainProbability, 55);
assert.ok(db.notes.includes('氣象署資料失敗，改用 Open-Meteo'));
console.log('✓ 氣象署失敗：', b.stdout.trim());

// 3. AQI 失敗 → 照樣產圖
const c = scenario('no-aqi', ['aqi']);
assert.ok(c.ok, c.stderr);
assert.equal(JSON.parse(readFileSync(join(c.out, 'data.json'), 'utf8')).aqi, undefined);
console.log('✓ AQI 失敗：', c.stdout.trim());

// 4. 兩個天氣來源都失敗 → 結束碼非 0，不產圖（保留上一張）
const e = scenario('all-fail', ['cwa', 'open-meteo']);
assert.equal(e.ok, false);
assert.ok(!existsSync(join(e.out, 'weather.png')));
console.log('✓ 全部失敗：不更新');

console.log('全部測試通過');

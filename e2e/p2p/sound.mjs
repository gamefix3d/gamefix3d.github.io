// Sound-effects check: node e2e/p2p/sound.mjs <id> [url]   (spec: e2e/p2p/sound/<id>.json)
// Plays a short scripted interaction and asserts that the game triggered the expected sfx names (window.__sfxLog,
// recorded when the page is opened with ?e2e), that the header mute toggle exists and persists, and no page errors.
//   spec = { steps: [ {click: sel} | {eval: js} | {wait: ms} | {press: key} ], expect: [names], own?: true }
// `own: true` marks the four games that ship their own sound module/toggle (backgammon, bowling, poker, seabattle).
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHROME } from './lib.mjs';

const id = process.argv[2];
if (!id) throw new Error('usage: node sound.mjs <gameId> [url]');
const url = process.argv[3] || `http://localhost:5600/${id}/`;
const spec = JSON.parse(readFileSync(new URL(`./sound/${id}.json`, import.meta.url), 'utf8'));

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });

await page.goto(`${url}?e2e`);
await page.waitForTimeout(1500);

if (!spec.own) {
  await page.waitForSelector('[data-sfx="toggle"]', { timeout: 10000 });
  assert.equal(await page.evaluate(() => window.__sfx.enabled), true, 'sound is on by default');
}

for (const step of spec.steps) {
  if (step.click) await page.click(step.click, { timeout: 8000 });
  else if (step.eval) await page.evaluate(step.eval);
  else if (step.press) await page.keyboard.press(step.press);
  else if (step.wait) await page.waitForTimeout(step.wait);
}

const names = new Set((await page.evaluate(() => (window.__sfxLog || []).map((e) => e.name))));
console.log(`${id}: logged ${[...names].join(', ') || '(nothing)'}`);
if (spec.expect?.length) {
  const missing = spec.expect.filter((n) => !names.has(n));
  assert.deepEqual(missing, [], `expected sound effects not triggered: ${missing.join(', ')}`);
}

if (!spec.own) {
  await page.click('[data-sfx="toggle"]');
  assert.equal(await page.evaluate(() => window.__sfx.enabled), false, 'toggle mutes');
  assert.equal(await page.evaluate(() => localStorage.getItem('gf3d.sound')), 'off', 'mute persists');
  await page.reload();
  await page.waitForSelector('[data-sfx="toggle"]');
  assert.equal(await page.evaluate(() => window.__sfx.enabled), false, 'mute survives reload');
  assert.match(await page.textContent('[data-sfx="toggle"]'), /Muted/);
  // focus bar mirrors the toggle
  await page.click('[data-focus="toggle"]');
  await page.waitForSelector('[data-focus="sound"]:not([hidden])');
  await page.click('[data-focus="sound"]');
  assert.equal(await page.evaluate(() => window.__sfx.enabled), true, 'focus-bar button unmutes');
}

const real = errors.filter((e) => !/WebGL|PCF|GPU|swiftshader|Failed to load resource/i.test(e));
await browser.close();
assert.deepEqual(real, [], `no page errors: ${real.join(' | ')}`);
console.log(`${id.toUpperCase()} SOUND E2E PASSED`);

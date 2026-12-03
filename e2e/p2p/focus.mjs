// Focus-mode check for any game: node e2e/p2p/focus.mjs <id> [url]   (url defaults to http://localhost:5600/<id>/)
// Asserts that focus mode hides header + side panel, enlarges the field, keeps every gameplay control that was
// reachable before still visible and clickable, moves tagged controls back on exit, and logs no page errors.
// Controls that are deliberately NOT needed while focused (themes, mode pickers...) are listed per game in
// e2e/p2p/focus-skip/<id>.json (array of selectors) on top of the defaults below.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CHROME } from './lib.mjs';

const id = process.argv[2];
if (!id) throw new Error('usage: node focus.mjs <gameId> [url]');
const url = process.argv[3] || `http://localhost:5600/${id}/`;
const skipPath = new URL(`./focus-skip/${id}.json`, import.meta.url);
const extraSkip = existsSync(skipPath) ? JSON.parse(readFileSync(skipPath, 'utf8')) : [];
const DEFAULT_SKIP = ['[data-p2p]', 'select', '[id^="mode-"]', '[data-diff]', '[id^="side-"]', '#btn-next-tip', '[data-tab]', '[data-focus]'];
const skip = [...DEFAULT_SKIP, ...extraSkip];

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });

await page.goto(`${url}?e2e`);
await page.waitForSelector('[data-focus="toggle"]', { timeout: 20000 });
await page.waitForTimeout(1200);

const FIELD = 'main > section:first-child';

// Snapshot of the normal layout: field size, every visible control, where tagged nodes live.
const before = await page.evaluate(({ skipSel, FIELD }) => {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
  };
  window.__ctl = [...document.querySelectorAll('main button, main input, main textarea, main [role="button"], main [role="tab"]')].filter(vis);
  window.__keep = [...document.querySelectorAll('main [data-focus-keep]')];
  window.__keepHome = window.__keep.map((el) => ({ parent: el.parentElement, next: el.nextElementSibling }));
  const field = document.querySelector(FIELD).getBoundingClientRect();
  return {
    field: { w: field.width, h: field.height },
    controls: window.__ctl.map((el, i) => ({ i, label: (el.id || el.getAttribute('data-bet') || el.getAttribute('data-chip') || el.textContent || el.className).toString().trim().slice(0, 40), skipped: el.matches(skipSel.join(',')) })),
    keep: window.__keep.length,
  };
}, { skipSel: skip, FIELD });
console.log(`normal: field ${Math.round(before.field.w)}x${Math.round(before.field.h)}, ${before.controls.length} visible controls, ${before.keep} tagged`);

await page.click('[data-focus="toggle"]');
await page.waitForFunction(() => document.body.classList.contains('gf3d-focus'), null, { timeout: 5000 });
await page.waitForTimeout(900);

const during = await page.evaluate((FIELD) => {
  const hidden = (el) => !el || getComputedStyle(el).display === 'none';
  const field = document.querySelector(FIELD).getBoundingClientRect();
  const dock = document.getElementById('gf3d-focus-dock');
  const hit = (el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return 'no-size';
    if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return 'offscreen';
    const cx = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
    const top = document.elementFromPoint(cx, cy);
    return top && (top === el || el.contains(top) || top.contains(el)) ? 'ok' : `covered-by:${top?.id || String(top?.className).slice(0, 30)}`;
  };
  return {
    headerHidden: hidden(document.querySelector('body > header')),
    asideHidden: hidden(document.querySelector('main aside')),
    field: { w: field.width, h: field.height },
    inViewport: field.right <= innerWidth + 1 && field.bottom <= innerHeight + 1,
    keepInDock: window.__keep.every((el) => dock.contains(el)),
    dockItems: dock.children.length,
    results: window.__ctl.map((el) => hit(el)),
    scrollW: document.documentElement.scrollWidth <= innerWidth + 1,
    scrollH: document.documentElement.scrollHeight <= innerHeight + 1,
  };
}, FIELD);

assert.ok(during.headerHidden, 'header hidden in focus mode');
assert.ok(during.asideHidden, 'side panel hidden in focus mode');
assert.ok(during.field.w > before.field.w + 100, `field wider (${before.field.w} -> ${during.field.w})`);
assert.ok(during.field.h >= before.field.h - 80, `field not much shorter (${before.field.h} -> ${during.field.h})`);
assert.ok(during.inViewport, 'field stays inside the viewport');
assert.ok(during.scrollW && during.scrollH, 'page does not scroll in focus mode');
assert.ok(during.keepInDock, 'every tagged control moved into the dock');

const lost = before.controls.filter((c) => !c.skipped && during.results[c.i] !== 'ok').map((c) => `${c.label} (${during.results[c.i]})`);
console.log(`focus: field ${Math.round(during.field.w)}x${Math.round(during.field.h)}, dock items ${during.dockItems}`);
await page.screenshot({ path: `/tmp/focus-${id}.png` });
assert.deepEqual(lost, [], `gameplay controls unreachable in focus mode (tag them with data-focus-keep or add to e2e/p2p/focus-skip/<id>.json): ${lost.join(', ')}`);

// A tagged control must still work from the dock: click the first enabled one and make sure nothing throws.
await page.evaluate(() => {
  const b = window.__keep.flatMap((k) => (k.matches('button') ? [k] : [...k.querySelectorAll('button')])).find((x) => !x.disabled && x.offsetParent);
  b?.click();
});
await page.waitForTimeout(300);

// Exit: layout and DOM positions are restored exactly.
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.body.classList.contains('gf3d-focus'), null, { timeout: 5000 });
await page.waitForTimeout(600);
const after = await page.evaluate((FIELD) => ({
  restored: window.__keep.every((el, i) => el.parentElement === window.__keepHome[i].parent),
  asideShown: getComputedStyle(document.querySelector('main aside')).display !== 'none',
  field: (() => { const r = document.querySelector(FIELD).getBoundingClientRect(); return { w: r.width, h: r.height }; })(),
}), FIELD);
assert.ok(after.restored, 'tagged controls restored to their original parents');
assert.ok(after.asideShown, 'side panel visible again');
assert.ok(Math.abs(after.field.w - before.field.w) < 6, `field width restored (${before.field.w} vs ${after.field.w})`);

// Alt+F toggle, the bar's exit button, and ?focus on load.
await page.keyboard.press('Alt+KeyF');
await page.waitForFunction(() => document.body.classList.contains('gf3d-focus'));
await page.click('[data-focus="exit"]');
await page.waitForFunction(() => !document.body.classList.contains('gf3d-focus'));
await page.goto(`${url}?e2e&focus`);
await page.waitForFunction(() => document.body.classList.contains('gf3d-focus'), null, { timeout: 8000 });

const real = errors.filter((e) => !/WebGL|PCF|GPU|swiftshader|Failed to load resource/i.test(e));
await browser.close();
assert.deepEqual(real, [], `no page errors: ${real.join(' | ')}`);
console.log(`${id.toUpperCase()} FOCUS E2E PASSED`);

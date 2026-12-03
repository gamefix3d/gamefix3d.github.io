// Same-network (LAN) mode end-to-end check: two real Chrome contexts connect with NO broker, using only the
// QR / code exchange. Variant 1 scans both QR codes with a faked camera; variant 2 uses the invite link + paste.
// Usage: node e2e/p2p/lan.mjs <gameId> [url]   (url defaults to http://localhost:5600/<gameId>/)
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { CHROME, sleep } from './lib.mjs';

const id = process.argv[2];
if (!id) throw new Error('usage: node lan.mjs <gameId> [url]');
const url = process.argv[3] || `http://localhost:5600/${id}/`;
const select = id === 'go3d' || id === 'hex3d';
const modeSelector = select ? '#mode-select' : '#mode-p2p';

const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
const errors = [];

async function newPage(name) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text().slice(0, 200)}`); });
  return p;
}

async function openGame(p, query = '?e2e') {
  await p.goto(`${url}${query}`);
  await p.waitForSelector(modeSelector, { timeout: 15000 });
}
async function chooseOnline(p) {
  if (select) await p.selectOption(modeSelector, 'online');
  else await p.click(modeSelector);
}
const connected = (p) => p.waitForFunction(() => window.__gf3d?.p2p?.connected, null, { timeout: 30000 });
const visible = (p, hook) => p.waitForSelector(`[data-p2p="${hook}"]`, { state: 'visible', timeout: 20000 });

// Reads the open QR modal (payload + svg), then closes it with Escape.
async function readModal(p) {
  await p.waitForSelector('[data-p2p="qr-modal"]', { timeout: 20000 });
  const out = await p.evaluate(() => {
    const m = document.querySelector('[data-p2p="qr-modal"]');
    return { payload: m.dataset.qrPayload, svg: m.querySelector('[data-p2p="qr-svg"] svg').outerHTML };
  });
  return out;
}
async function closeModal(p) {
  await p.keyboard.press('Escape');
  await p.waitForSelector('[data-p2p="qr-modal"]', { state: 'detached', timeout: 5000 });
}

// Replaces the camera with a canvas stream that shows the given QR svg.
async function fakeCamera(p, svg) {
  await p.evaluate(async (markup) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' })); });
    const c = document.createElement('canvas');
    c.width = c.height = 640;
    const x = c.getContext('2d');
    const draw = () => { x.fillStyle = '#fff'; x.fillRect(0, 0, 640, 640); x.drawImage(img, 20, 20, 600, 600); requestAnimationFrame(draw); };
    draw();
    const stream = c.captureStream(15);
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => stream } });
  }, svg);
}

async function checkTraffic(a, b) {
  assert.equal(await a.evaluate(() => window.__gf3d.p2p.transport), 'lan');
  assert.equal(await b.evaluate(() => window.__gf3d.p2p.transport), 'lan');
  assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /Connected.*same network/);
  await a.evaluate(() => { window.__got = []; window.__gf3d.p2p.on('message', (m) => window.__got.push(m)); });
  await b.evaluate(() => { window.__got = []; window.__gf3d.p2p.on('message', (m) => window.__got.push(m)); });
  await b.evaluate(() => window.__gf3d.p2p.send('e2e-ping', { from: 'guest' }));
  await a.evaluate(() => window.__gf3d.p2p.send('e2e-ping', { from: 'host' }));
  await a.waitForFunction(() => window.__got.some((m) => m.t === 'e2e-ping' && m.d.from === 'guest'), null, { timeout: 8000 });
  await b.waitForFunction(() => window.__got.some((m) => m.t === 'e2e-ping' && m.d.from === 'host'), null, { timeout: 8000 });
}

// ---- Variant 1: scan both QR codes with a faked camera --------------------------------
{
  const a = await newPage('A');
  const b = await newPage('B');
  await openGame(a);
  await chooseOnline(a);
  await a.click('[data-p2p="tab-lan"]');
  await a.click('[data-p2p="host-lan"]');
  await visible(a, 'lan-share');
  assert.ok(await a.evaluate(() => !document.querySelector('[data-p2p="qr-modal"]')), 'QR modal is only shown on demand');
  await a.click('[data-p2p="lan-qr"]');
  const offer = await readModal(a);
  const lanCode = await a.evaluate(() => window.__gf3d.p2p.lanCode);
  assert.equal(offer.payload, `${new URL(url).origin}${new URL(url).pathname}?lan=${lanCode}`, 'host QR is the invite link');
  await closeModal(a);

  await openGame(b);
  await chooseOnline(b);
  await b.click('[data-p2p="tab-lan"]');
  await fakeCamera(b, offer.svg);
  await b.click('[data-p2p="lan-scan-join"]');
  await visible(b, 'lan-share');
  const reply = await readModal(b); // the guest's reply QR pops up by itself
  assert.match(reply.payload, /^GFAz/);
  await closeModal(b);

  await visible(a, 'lan-reply');
  await fakeCamera(a, reply.svg);
  await a.click('[data-p2p="lan-scan-answer"]');
  await Promise.all([connected(a), connected(b)]);
  console.log('variant 1 (scan, scan): connected');
  assert.ok(await a.evaluate(() => !document.querySelector('[data-p2p="qr-modal"]')), 'no modal left over');
  await checkTraffic(a, b);
  await b.click('[data-p2p="leave"]');
  await sleep(1200);
  assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /disconnected/i);
  await a.context().close();
  await b.context().close();
}

// ---- Variant 2: invite link in the URL + pasted reply, plus error handling ------------------
{
  const a = await newPage('A');
  const b = await newPage('B');
  await openGame(a);
  await chooseOnline(a);
  await a.click('[data-p2p="tab-lan"]');
  await a.click('[data-p2p="host-lan"]');
  await visible(a, 'lan-share');
  const link = await a.evaluate(() => `${location.origin}${location.pathname}?e2e&lan=${window.__gf3d.p2p.lanCode}`);

  await b.goto(link); // opening the invite link joins automatically
  await visible(b, 'lan-share');
  const reply = await b.evaluate(() => window.__gf3d.p2p.lanCode);
  assert.match(reply, /^GFA/);

  await visible(a, 'lan-reply');
  await a.fill('[data-p2p="lan-answer-input"]', 'garbage');
  await a.click('[data-p2p="lan-connect"]');
  await visible(a, 'lan-error');
  assert.match(await a.textContent('[data-p2p="lan-error"]'), /not a valid reply/i);
  assert.ok(await a.evaluate(() => !window.__gf3d.p2p.connected && window.__gf3d.p2p.state === 'hosting'), 'wrong code keeps the host waiting');

  await a.fill('[data-p2p="lan-answer-input"]', `my reply:\n${reply}`);
  await a.click('[data-p2p="lan-connect"]');
  await Promise.all([connected(a), connected(b)]);
  console.log('variant 2 (link, paste): connected');
  await checkTraffic(a, b);
  await a.context().close();
  await b.context().close();
}

const real = errors.filter((e) => !/WebGL|PCF|GPU|swiftshader|Failed to load resource/i.test(e));
console.log('errors:', real);
await browser.close();
assert.equal(real.length, 0);
console.log(`${id.toUpperCase()} LAN E2E PASSED`);

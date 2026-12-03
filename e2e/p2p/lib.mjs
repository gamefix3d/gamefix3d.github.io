// Reusable two-browser P2P end-to-end harness (real Chrome, mDNS ICE hiding disabled).
import { chromium } from 'playwright-core';

export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// modeSelector is a click target (button) or, when modeValue is given, a <select> to choose that option on.
export async function launchPair(url, { modeSelector, modeValue, headless = true } = {}) {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless,
    args: ['--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  const ctxA = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const ctxB = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errors = [];
  for (const [name, p] of [['A', a], ['B', b]]) {
    p.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message} @ ${String(e.stack || '').split('\n').slice(1, 3).join(' | ')}`));
    p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name} console: ${m.text().slice(0, 200)}`); });
  }
  await a.goto(`${url}?e2e`);
  await a.waitForSelector(modeSelector, { timeout: 15000 });
  if (modeValue !== undefined) await a.selectOption(modeSelector, modeValue);
  else await a.click(modeSelector);
  await a.click('[data-p2p="host"]');
  await a.waitForFunction(() => /^[A-Z0-9]{6}$/.test(document.querySelector('[data-p2p="code"]')?.textContent || ''), null, { timeout: 20000 });
  const code = await a.evaluate(() => document.querySelector('[data-p2p="code"]').textContent);
  await b.goto(`${url}?e2e&join=${code}`);
  await Promise.all([
    a.waitForFunction(() => window.__gf3d?.p2p?.connected, null, { timeout: 30000 }),
    b.waitForFunction(() => window.__gf3d?.p2p?.connected, null, { timeout: 30000 }),
  ]);
  return { browser, a, b, code, errors };
}

export async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// ---- Generic helpers for turn-based board games exposing window.__gf3d
// ({ game, playMove, legalMoves, getHumanSide, getState, isBusy, setState }) ----

export async function waitFor(fn, { timeout = 10000, interval = 100, label = 'condition' } = {}) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for ${label}`);
    await sleep(interval);
  }
}

export const hist = (p) => p.evaluate(() => window.__gf3d.game.history.length);
export const stateOf = (p) => p.evaluate(() => window.__gf3d.getState());
export const turnOf = (p) => p.evaluate(() => window.__gf3d.game.turn);

// Wait until both pages have `n` history entries, identical state strings and no running animation.
export async function waitSynced(a, b, n, label = 'sync') {
  await waitFor(async () => {
    const [ha, hb, sa, sb, ba, bb] = await Promise.all([
      hist(a), hist(b), stateOf(a), stateOf(b),
      a.evaluate(() => window.__gf3d.isBusy()), b.evaluate(() => window.__gf3d.isBusy()),
    ]);
    return ha === n && hb === n && sa === sb && !ba && !bb;
  }, { label: `${label} (history ${n})` });
}

// Plays `n` random legal plies alternating between the two pages and asserts convergence after each.
export async function playRandomPlies(a, b, n, { seed = 1 } = {}) {
  let s = seed;
  const rnd = (k) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % k; };
  let played = await hist(a);
  for (let i = 0; i < n; i++) {
    const info = await a.evaluate(() => ({
      turn: window.__gf3d.game.turn, me: window.__gf3d.getHumanSide(), over: window.__gf3d.game.getStatus().over,
    }));
    if (info.over) break;
    const mover = info.turn === info.me ? a : b;
    const moves = await mover.evaluate(() => window.__gf3d.legalMoves().map((m) => JSON.parse(JSON.stringify(m))));
    const pick = moves[rnd(moves.length)];
    await mover.evaluate((m) => window.__gf3d.playMove(m), pick);
    played += 1;
    await waitSynced(a, b, played, `random ply ${i}`);
  }
  return played;
}

export function filterErrors(errors) {
  return errors.filter((e) => !/WebGL|PCF|GPU|swiftshader|Failed to load resource/i.test(e));
}

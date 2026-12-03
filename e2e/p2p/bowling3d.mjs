import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5642/bowling3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const snap = (p) => p.evaluate(() => JSON.stringify(window.__gf3d.snapshot()));
const current = (p) => p.evaluate(() => window.__gf3d.versus.current);
const status = (p) => p.textContent('#status-pill');
const idle = (p) => p.waitForFunction(() => !window.__gf3d.isBusy(), null, { timeout: 30000 });
const settle = async () => { await sleep(300); await idle(a); await idle(b); await sleep(300); };
const outcome = (p) => p.evaluate(() => document.querySelector('.gf3d-eg-card')?.dataset.outcome ?? null);
const pageFor = (seat) => (seat === 0 ? [a, b] : [b, a]);

// roles + scorecards
assert.equal(await a.evaluate(() => window.__gf3d.getSeat()), 0, 'host is Player 1');
assert.equal(await b.evaluate(() => window.__gf3d.getSeat()), 1, 'guest is Player 2');
assert.match(await status(a), /Your turn/);
assert.match(await status(b), /Opponent's turn/);
for (const p of [a, b]) {
  assert.equal(await p.locator('[data-card="you"]').count(), 1, 'You scorecard');
  assert.equal(await p.locator('[data-card="opponent"]').count(), 1, 'Opponent scorecard');
}
assert.equal(await b.locator('#btn-bowl').isDisabled(), true, 'guest cannot bowl on host turn');
assert.equal(await b.locator('#aim-slider').isDisabled(), true, 'guest sliders are locked');

// out-of-turn / forged / malformed traffic is ignored
await b.evaluate(() => window.__gf3d.bowl({ pos: 0, angle: 0, power: 0.5, spin: 0 }));
await b.evaluate(() => {
  const p = window.__gf3d.p2p;
  p.send('throw', { pos: 0, angle: 0, power: 0.5, spin: 0 }); // guest throwing on host's turn
  p.send('result', { pins: [0, 1, 2] });
  p.send('throw', { pos: 99, angle: 0, power: 0.5, spin: 0 });
  p.send('result', { pins: [11] });
  p.send('result', null);
});
await sleep(1200);
assert.equal(await snap(a), JSON.stringify({ current: 0, rolls: [[], []] }), 'host ignored forged traffic');
assert.equal(await a.evaluate(() => window.__gf3d.isBusy()), false);

// slider mirroring while the thrower aims
await a.evaluate(() => { const s = document.getElementById('aim-slider'); s.value = '0.4'; s.dispatchEvent(new Event('input', { bubbles: true })); });
await sleep(800);
assert.equal(await b.evaluate(() => document.getElementById('aim-slider').value), '0.4', 'watcher sliders mirror the thrower');

// real (non-deterministic) throws: thrower authoritative, scoreboards converge after each roll
for (let i = 0; i < 4; i++) {
  const seat = await current(a);
  const [thrower] = pageFor(seat);
  await thrower.evaluate((k) => window.__gf3d.bowl({ pos: -0.3 + 0.2 * k, angle: k - 1.5, power: 0.8, spin: 0.1 * k }), i);
  await settle();
  assert.equal(await snap(a), await snap(b), `scoreboards identical after real throw ${i + 1}`);
}
const real = JSON.parse(await snap(a));
console.log('after real throws:', JSON.stringify(real));
assert.ok(real.rolls[0].length + real.rolls[1].length >= 4, 'throws were recorded');

// new game propagates (guest starts it)
await b.click('#btn-reset');
await sleep(1000);
assert.equal(await snap(a), JSON.stringify({ current: 0, rolls: [[], []] }), 'new game propagated');

// fast scripted matches: swap the (real-time) physics for an instant stub that reports the scripted pins on the
// thrower, and nothing on the watcher, proving the watcher snaps to the thrower's authoritative result.
for (const p of [a, b]) {
  await p.evaluate(() => {
    const r = window.__gf3d.renderer;
    r.rollBall = async () => {
      await new Promise((res) => setTimeout(res, 40));
      r.lastKnockedPins = (window.__fake || []).shift() ?? [];
      return r.lastKnockedPins.length;
    };
  });
}
const ALL = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
async function playMatch(script) {
  let guard = 0;
  while (!(await a.evaluate(() => window.__gf3d.versus.over)) && guard++ < 80) {
    const seat = await current(a);
    const [thrower, watcher] = pageFor(seat);
    const pins = script[seat]();
    await thrower.evaluate((p) => { window.__fake = [p]; }, pins);
    await watcher.evaluate(() => { window.__fake = []; });
    await thrower.evaluate(() => window.__gf3d.bowl({ pos: 0, angle: 0, power: 0.75, spin: 0 }));
    await settle();
    assert.equal(await snap(a), await snap(b), 'scoreboards identical');
  }
  await sleep(600);
}

// Match 1: host gutters everything, guest bowls a perfect game => host loses (0-300)
let hostGutter = () => [];
let guestStrike = () => ALL;
await playMatch({ 0: hostGutter, 1: guestStrike });
let res = await a.evaluate(() => window.__gf3d.versus.result());
console.log('match 1 result:', JSON.stringify(res));
assert.deepEqual(res, { scores: [0, 300], winner: 1 });
assert.equal(await b.evaluate(() => JSON.stringify(window.__gf3d.versus.result())), JSON.stringify(res), 'guest agrees on the result');
assert.equal(await outcome(a), 'loss', 'host overlay: loss');
assert.equal(await outcome(b), 'win', 'guest overlay: win');
assert.match(await status(a), /Opponent wins/);
assert.match(await status(b), /You win/);
// nothing is accepted after the match ended
await b.evaluate(() => window.__gf3d.p2p.send('throw', { pos: 0, angle: 0, power: 0.5, spin: 0 }));
await sleep(600);
assert.equal(await a.evaluate(() => window.__gf3d.isBusy()), false);

// Match 2 (restart from the overlay's own flow via reset): both gutter => tie
await a.evaluate(() => document.getElementById('btn-reset').click());
await sleep(1000);
assert.equal(await snap(b), JSON.stringify({ current: 0, rolls: [[], []] }), 'new game after finish propagated');
assert.equal(await outcome(b), null, 'overlay dismissed');
await playMatch({ 0: hostGutter, 1: hostGutter });
res = await a.evaluate(() => window.__gf3d.versus.result());
console.log('match 2 result:', JSON.stringify(res));
assert.deepEqual(res, { scores: [0, 0], winner: null });
assert.equal(await outcome(a), 'draw');
assert.equal(await outcome(b), 'draw');

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.equal(await a.evaluate(() => window.__gf3d.p2p.connected), false);

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader|404/i.test(e)));
await browser.close();
console.log('BOWLING P2P E2E PASSED');

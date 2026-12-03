import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5632/ludo3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const ser = (p) => p.evaluate(() => `${window.__gf3d.game.serialize()}|${window.__gf3d.game.history.length}`);
const info = (p) =>
  p.evaluate(() => ({
    turn: window.__gf3d.game.turn,
    dice: window.__gf3d.game.dice,
    hist: window.__gf3d.game.history.length,
    last: window.__gf3d.game.history.at(-1) || null,
    winner: window.__gf3d.game.winner,
    colors: window.__gf3d.game.activeColors,
    busy: window.__gf3d.isBusy(),
  }));
const pageFor = (side) => (side === 'r' ? a : b);

async function converged(label, pred = () => true) {
  for (let i = 0; i < 60; i++) {
    const [sa, sb, ia, ib] = await Promise.all([ser(a), ser(b), info(a), info(b)]);
    if (sa === sb && !ia.busy && !ib.busy && pred(ia)) return ia;
    await sleep(150);
  }
  assert.equal(await ser(a), await ser(b), `states diverged: ${label}`);
  throw new Error(`condition not reached: ${label}`);
}

// roles, 2-colour layout, AI never involved
assert.equal(await a.evaluate(() => window.__gf3d.getMySide()), 'r');
assert.equal(await b.evaluate(() => window.__gf3d.getMySide()), 'y');
assert.match(await a.textContent('[data-p2p="status"]'), /Red/);
assert.match(await b.textContent('[data-p2p="status"]'), /Yellow/);
let s = await converged('start');
assert.deepEqual(s.colors, ['r', 'y']);
assert.equal(s.turn, 'r');
assert.equal(await b.isDisabled('#btn-roll'), true, 'guest cannot roll on host turn');
assert.equal(await a.isDisabled('#btn-roll'), false);
assert.equal(await a.isDisabled('#btn-undo'), true, 'undo disabled online');

// forged payloads while it is Red's turn are ignored
const before = await ser(a);
await b.evaluate(() => {
  window.__gf3d.p2p.send('roll', { die: 6 });
  window.__gf3d.p2p.send('move', { tokenIdx: 0 });
  window.__gf3d.p2p.send('pass', {});
  window.__gf3d.p2p.send('roll', { die: 99 });
  window.__gf3d.p2p.send('move', null);
});
await sleep(700);
assert.equal(await ser(a), before, 'host ignored guest payloads out of turn');
assert.equal(await ser(b), before);

// Red rolls a 1 -> no legal move -> roller passes and sends it; both advance to Yellow
await a.evaluate(() => window.__gf3d.forceDice(1));
await a.click('#btn-roll');
s = await converged('red no-move pass', (i) => i.turn === 'y' && i.hist === 1);
assert.equal(s.turn, 'y');
assert.equal(s.last.passed, true);
assert.equal(s.hist, 1);

// Yellow: 6 -> enter token, 6 -> move, 6 -> three sixes forfeit (turn goes back to Red on both)
await b.evaluate(() => window.__gf3d.forceDice(6, 6, 6));
await b.click('#btn-roll');
s = await converged('yellow first six', (i) => i.dice === 6);
assert.equal(s.dice, 6);
assert.equal(await b.evaluate(() => window.__gf3d.isLocalTurn()), true);
assert.equal(await a.evaluate(() => window.__gf3d.isLocalTurn()), false);
// Red tries to act for Yellow -> ignored
await a.evaluate(() => window.__gf3d.p2p.send('move', { tokenIdx: 1 }));
await sleep(500);
assert.equal(await ser(a), await ser(b), 'still in sync after forged move');
assert.equal((await info(b)).hist, 1);
await b.evaluate(() => window.__gf3d.playToken(0));
s = await converged('yellow enters token', (i) => i.hist === 2 && i.dice === null);
assert.equal(s.turn, 'y', 'bonus roll after a six');
assert.equal(s.dice, null);
await b.click('#btn-roll');
s = await converged('second six', (i) => i.dice === 6);
await b.evaluate(() => window.__gf3d.playToken(0));
s = await converged('yellow moves 6', (i) => i.hist === 3 && i.dice === null);
assert.equal(s.turn, 'y');
await b.click('#btn-roll'); // third six
s = await converged('third six forfeits', (i) => i.hist === 4);
assert.equal(s.turn, 'r');
assert.equal(s.last.forfeited, true);
assert.equal(s.dice, null);
assert.equal(await a.evaluate(() => window.__gf3d.game.consecutiveSixes), 0);
assert.equal(await b.evaluate(() => window.__gf3d.game.consecutiveSixes), 0);

// unforced (random) rolls: the roller's outcome is what both sides see
for (let i = 0; i < 8; i++) {
  const side = (await info(a)).turn;
  const p = pageFor(side);
  const q = pageFor(side === 'r' ? 'y' : 'r');
  await p.click('#btn-roll');
  s = await converged(`random roll ${i}`);
  const [da, db] = await Promise.all([info(a), info(b)]);
  assert.equal(da.dice, db.dice, 'both sides see the same die');
  if (da.dice !== null) {
    const legal = await p.evaluate(() => window.__gf3d.game.legalMoves().map((m) => m.tokenIdx));
    if (legal.length) {
      // a non-roller token click is ignored
      await q.evaluate((i2) => window.__gf3d.playToken(i2), legal[0]);
    }
  }
  // finish this die: auto-move/auto-pass or pick the first legal token
  for (let k = 0; k < 40; k++) {
    const cur = await info(p);
    if (cur.dice === null || cur.turn !== side) break;
    const idx = await p.evaluate(() => window.__gf3d.game.legalMoves()[0]?.tokenIdx);
    if (idx !== undefined) await p.evaluate((i2) => window.__gf3d.playToken(i2), idx);
    await sleep(250);
  }
  s = await converged(`after move ${i}`);
}

// win: load a near-finished position on both pages, then the final move decides the endgame overlay
const winState = JSON.stringify({
  activeColors: ['r', 'y'],
  tokens: { r: [56, 56, 56, 55], g: [-1, -1, -1, -1], y: [20, 10, -1, -1], b: [-1, -1, -1, -1] },
  turnIdx: 0, dice: null, consecutiveSixes: 0, fullmove: 9, winner: null,
});
await Promise.all([a, b].map((p) => p.evaluate((st) => window.__gf3d.setState(st), winState)));
await a.evaluate(() => window.__gf3d.forceDice(1));
await a.click('#btn-roll');
s = await converged('winning move', (i) => i.winner === 'r');
assert.equal(s.winner, 'r');
const outcome = (p) => p.evaluate(() => document.querySelector('.gf3d-eg-card')?.dataset.outcome);
await sleep(400);
assert.equal(await outcome(a), 'win');
assert.equal(await outcome(b), 'loss');

// new game from the guest resets both, closes the overlay
await b.evaluate(() => document.querySelector('.gf3d-eg-btn-primary')?.click());
await sleep(600);
s = await converged('new game');
assert.equal(s.hist, 0);
assert.equal(s.turn, 'r');
assert.equal(s.winner, null);
await Promise.all([a, b].map((p) => p.waitForFunction(() => !document.querySelector('.gf3d-eg-card'), null, { timeout: 5000 })));
assert.equal(await a.evaluate(() => !!document.querySelector('.gf3d-eg-card')), false);
assert.equal(await b.evaluate(() => !!document.querySelector('.gf3d-eg-card')), false);

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.equal(await a.isDisabled('#btn-roll'), true, 'read-only after disconnect');

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('LUDO P2P E2E PASSED');

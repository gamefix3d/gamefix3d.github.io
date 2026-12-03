import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5631/backgammon3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const snap = (p) =>
  p.evaluate(() => {
    const g = window.__gf3d.game;
    return JSON.stringify({
      points: g.points, bar: g.bar, off: g.off, turn: g.turn, phase: g.phase, dice: g.dice,
      remaining: g.remaining, cube: g.cube, hist: g.history.length, winner: g.winner, winType: g.winType,
      winPoints: g.winPoints, score: window.__gf3d.getScore(),
    });
  });
const game = (pp) => (typeof pp === 'string' ? pageFor(pp) : pp).evaluate(() => JSON.parse(JSON.stringify({ phase: window.__gf3d.game.phase, turn: window.__gf3d.game.turn, dice: window.__gf3d.game.dice, remaining: window.__gf3d.game.remaining, cube: window.__gf3d.game.cube, hist: window.__gf3d.game.history.length })));

async function converged(label) {
  for (let i = 0; i < 40; i++) {
    const [sa, sb] = await Promise.all([snap(a), snap(b)]);
    if (sa === sb) return JSON.parse(sa);
    await sleep(150);
  }
  assert.equal(await snap(a), await snap(b), `states diverged: ${label}`);
}

const pageFor = (side) => (side === 'w' ? a : b);

assert.equal(await a.evaluate(() => window.__gf3d.getHumanSide()), 'w');
assert.equal(await b.evaluate(() => window.__gf3d.getHumanSide()), 'b');
assert.match(await a.textContent('[data-p2p="status"]'), /White/);
assert.match(await b.textContent('[data-p2p="status"]'), /Black/);
assert.equal(await b.evaluate(() => window.__gf3d.game.phase), 'opening');

// opening roll: only the host can roll; guest button disabled and forged payloads ignored
assert.equal(await b.isDisabled('#btn-roll'), true, 'guest cannot roll the opening');
assert.equal(await a.isDisabled('#btn-roll'), false);
await b.evaluate(() => window.__gf3d.p2p.send('roll', { dice: [6, 1] }));
await sleep(600);
assert.equal((await game(a)).phase, 'opening', 'host ignored guest opening roll');
await a.evaluate(() => window.__gf3d.p2p.send('move', { from: 24, to: 20, die: 4 }));
await sleep(300);
assert.equal((await game(b)).phase, 'opening', 'guest ignored move before any roll');

await a.click('#btn-roll');
let s = await converged('opening roll');
assert.equal(s.phase, 'move');
assert.equal(s.dice.length, 2);
assert.notEqual(s.dice[0], s.dice[1]);
console.log('opening roll', s.dice, 'turn', s.turn);

async function playTurn(side) {
  const p = pageFor(side);
  const other = pageFor(side === 'w' ? 'b' : 'w');
  // roll when needed (the roller sends the dice)
  if ((await game(p)).phase === 'roll') {
    await p.click('#btn-roll');
    await converged('roll');
  }
  assert.equal((await game(p)).phase, 'move');
  // forged out-of-turn move/endturn from the waiting player must be ignored
  const before = await snap(p);
  await other.evaluate(() => {
    window.__gf3d.p2p.send('move', { from: 6, to: 5, die: 1 });
    window.__gf3d.p2p.send('move', { from: 19, to: 20, die: 1 });
    window.__gf3d.p2p.send('endturn', {});
    window.__gf3d.p2p.send('roll', { dice: [6, 6] });
  });
  await sleep(500);
  assert.equal(await snap(p), before, 'out-of-turn payloads ignored');
  assert.equal(await snap(other), before);
  // an illegal move from the mover (not in engine legal list) is refused locally and never sent
  assert.equal(await p.evaluate(() => window.__gf3d.playMove({ from: 12, to: 12, die: 1 })), false);
  for (let i = 0; i < 6; i++) {
    const ok = await p.evaluate(() => {
      const g = window.__gf3d.game;
      if (g.phase !== 'move' || !g.remaining.length) return null;
      const m = window.__gf3d.legal()[0];
      if (!m) return null;
      return window.__gf3d.playMove(m);
    });
    if (ok === null) break;
    await sleep(120);
    await converged('move');
  }
  await p.waitForFunction((t) => window.__gf3d.game.phase !== 'move' || window.__gf3d.game.turn !== t, side, { timeout: 8000 });
  const end = await converged('end turn');
  return end;
}

// whoever won the opening plays first
s = await playTurn(s.turn);
assert.equal(s.phase, 'roll');
const second = s.turn;
console.log('turn finished; now', second, 'to roll; history', s.hist);

// doubling cube: offer -> accept (cube value 2, ownership moves)
const offeror = second;
const responder = offeror === 'w' ? 'b' : 'w';
assert.equal(await pageFor(offeror).isDisabled('#btn-double'), false);
assert.equal(await pageFor(responder).isDisabled('#btn-double'), true);
await pageFor(offeror).click('#btn-double');
await pageFor(responder).waitForSelector('#cube-overlay:not(.hidden)');
assert.equal(await pageFor(offeror).evaluate(() => document.querySelector('#cube-overlay').classList.contains('hidden')), true, 'offeror sees no accept overlay');
s = await converged('double offered');
assert.equal(s.phase, 'cube');
// forged cube answer from the offeror must be ignored
await pageFor(offeror).evaluate(() => window.__gf3d.p2p.send('cube', { accept: false }));
await sleep(500);
assert.equal((await game(responder)).phase, 'cube', 'offeror cannot answer own double');
await pageFor(responder).click('#btn-cube-accept');
s = await converged('double accepted');
assert.equal(s.cube.value, 2);
assert.equal(s.cube.owner, responder);
assert.equal(s.phase, 'roll');
assert.equal(s.turn, offeror);

// offeror plays a turn with the cube on 2
s = await playTurn(offeror);
assert.equal(s.turn, responder);

// responder owns the cube: redouble, the original offeror drops -> game over, scores in sync
await pageFor(responder).click('#btn-double');
await pageFor(offeror).waitForSelector('#cube-overlay:not(.hidden)');
await pageFor(offeror).click('#btn-cube-drop');
s = await converged('double dropped');
assert.equal(s.phase, 'gameover');
assert.equal(s.winner, responder);
assert.equal(s.winType, 'drop');
assert.equal(s.winPoints, 2);
assert.equal(s.score[responder], 2);
assert.equal(s.score[offeror], 0);
// endgame overlay uses each player's own perspective
const outcome = (p) => p.evaluate(() => document.querySelector('.gf3d-eg-card')?.dataset.outcome);
await sleep(300);
assert.equal(await outcome(pageFor(responder)), 'win');
assert.equal(await outcome(pageFor(offeror)), 'loss');
// nothing can be played after the game ended
await pageFor(responder).evaluate(() => window.__gf3d.p2p.send('roll', { dice: [3, 4] }));
await sleep(400);
assert.equal((await game(offeror)).phase, 'gameover');

// new game sync (initiated by the guest)
await b.evaluate(() => document.querySelector('.gf3d-eg-btn-primary')?.click());
await sleep(300);
if ((await game(a)).phase === 'gameover') await b.click('#btn-new-game');
s = await converged('new game');
assert.equal(s.phase, 'opening');
assert.equal(s.hist, 0);
assert.equal(s.cube.value, 1);
assert.equal(s.score.w, responder === 'w' ? 2 : 0, 'score kept across games');
await a.waitForFunction(() => !document.querySelector('.gf3d-eg-card'), null, { timeout: 5000 });
assert.equal(await a.evaluate(() => !!document.querySelector('.gf3d-eg-card')), false, 'overlay closed on both sides');

// undo is not available online
assert.equal(await a.isDisabled('#btn-undo'), true);

// guest opening-roll second game: host rolls, converge again
await a.click('#btn-roll');
s = await converged('second opening');
assert.equal(s.phase, 'move');

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.equal(await a.evaluate(() => window.__gf3d.isHumanTurn()), false, 'read-only after disconnect');
assert.equal(await a.isDisabled('#btn-roll'), true);

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('BACKGAMMON P2P E2E PASSED');

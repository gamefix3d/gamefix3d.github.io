import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5641/pool3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const balls = (p) => p.evaluate(() => JSON.stringify(window.__gf3d.game.balls));
const shots = (p) => p.evaluate(() => window.__gf3d.game.shotCount);
const turn = (p) => p.evaluate(() => window.__gf3d.game.turn);
const idle = (p) => p.waitForFunction(() => !window.__gf3d.isAnimating(), null, { timeout: 20000 });
const settle = async () => { await sleep(500); await idle(a); await idle(b); await sleep(300); };

assert.equal(await a.evaluate(() => window.__gf3d.getSeat()), 0, 'host is Player 1');
assert.equal(await b.evaluate(() => window.__gf3d.getSeat()), 1, 'guest is Player 2');
assert.equal(await turn(a), 0);
assert.match(await a.textContent('#status-pill'), /Your turn/);
assert.match(await b.textContent('#status-pill'), /Opponent's turn/);

// guest cannot shoot on host's turn (local guard) and a forged shot is ignored by the host and by itself
await b.evaluate(() => window.__gf3d.shoot(0.5, 10));
await b.evaluate(() => window.__gf3d.p2p.send('shot', { angle: 0.5, power: 10 }));
await sleep(800);
assert.equal(await shots(a), 0, 'host ignored out-of-turn shot');
assert.equal(await shots(b), 0, 'guest did not shoot out of turn');

// malformed payloads never throw
await b.evaluate(() => { const p = window.__gf3d.p2p; p.send('shot', { angle: 'x', power: 5 }); p.send('shot', null); p.send('place', { x: 'a' }); });
await sleep(500);
assert.equal(await shots(a), 0);

// ball-in-hand placement syncs (host break)
await a.evaluate(() => window.__gf3d.place(-3.2, 0.6));
await sleep(800);
const cueB = await b.evaluate(() => { const c = window.__gf3d.game.getCueBall(); return [c.x, c.z]; });
assert.deepEqual(cueB, [-3.2, 0.6], 'guest sees host cue-ball placement');

// break: host shoots, both converge to the same ball state
await a.evaluate(() => window.__gf3d.shoot(0.02, 16));
await settle();
assert.equal(await shots(b), 1, 'guest replayed the break');
assert.equal(await balls(a), await balls(b), 'identical ball state after break');
assert.equal(await turn(a), await turn(b));
assert.equal(await a.evaluate(() => window.__gf3d.getDesyncSnaps()) + await b.evaluate(() => window.__gf3d.getDesyncSnaps()), 0, 'no authoritative snap was needed (engine is deterministic)');

// the seat whose turn it is shoots next (rotate through a few shots, both directions)
for (let i = 0; i < 4; i++) {
  const t = await turn(a);
  const [shooter, watcher] = t === 0 ? [a, b] : [b, a];
  // a foul gives ball-in-hand: place the cue ball first if needed
  const bih = await shooter.evaluate(() => window.__gf3d.game.ballInHand);
  if (bih) {
    await shooter.evaluate(() => window.__gf3d.place(-3.4, -0.9));
    await sleep(500);
  }
  await shooter.evaluate((ang) => window.__gf3d.shoot(ang, 9 + ang), 0.1 * (i + 1));
  await settle();
  assert.equal(await balls(a), await balls(b), `identical ball state after shot ${i + 2}`);
  assert.equal(await shots(a), await shots(b));
  assert.equal(await turn(a), await turn(b));
  assert.equal(await a.evaluate(() => JSON.stringify(window.__gf3d.game.groups)), await b.evaluate(() => JSON.stringify(window.__gf3d.game.groups)));
  void watcher;
}
console.log('shots played:', await shots(a), 'turn:', await turn(a));

// new game propagates (from the guest this time)
await b.click('#btn-new-game');
await sleep(1000);
assert.equal(await shots(a), 0, 'new game propagated to host');
assert.equal(await turn(a), 0);

// arrange an identical "pot the 8-ball early" scenario on both sides => host (Player 1) loses, guest wins
const arrange = () => {
  const g = window.__gf3d.game;
  for (const ball of g.balls) if (![0, 8, 2].includes(ball.id)) ball.pocketed = true;
  g.ballInHand = false;
  g.groups = ['solids', 'stripes'];
  const eight = g.balls.find((x) => x.id === 8);
  const cue = g.getCueBall();
  eight.x = 3.4; eight.z = -1.6;
  const dx = 4.14 - eight.x; const dz = -2.04 - eight.z;
  const len = Math.hypot(dx, dz);
  cue.x = eight.x - (dx / len) * 0.6; cue.z = eight.z - (dz / len) * 0.6;
  window.__angle = Math.atan2(dz, dx);
};
await a.evaluate(arrange);
await b.evaluate(arrange);
const angle = await a.evaluate(() => window.__angle);
await a.evaluate((ang) => window.__gf3d.shoot(ang, 6), angle);
await settle();
await sleep(500);
assert.equal(await a.evaluate(() => window.__gf3d.game.winner), 1, 'host sees guest as winner');
assert.equal(await b.evaluate(() => window.__gf3d.game.winner), 1, 'guest sees itself as winner');
assert.equal(await balls(a), await balls(b), 'identical final ball state');
const outcomeA = await a.evaluate(() => document.querySelector('.gf3d-eg-card')?.dataset.outcome);
const outcomeB = await b.evaluate(() => document.querySelector('.gf3d-eg-card')?.dataset.outcome);
assert.equal(outcomeA, 'loss', 'host overlay is a loss');
assert.equal(outcomeB, 'win', 'guest overlay is a win');

// further shots are rejected after the game ended
await b.evaluate(() => window.__gf3d.p2p.send('shot', { angle: 0, power: 5 }));
await sleep(500);
assert.equal(await shots(a), 1);

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.equal(await a.evaluate(() => window.__gf3d.p2p.connected), false);

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('POOL P2P E2E PASSED');

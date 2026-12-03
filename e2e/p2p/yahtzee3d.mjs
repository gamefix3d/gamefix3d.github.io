import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5651/yahtzee3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const snap = (p) => p.evaluate(() => {
  const g = window.__gf3d.game;
  return { dice: g.dice.slice(), held: g.held.slice(), rollsLeft: g.rollsLeft, turn: g.turn, scores: g.scores, over: g.over, totals: [g.getTotals(0), g.getTotals(1)] };
});
const waitIdle = (p) => p.waitForFunction(() => !window.__gf3d.isBusy(), null, { timeout: 8000 });

// roles / labels / first turn
assert.equal(await a.evaluate(() => window.__gf3d.getRole()), 'host');
assert.equal(await b.evaluate(() => window.__gf3d.getRole()), 'guest');
assert.equal((await snap(a)).turn, 0, 'host moves first');
assert.equal((await snap(b)).turn, 1, 'guest waits');
assert.match(await a.textContent('#score-pill'), /You: 0 · Opponent: 0/);
assert.match(await b.textContent('#score-pill'), /You: 0 · Opponent: 0/);
assert.match(await a.textContent('#status-pill'), /Your turn/);
assert.match(await b.textContent('#status-pill'), /Opponent rolling/);

// guest acting out of turn is ignored locally and by the host
await b.evaluate(() => window.__gf3d.roll());
await sleep(500);
assert.equal((await snap(b)).rollsLeft, 3, 'guest cannot roll out of turn');
await b.evaluate(() => window.__gf3d.p2p.send('roll', { dice: [6, 6, 6, 6, 6], held: [false, false, false, false, false] }));
await b.evaluate(() => window.__gf3d.p2p.send('score', { category: 'yahtzee', points: 50, dice: [6, 6, 6, 6, 6] }));
await sleep(800);
let sa = await snap(a);
assert.equal(sa.rollsLeft, 3, 'host ignored out-of-turn remote roll');
assert.equal(Object.keys(sa.scores[1]).length, 0, 'host ignored out-of-turn remote score');

// host rolls: guest replays the same dice
await a.click('#btn-roll');
await sleep(300);
await waitIdle(a);
await waitIdle(b);
sa = await snap(a);
let sb = await snap(b);
assert.deepEqual(sb.dice, sa.dice, 'guest shows the host\'s dice');
assert.equal(sb.rollsLeft, 2);

// hold mask syncs, re-roll keeps the held dice
await a.evaluate(() => { window.__gf3d.toggleHold(0); window.__gf3d.toggleHold(2); });
await sleep(500);
sb = await snap(b);
assert.deepEqual(sb.held, [true, false, true, false, false], 'held mask synced');
const keep = [sa.dice[0], sa.dice[2]];
await a.click('#btn-roll');
await sleep(300);
await waitIdle(a);
await waitIdle(b);
sa = await snap(a);
sb = await snap(b);
assert.deepEqual([sa.dice[0], sa.dice[2]], keep);
assert.deepEqual(sb.dice, sa.dice, 'dice converge after re-roll');

// tampered score from the host is rejected by the guest (wrong points), nothing applied
await a.evaluate(() => window.__gf3d.p2p.send('score', { category: 'chance', points: 999, dice: window.__gf3d.game.dice.slice() }));
await sleep(600);
assert.equal(Object.keys((await snap(b)).scores[1]).length, 0, 'guest rejected tampered score');

// host scores "chance" via the scorecard button
await a.evaluate(() => window.__gf3d.score('chance'));
await sleep(800);
sa = await snap(a);
sb = await snap(b);
assert.equal(sa.scores[0].chance, sb.scores[1].chance, 'score synced');
assert.equal(sb.turn, 0, 'guest has the turn');
assert.equal(sa.turn, 1);
assert.match(await b.textContent('#status-pill'), /Your turn/);
assert.match(await a.textContent('#status-pill'), /Opponent rolling/);

// guest plays a full turn and the host sees it ("You"/"Opponent" labels flip per client)
await b.click('#btn-roll');
await sleep(300);
await waitIdle(b);
await waitIdle(a);
await b.evaluate(() => window.__gf3d.score('ones'));
await sleep(800);
sa = await snap(a);
sb = await snap(b);
assert.equal(sa.scores[1].ones, sb.scores[0].ones, 'guest score reached host');
assert.deepEqual(sa.totals[1], sb.totals[0]);
assert.deepEqual(sa.totals[0], sb.totals[1]);
assert.equal(sa.turn, 0);

// play the rest of the game, alternating; both clients must agree at the end
const CATS = ['twos', 'threes', 'fours', 'fives', 'sixes', 'threeKind', 'fourKind', 'fullHouse', 'smStraight', 'lgStraight', 'yahtzee'];
for (let i = 0; i < CATS.length * 2 + 2; i++) {
  sa = await snap(a);
  if (sa.over) break;
  const [me, other] = sa.turn === 0 ? [a, b] : [b, a];
  await me.evaluate(() => window.__gf3d.roll());
  await sleep(250);
  await waitIdle(me);
  await waitIdle(other);
  const cat = await me.evaluate(() => {
    const g = window.__gf3d.game;
    return ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes', 'threeKind', 'fourKind', 'fullHouse', 'smStraight', 'lgStraight', 'yahtzee', 'chance'].find((c) => g.scores[0][c] === undefined);
  });
  await me.evaluate((c) => window.__gf3d.score(c), cat);
  await sleep(400);
}
await sleep(800);
sa = await snap(a);
sb = await snap(b);
assert.equal(sa.over, true, 'host sees game over');
assert.equal(sb.over, true, 'guest sees game over');
assert.deepEqual(sa.totals[0], sb.totals[1], 'totals agree');
assert.deepEqual(sa.totals[1], sb.totals[0], 'totals agree');
const overlayA = (await a.textContent('body')).match(/You Win!|Opponent Wins|Tie Game!/)?.[0];
const overlayB = (await b.textContent('body')).match(/You Win!|Opponent Wins|Tie Game!/)?.[0];
console.log('endgame overlays:', overlayA, '/', overlayB, 'totals', sa.totals[0].total, sa.totals[1].total);
const mirror = { 'You Win!': 'Opponent Wins', 'Opponent Wins': 'You Win!', 'Tie Game!': 'Tie Game!' };
assert.equal(mirror[overlayA], overlayB, 'endgame overlay is from each local perspective');

// new game from the guest syncs to the host
await b.evaluate(() => document.getElementById('btn-reset').click());
await sleep(1000);
sa = await snap(a);
sb = await snap(b);
assert.equal(sa.over, false);
assert.equal(Object.keys(sa.scores[0]).length + Object.keys(sa.scores[1]).length, 0, 'host reset');
assert.equal(Object.keys(sb.scores[0]).length + Object.keys(sb.scores[1]).length, 0, 'guest reset');
assert.equal(sa.turn, 0);
assert.equal(sb.turn, 1);

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.match(await a.textContent('#status-pill'), /Disconnected/);
await a.evaluate(() => window.__gf3d.roll());
await sleep(300);
assert.equal((await snap(a)).rollsLeft, 3, 'read-only after disconnect');

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('YAHTZEE P2P E2E PASSED');

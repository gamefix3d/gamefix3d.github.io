import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5652/dominoes3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const snap = (p) => p.evaluate(() => {
  const g = window.__gf3d.game;
  const o = window.__gf3d.online;
  return {
    chain: g.chain.map((t) => `${t.a}${t.b}`).join(','),
    mine: g.hands[0].map((t) => t.id),
    oppCount: g.hands[1].length,
    oppHidden: g.hands[1].every((t) => t.a < 0),
    boneyard: g.boneyard.length,
    boneyardHidden: g.boneyard.every((t) => t.a < 0),
    turn: g.turn,
    winner: g.winner,
    draw: !!g.draw,
    passes: g.passes,
    pending: o.pendingDraw || o.pendingBlock,
    dealt: o.dealt,
    status: document.getElementById('status-pill').textContent,
  };
});

// roles, first turn, deal
await Promise.all([a, b].map((p) => p.waitForFunction(() => window.__gf3d.online.dealt, null, { timeout: 8000 })));
assert.equal(await a.evaluate(() => window.__gf3d.getRole()), 'host');
assert.equal(await b.evaluate(() => window.__gf3d.getRole()), 'guest');
let sa = await snap(a);
let sb = await snap(b);
assert.equal(sa.turn, 0, 'host moves first');
assert.equal(sb.turn, 1, 'guest waits');
assert.equal(sa.mine.length, 7);
assert.equal(sb.mine.length, 7);
assert.equal(sa.oppCount, 7);
assert.equal(sb.oppCount, 7);
assert.equal(sa.boneyard, 14);
assert.equal(sb.boneyard, 14);
assert.ok(sb.oppHidden && sb.boneyardHidden, 'guest holds no real opponent/boneyard tiles');
assert.deepEqual(sa.mine.filter((t) => sb.mine.includes(t)), [], 'hands are disjoint');
assert.match(sa.status, /Your turn/);
assert.match(sb.status, /Opponent/);
assert.match(await a.textContent('#boneyard-pill'), /Boneyard: 14 · Opponent: 7/);
// the guest page really renders only its own hand
assert.equal(await b.locator('#hand-list button').count(), 7);

// out-of-turn / illegal payloads are ignored
const hostTile = sa.mine[0].split('-').map(Number);
await b.evaluate(() => window.__gf3d.p2p.send('play', { tile: { a: 6, b: 6 }, side: 'right' }));
await b.evaluate(() => window.__gf3d.p2p.send('draw', null));
await b.evaluate(() => window.__gf3d.p2p.send('pass', { reveal: [] }));
await b.evaluate(() => window.__gf3d.p2p.send('play', { tile: 'junk' }));
await sleep(700);
sa = await snap(a);
assert.equal(sa.chain, '', 'host ignored out-of-turn guest play');
assert.equal(sa.boneyard, 14);
assert.equal(sa.turn, 0);
// the guest cannot play out of turn locally either
assert.equal(await b.evaluate(() => window.__gf3d.playTile(0, 'right')), false);

// host plays the first tile
assert.equal(await a.evaluate(() => window.__gf3d.playTile(0, 'right')), true);
await sleep(700);
sa = await snap(a);
sb = await snap(b);
assert.equal(sb.chain, sa.chain, 'chain synced');
assert.equal(sb.oppCount, 6);
assert.equal(sb.turn, 0);
assert.equal(sa.turn, 1);
assert.ok(sb.oppHidden);

// replaying the same (already played) tile as the host is rejected by the guest
await a.evaluate((t) => window.__gf3d.p2p.send('play', { tile: { a: t[0], b: t[1] }, side: 'left' }), hostTile);
await sleep(500);
assert.equal((await snap(b)).chain, sb.chain, 'guest rejected duplicate play');

// play on until the game ends; both sides must agree after every action
let guard = 0;
let sawGuestDraw = false;
let sawHostDraw = false;
while (guard++ < 120) {
  sa = await snap(a);
  if (sa.winner !== null) break;
  const mover = sa.turn === 0 ? a : b;
  const isHostMover = sa.turn === 0;
  const act = await mover.evaluate(() => {
    const g = window.__gf3d.game;
    const mv = g.playableMoves(0)[0];
    if (mv) { window.__gf3d.playTile(mv.index, mv.side); return 'play'; }
    if (g.boneyard.length > 0) { window.__gf3d.draw(); return 'draw'; }
    window.__gf3d.pass();
    return 'pass';
  });
  if (act === 'draw') { if (isHostMover) sawHostDraw = true; else sawGuestDraw = true; }
  await sleep(250);
  await Promise.all([a, b].map((p) => p.waitForFunction(() => !window.__gf3d.online.pendingDraw && !window.__gf3d.online.pendingBlock, null, { timeout: 5000 })));
  await sleep(150);
  sa = await snap(a);
  sb = await snap(b);
  assert.equal(sb.chain, sa.chain, `chain converged after ${act}`);
  assert.equal(sb.oppCount, sa.mine.length);
  assert.equal(sa.oppCount, sb.mine.length);
  assert.equal(sb.boneyard, sa.boneyard);
  assert.equal(sb.turn, sa.winner !== null ? sb.turn : 1 - sa.turn);
  if (sa.winner === null) assert.ok(sb.oppHidden && sb.boneyardHidden);
}
await sleep(500);
sa = await snap(a);
sb = await snap(b);
assert.notEqual(sa.winner, null, 'game finished on host');
assert.notEqual(sb.winner, null, 'game finished on guest');
if (!sa.draw) assert.equal(sb.winner, 1 - sa.winner, 'winners mirror');
assert.equal(sa.draw, sb.draw);
const title = async (p) => (await p.textContent('body')).match(/You Win!|Opponent Wins|Draw!/)?.[0];
const ta = await title(a);
const tb = await title(b);
console.log('draws seen (host/guest):', sawHostDraw, sawGuestDraw, '| overlays:', ta, '/', tb, '|', sa.status);
const mirror = { 'You Win!': 'Opponent Wins', 'Opponent Wins': 'You Win!', 'Draw!': 'Draw!' };
assert.equal(mirror[ta], tb, 'endgame overlay is from each local perspective');

// new game from the guest: host reshuffles and deals; guest is told only its own hand
await b.evaluate(() => document.getElementById('btn-reset').click());
await Promise.all([a, b].map((p) => p.waitForFunction(() => window.__gf3d.game.winner === null && window.__gf3d.game.chain.length === 0 && window.__gf3d.online.dealt, null, { timeout: 8000 })));
await sleep(300);
sa = await snap(a);
sb = await snap(b);
assert.equal(sa.turn, 0);
assert.equal(sb.turn, 1);
assert.equal(sa.mine.length, 7);
assert.equal(sb.mine.length, 7);
assert.equal(sa.boneyard, 14);
assert.equal(sb.boneyard, 14);
assert.ok(sb.oppHidden && sb.boneyardHidden);
assert.deepEqual(sa.mine.filter((t) => sb.mine.includes(t)), []);

// Scripted hidden-information scenario: boneyard draw (request/response), host draw (counts only), blocked game.
const T = (a, b) => ({ a, b, id: `${a}-${b}` });
const H = () => ({ a: -1, b: -1, id: 'hidden' });
await a.evaluate(([T0, T1, BY]) => {
  const g = window.__gf3d.game;
  g.chain = [{ a: 6, b: 6 }]; g.hands = [T0, T1]; g.boneyard = BY; g.turn = 1; g.passes = 0; g.winner = null; g.draw = false;
}, [[T(0, 0), T(0, 1)], [T(0, 2)], [T(1, 1), T(3, 6)]]);
await b.evaluate(([T1, n]) => {
  const g = window.__gf3d.game;
  const H = () => ({ a: -1, b: -1, id: 'hidden' });
  g.chain = [{ a: 6, b: 6 }]; g.hands = [T1, [H(), H()]]; g.boneyard = Array.from({ length: n }, H); g.turn = 0; g.passes = 0; g.winner = null; g.draw = false;
}, [[T(0, 2)], 2]);
assert.equal(await b.evaluate(() => window.__gf3d.draw()), true, 'guest asks for a tile');
await Promise.all([a, b].map((p) => p.waitForFunction(() => !window.__gf3d.online.pendingDraw, null, { timeout: 5000 })));
await sleep(500);
sa = await snap(a);
sb = await snap(b);
assert.deepEqual(sb.mine, ['0-2', '3-6'], 'guest received the real tile');
assert.equal(sb.boneyard, 1);
assert.equal(sa.boneyard, 1);
assert.equal(sa.oppCount, 2);
assert.ok(sb.oppHidden && sb.boneyardHidden, 'drawing does not reveal anything to the guest');
assert.equal(await b.evaluate(() => window.__gf3d.playTile(1, 'right')), true, 'guest plays the drawn 3-6');
await sleep(600);
sa = await snap(a);
sb = await snap(b);
assert.equal(sa.chain, sb.chain);
assert.equal(sa.chain, '66,63');
assert.equal(sa.turn, 0);
assert.equal(await a.evaluate(() => window.__gf3d.draw()), true, 'host draws the last tile');
await sleep(600);
sb = await snap(b);
assert.equal(sb.boneyard, 0, 'guest only learned the new counts');
assert.equal(sb.oppCount, 3);
assert.ok(sb.oppHidden);
assert.equal(await a.evaluate(() => window.__gf3d.pass()), true);
await sleep(500);
assert.equal(await b.evaluate(() => window.__gf3d.pass()), true, 'guest passes -> blocked game');
await Promise.all([a, b].map((p) => p.waitForFunction(() => window.__gf3d.game.winner !== null, null, { timeout: 5000 })));
sa = await snap(a);
sb = await snap(b);
assert.equal(sa.winner, 1, 'host sees guest as winner (2 pips vs 3)');
assert.equal(sb.winner, 0);
await sleep(400);
assert.equal(await title(a), 'Opponent Wins');
assert.equal(await title(b), 'You Win!');
console.log('blocked scenario:', sb.status);

// new game from the host
await a.evaluate(() => document.getElementById('btn-reset').click());
await sleep(800);
const sb2 = await snap(b);
assert.equal(sb2.mine.length, 7);
assert.equal(sb2.turn, 1);

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.match(await a.textContent('#status-pill'), /Disconnected/);
assert.equal(await a.evaluate(() => window.__gf3d.playTile(0, 'right')), false, 'read-only after disconnect');

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('DOMINOES P2P E2E PASSED');

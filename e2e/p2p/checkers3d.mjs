import { launchPair, sleep, hist, stateOf, turnOf, waitSynced, playRandomPlies, filterErrors } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5611/checkers3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

// roles: host = Red (moves first), guest = Black
assert.equal(await a.evaluate(() => window.__gf3d.getHumanSide()), 'r');
assert.equal(await b.evaluate(() => window.__gf3d.getHumanSide()), 'b');
assert.equal(await a.evaluate(() => window.__gf3d.getMode()), 'p2p');
assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /connected/i);

// guest cannot move out of turn (local input guard) and bogus payloads are ignored
await b.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
await b.evaluate(() => window.__gf3d.p2p.send('move', { from: [5, 0], to: [4, 1], path: [[5, 0], [4, 1]] }));
await b.evaluate(() => window.__gf3d.p2p.send('move', { garbage: true }));
await b.evaluate(() => window.__gf3d.p2p.send('move', null));
await sleep(800);
assert.equal(await hist(a), 0, 'host ignored out-of-turn/malformed payloads');
assert.equal(await hist(b), 0);

// host moves, guest receives
await a.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
await waitSynced(a, b, 1, 'host move');
assert.equal(await turnOf(b), 'b');

// host tries to move again out of turn; illegal remote payload for black (backwards step) is ignored
await a.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
await b.evaluate(() => window.__gf3d.p2p.send('move', { from: [2, 1], to: [1, 0], path: [[2, 1], [1, 0]] }));
await sleep(800);
assert.equal(await hist(a), 1, 'host ignored illegal guest move');

// guest replies
await b.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
await waitSynced(a, b, 2, 'guest move');

// multi-jump: Red double jump replays fully on the guest
const multiState = await a.evaluate(() => {
  // Red on square 30 can double-jump the Black men on 26 and 18 (standard 1-32 numbering)
  const cells = Array(32).fill('.');
  cells[30 - 1] = 'r'; cells[26 - 1] = 'b'; cells[18 - 1] = 'b'; cells[1 - 1] = 'b';
  return `${cells.join('')}:r`;
});
await Promise.all([a, b].map((p) => p.evaluate((st) => window.__gf3d.setState(st), multiState)));
await a.evaluate(() => {
  const m = window.__gf3d.legalMoves().find((x) => x.captures.length === 2);
  window.__gf3d.playMove(m);
});
await waitSynced(a, b, 1, 'multi-jump');
assert.equal(await b.evaluate(() => window.__gf3d.game.getPieceCounts().blackTotal), 1, 'guest replayed both captures');
assert.equal(await turnOf(b), 'b');

// random play converges
await a.click('#btn-new-game');
await waitSynced(a, b, 0, 'new game');
const played = await playRandomPlies(a, b, 24, { seed: 5 });
console.log('random plies played:', played);

// new game initiated by the guest propagates
await b.click('#btn-new-game');
await waitSynced(a, b, 0, 'guest new game');
assert.equal(await stateOf(a), await stateOf(b));

// undo is blocked online
await a.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
await waitSynced(a, b, 1, 'pre-undo');
await a.keyboard.press('z');
await sleep(300);
assert.equal(await hist(a), 1, 'undo disabled online');

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
// read-only after disconnect
await a.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
assert.equal(await hist(a), 1, 'read-only after disconnect');
// leaving online mode closes the session
await a.click('#mode-ai');
assert.equal(await a.evaluate(() => window.__gf3d.p2p.active), false);

const errs = filterErrors(errors);
console.log('errors:', errs);
assert.equal(errs.length, 0);
await browser.close();
console.log('CHECKERS P2P E2E PASSED');

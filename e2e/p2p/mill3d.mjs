import { launchPair, sleep, hist, stateOf, turnOf, waitSynced, playRandomPlies, filterErrors } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5613/mill3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

// roles: host = White (moves first), guest = Black
assert.equal(await a.evaluate(() => window.__gf3d.getHumanSide()), 'w');
assert.equal(await b.evaluate(() => window.__gf3d.getHumanSide()), 'b');
assert.equal(await a.evaluate(() => window.__gf3d.getMode()), 'p2p');
assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /connected/i);

// guest cannot move out of turn; bogus payloads are ignored by the host
await b.evaluate(() => window.__gf3d.playMove({ type: 'place', to: 0, remove: null }));
await b.evaluate(() => window.__gf3d.p2p.send('move', { type: 'place', to: 1, remove: null })); // wrong turn
await b.evaluate(() => window.__gf3d.p2p.send('move', { type: 'place', to: 99 }));
await b.evaluate(() => window.__gf3d.p2p.send('move', { type: 'teleport' }));
await b.evaluate(() => window.__gf3d.p2p.send('move', null));
await sleep(800);
assert.equal(await hist(a), 0, 'host ignored out-of-turn/malformed payloads');
assert.equal(await hist(b), 0);

// host places, guest receives; guest places; illegal payloads are ignored
await a.evaluate(() => window.__gf3d.playMove({ type: 'place', to: 0, remove: null }));
await waitSynced(a, b, 1, 'host place');
assert.equal(await turnOf(b), 'b');
await b.evaluate(() => window.__gf3d.p2p.send('move', { type: 'place', to: 0, remove: null })); // occupied
await b.evaluate(() => window.__gf3d.p2p.send('move', { type: 'move', from: 0, to: 1 })); // slide during placing phase
await sleep(600);
assert.equal(await hist(a), 1, 'host ignored illegal guest moves');
await b.evaluate(() => window.__gf3d.playMove({ type: 'place', to: 4, remove: null }));
await waitSynced(a, b, 2, 'guest place');

// mill with removal travels as ONE move; missing removal is rejected
const state = await a.evaluate(() => {
  const cells = Array(24).fill('.');
  cells[0] = 'w'; cells[1] = 'w'; // a7 d7 -> g7 (id 2) completes the top row
  cells[9] = 'b'; cells[10] = 'b'; // a4 b4
  return `${cells.join('')}:w:7:7`;
});
await Promise.all([a, b].map((p) => p.evaluate((st) => window.__gf3d.setState(st), state)));
await a.evaluate(() => window.__gf3d.p2p.send('move', { type: 'place', to: 2, remove: null })); // closes a mill but names no removal
await sleep(600);
assert.equal(await hist(b), 0, 'guest rejected a mill placement without removal');
await a.evaluate(() => window.__gf3d.playMove({ type: 'place', to: 2, remove: 9 }));
await waitSynced(a, b, 1, 'mill with removal');
assert.equal(await b.evaluate(() => window.__gf3d.game.board[9]), null, 'removed piece is gone on the guest');
assert.equal(await turnOf(b), 'b');

// random play (placing -> moving, mills included) converges
await a.click('#btn-new-game');
await waitSynced(a, b, 0, 'new game');
const played = await playRandomPlies(a, b, 34, { seed: 21 });
console.log('random plies played:', played, 'phase:', await a.evaluate(() => window.__gf3d.game.phaseOf('w')));

// new game initiated by the guest propagates
await b.click('#btn-new-game');
await waitSynced(a, b, 0, 'guest new game');

// undo is blocked online
await a.evaluate(() => window.__gf3d.playMove({ type: 'place', to: 3, remove: null }));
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
await a.evaluate(() => window.__gf3d.playMove({ type: 'place', to: 5, remove: null }));
assert.equal(await hist(a), 1, 'read-only after disconnect');
await a.click('#mode-ai');
assert.equal(await a.evaluate(() => window.__gf3d.p2p.active), false);

const errs = filterErrors(errors);
console.log('errors:', errs);
assert.equal(errs.length, 0);
await browser.close();
console.log('MILL P2P E2E PASSED');

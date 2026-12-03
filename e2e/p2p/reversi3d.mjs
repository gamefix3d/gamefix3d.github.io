import { launchPair, sleep, hist, stateOf, turnOf, waitSynced, playRandomPlies, filterErrors } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5612/reversi3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

// roles: host = Black (moves first), guest = White
assert.equal(await a.evaluate(() => window.__gf3d.getHumanSide()), 'b');
assert.equal(await b.evaluate(() => window.__gf3d.getHumanSide()), 'w');
assert.equal(await a.evaluate(() => window.__gf3d.getMode()), 'p2p');
assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /connected/i);

// guest cannot move out of turn; bogus payloads are ignored by the host
await b.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
await b.evaluate(() => window.__gf3d.p2p.send('move', { r: 2, c: 3 })); // legal for Black, but sent by White
await b.evaluate(() => window.__gf3d.p2p.send('move', { r: 'x', c: 99 }));
await b.evaluate(() => window.__gf3d.p2p.send('move', null));
await sleep(800);
assert.equal(await hist(a), 0, 'host ignored out-of-turn/malformed payloads');
assert.equal(await hist(b), 0);

// host moves, guest receives
await a.evaluate(() => window.__gf3d.playMove({ r: 2, c: 3 }));
await waitSynced(a, b, 1, 'host move');
assert.equal(await turnOf(b), 'w');

// illegal placement from the guest is ignored (occupied square), then a legal reply works
await b.evaluate(() => window.__gf3d.p2p.send('move', { r: 3, c: 3 }));
await sleep(600);
assert.equal(await hist(a), 1, 'host ignored illegal guest move');
await b.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
await waitSynced(a, b, 2, 'guest move');

// automatic pass: Black's h2 leaves White without a reply, so Black moves again on both sides
const passState = 'bbbbbbbwbbbbbbw.bbbwbwbbbbwbwwwbbwbwww.wbwwbwwwbbwwwww.bb.bbb..b:b';
await Promise.all([a, b].map((p) => p.evaluate((st) => window.__gf3d.setState(st), passState)));
await a.evaluate(() => window.__gf3d.playMove({ r: 1, c: 7 }));
await waitSynced(a, b, 1, 'pass move');
assert.equal(await turnOf(a), 'b', 'host still to move after the automatic pass');
assert.equal(await turnOf(b), 'b', 'guest agrees: Black still to move');
assert.equal(await b.evaluate(() => window.__gf3d.game.history[0].passed), true);

// random play converges, including whatever passes occur
await a.click('#btn-new-game');
await waitSynced(a, b, 0, 'new game');
const played = await playRandomPlies(a, b, 40, { seed: 9 });
console.log('random plies played:', played);

// new game initiated by the guest propagates
await b.click('#btn-new-game');
await waitSynced(a, b, 0, 'guest new game');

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
await a.evaluate(() => window.__gf3d.playMove(window.__gf3d.legalMoves()[0]));
assert.equal(await hist(a), 1, 'read-only after disconnect');
await a.click('#mode-ai');
assert.equal(await a.evaluate(() => window.__gf3d.p2p.active), false);

const errs = filterErrors(errors);
console.log('errors:', errs);
assert.equal(errs.length, 0);
await browser.close();
console.log('REVERSI P2P E2E PASSED');

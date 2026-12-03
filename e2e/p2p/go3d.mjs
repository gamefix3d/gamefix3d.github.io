import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5621/go3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-select', modeValue: 'online' });
console.log('connected, room', code);

const snap = (p) => p.evaluate(() => window.__gf3d.snapshot());
const waitFor = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 8000 });

// roles: host = Black(1), guest = White(2)
assert.equal(await a.evaluate(() => window.__gf3d.getMySide()), 1);
assert.equal(await b.evaluate(() => window.__gf3d.getMySide()), 2);
assert.equal(await a.evaluate(() => window.__gf3d.getMode()), 'online');
assert.equal(await b.evaluate(() => window.__gf3d.getMode()), 'online');
assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /Connected.*Black/);
assert.match(await b.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /Connected.*White/);

// guest's size selector is read-only; host's is editable
assert.equal(await b.evaluate(() => document.getElementById('size-select').disabled), true);
assert.equal(await a.evaluate(() => document.getElementById('size-select').disabled), false);

// host picks 13x13 -> guest mirrors it
await a.selectOption('#size-select', '13');
await waitFor(b, () => window.__gf3d.game.size === 13);
assert.equal(await b.evaluate(() => document.getElementById('size-select').value), '13');
assert.deepEqual(await snap(a), await snap(b));

// guest cannot move first (not their turn) and cannot inject a host-turn move
assert.equal(await b.evaluate(() => window.__gf3d.playMove(3, 3)), false);
await b.evaluate(() => window.__gf3d.p2p.send('move', { r: 3, c: 3 }));
await sleep(600);
assert.equal((await snap(a)).board.replaceAll(/[0/]/g, ''), '', 'host ignored out-of-turn payload');

// malformed / out of range payloads are ignored
await b.evaluate(() => window.__gf3d.p2p.send('move', { r: 99, c: 'x' }));
await b.evaluate(() => window.__gf3d.p2p.send('move', null));
await b.evaluate(() => window.__gf3d.p2p.send('newgame', { size: 7 }));
await sleep(600);
assert.equal((await snap(a)).size, 13);
assert.equal((await snap(b)).size, 13);

// host plays Black (0,1); guest sees it
assert.equal(await a.evaluate(() => window.__gf3d.playMove(0, 1)), true);
await waitFor(b, () => window.__gf3d.game.board[0][1] === 1);
// guest plays White (0,0); host sees it
assert.equal(await b.evaluate(() => window.__gf3d.playMove(0, 0)), true);
await waitFor(a, () => window.__gf3d.game.board[0][0] === 2);
// host captures with (1,0)
assert.equal(await a.evaluate(() => window.__gf3d.playMove(1, 0)), true);
await waitFor(b, () => window.__gf3d.game.board[0][0] === 0);
assert.deepEqual(await snap(a), await snap(b));
assert.equal((await snap(b)).captures[1], 1);

// undo is refused online
await b.click('#btn-undo');
assert.match(await b.evaluate(() => document.getElementById('toast').textContent), /not available in online/i);
assert.deepEqual(await snap(a), await snap(b));

// pass sync -> game end after two passes, scoring identical, overlay from local perspective
assert.equal(await b.evaluate(() => window.__gf3d.pass()), true);
await waitFor(a, () => window.__gf3d.game.passes === 1);
assert.equal(await a.evaluate(() => window.__gf3d.pass()), true);
await waitFor(b, () => window.__gf3d.game.over);
assert.deepEqual(await snap(a), await snap(b));
const score = (p) => p.evaluate(() => window.__gf3d.game.scoreGame());
assert.deepEqual(await score(a), await score(b));
assert.equal((await score(a)).winner, 1);
await sleep(800);
const overlay = (p) => p.evaluate(() => document.querySelector('.gf3d-eg-layer')?.textContent || '');
assert.match(await overlay(a), /Black Wins!/);
assert.match(await overlay(b), /Defeat/);

// after the end, moves are rejected
assert.equal(await b.evaluate(() => window.__gf3d.playMove(5, 5)), false);

// guest asks for a new game; host applies its own setup and broadcasts it
await b.click('.gf3d-eg-btn-primary'); // overlay "Play again" -> request
await waitFor(b, () => !window.__gf3d.game.over && window.__gf3d.game.board.every((r) => r.every((v) => v === 0)));
await waitFor(a, () => !window.__gf3d.game.over);
assert.deepEqual(await snap(a), await snap(b));
assert.equal((await snap(a)).size, 13);

// host-initiated new game after a move
await a.evaluate(() => window.__gf3d.playMove(6, 6));
await waitFor(b, () => window.__gf3d.game.board[6][6] === 1);
await a.click('#btn-reset');
await waitFor(b, () => window.__gf3d.game.board[6][6] === 0);
assert.deepEqual(await snap(a), await snap(b));

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.equal(await a.evaluate(() => window.__gf3d.playMove(2, 2)), false, 'read-only after disconnect');

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('GO P2P E2E PASSED');

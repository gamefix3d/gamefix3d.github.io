import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5622/hex3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-select', modeValue: 'online' });
console.log('connected, room', code);

const snap = (p) => p.evaluate(() => window.__gf3d.snapshot());
const waitFor = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 8000 });
const cells = (s) => s.board.replaceAll(/[0/]/g, '');

// roles: host = Red(1, first), guest = Blue(2)
assert.equal(await a.evaluate(() => window.__gf3d.getMySide()), 1);
assert.equal(await b.evaluate(() => window.__gf3d.getMySide()), 2);
assert.equal(await a.evaluate(() => window.__gf3d.getMode()), 'online');
assert.equal(await b.evaluate(() => window.__gf3d.getMode()), 'online');
assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /Connected.*Red/);
assert.match(await b.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /Connected.*Blue/);

// guest's size selector is read-only; host's is editable and authoritative
assert.equal(await b.evaluate(() => document.getElementById('size-select').disabled), true);
assert.equal(await a.evaluate(() => document.getElementById('size-select').disabled), false);
await a.selectOption('#size-select', '11');
await waitFor(b, () => window.__gf3d.game.size === 11);
assert.equal(await b.evaluate(() => document.getElementById('size-select').value), '11');
assert.deepEqual(await snap(a), await snap(b));

// guest cannot move first; an injected out-of-turn / malformed payload is ignored by the host
assert.equal(await b.evaluate(() => window.__gf3d.playMove(3, 3)), false);
await b.evaluate(() => window.__gf3d.p2p.send('move', { r: 3, c: 3 }));
await b.evaluate(() => window.__gf3d.p2p.send('move', { r: 99, c: 'x' }));
await b.evaluate(() => window.__gf3d.p2p.send('swap', null));
await b.evaluate(() => window.__gf3d.p2p.send('newgame', { size: 7 }));
await sleep(700);
assert.equal(cells(await snap(a)), '');
assert.equal((await snap(a)).size, 11);
assert.equal((await snap(b)).size, 11);

// Red opens at (2,5); guest sees it and the swap button; host does not
assert.equal(await a.evaluate(() => window.__gf3d.playMove(2, 5)), true);
await waitFor(b, () => window.__gf3d.game.board[2][5] === 1);
assert.equal(await b.evaluate(() => !document.getElementById('btn-swap').classList.contains('hidden')), true);
assert.equal(await a.evaluate(() => document.getElementById('btn-swap').classList.contains('hidden')), true);

// Blue swaps (pie rule): stone mirrors to (5,2) as Blue on both pages and Red is on turn
assert.equal(await b.evaluate(() => window.__gf3d.swap()), true);
await waitFor(a, () => window.__gf3d.game.swapped);
assert.deepEqual(await snap(a), await snap(b));
assert.equal(await a.evaluate(() => window.__gf3d.game.board[5][2]), 2);
assert.equal(await a.evaluate(() => window.__gf3d.game.board[2][5]), 0);
assert.equal((await snap(a)).turn, 1);

// undo is refused online
await b.click('#btn-undo');
assert.match(await b.evaluate(() => document.getElementById('toast').textContent), /not available in online/i);

// a second swap is rejected
await a.evaluate(() => window.__gf3d.p2p.send('swap', null));
await sleep(500);
assert.deepEqual(await snap(a), await snap(b));

// play to a Red win: column c=0, Blue plays on c=3 (never blocks)
for (let i = 0; i < 11; i++) {
  assert.equal(await a.evaluate((r) => window.__gf3d.playMove(r, 0), i), true);
  await waitFor(b, (r) => window.__gf3d.game.board[r][0] === 1, i);
  if (i < 10) {
    assert.equal(await b.evaluate((r) => window.__gf3d.playMove(r, 3), i), true);
    await waitFor(a, (r) => window.__gf3d.game.board[r][3] === 2, i);
  }
}
await waitFor(b, () => window.__gf3d.game.winner === 1);
assert.deepEqual(await snap(a), await snap(b));
await sleep(800);
const overlay = (p) => p.evaluate(() => document.querySelector('.gf3d-eg-layer')?.textContent || '');
assert.match(await overlay(a), /Red Wins!/);
assert.match(await overlay(b), /Defeat/);
assert.equal(await b.evaluate(() => window.__gf3d.playMove(9, 9)), false);

// guest asks for a new game via the overlay; host applies its setup and broadcasts it
await b.click('.gf3d-eg-btn-primary');
await waitFor(b, () => !window.__gf3d.game.winner && window.__gf3d.game.moveCount === 0);
await waitFor(a, () => !window.__gf3d.game.winner && window.__gf3d.game.moveCount === 0);
assert.deepEqual(await snap(a), await snap(b));
assert.equal((await snap(a)).size, 11);

// host-initiated new game after a move
await a.evaluate(() => window.__gf3d.playMove(6, 6));
await waitFor(b, () => window.__gf3d.game.board[6][6] === 1);
await a.click('#btn-reset');
await waitFor(b, () => window.__gf3d.game.moveCount === 0);
assert.deepEqual(await snap(a), await snap(b));

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.equal(await a.evaluate(() => window.__gf3d.playMove(2, 2)), false, 'read-only after disconnect');

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader|404/i.test(e)));
await browser.close();
console.log('HEX P2P E2E PASSED');

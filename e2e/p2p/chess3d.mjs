import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5601/chess3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const hist = (p) => p.evaluate(() => window.__gf3d.game.history.length);
const turn = (p) => p.evaluate(() => window.__gf3d.game.turn);
assert.equal(await a.evaluate(() => window.__gf3d.getHumanSide()), 'w');
assert.equal(await b.evaluate(() => window.__gf3d.getHumanSide()), 'b');

// white e2-e4 on host
await a.evaluate(() => window.__gf3d.playMove({ from: [6, 4], to: [4, 4] }));
await sleep(1500);
assert.equal(await hist(b), 1, 'guest received host move');
assert.equal(await turn(b), 'b');

// guest tries an illegal out-of-turn move for white (should be ignored by host)
await b.evaluate(() => window.__gf3d.p2p.send('move', { from: [6, 3], to: [4, 3] }));
await sleep(800);
assert.equal(await hist(a), 1, 'host ignored out-of-turn remote move');

// black e7-e5 on guest
await b.evaluate(() => window.__gf3d.playMove({ from: [1, 4], to: [3, 4] }));
await sleep(1500);
assert.equal(await hist(a), 2, 'host received guest move');
assert.equal(await turn(a), 'w');

// new game propagates
await a.click('#btn-new-game');
await sleep(1000);
assert.equal(await hist(b), 0, 'new game propagated');

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('CHESS P2P E2E PASSED');

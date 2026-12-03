import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5671/airhockey3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const st = (p) => p.evaluate(() => window.__gf3d.state());
const waitFor = (p, fn, arg, timeout = 8000) => p.waitForFunction(fn, arg, { timeout });

// roles: A hosts, B joined
assert.equal(await a.evaluate(() => window.__gf3d.p2p.role), 'host');
assert.equal(await b.evaluate(() => window.__gf3d.p2p.role), 'guest');
assert.match(await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /host/i);
assert.match(await b.evaluate(() => document.querySelector('[data-p2p="status"]').textContent), /guest/i);
assert.equal(await b.evaluate(() => getComputedStyle(document.getElementById('diff-select').parentElement).display), 'none', 'difficulty hidden online');

// snapshots reach the guest: puck placed on the host shows up mirrored on the guest
await a.evaluate(() => window.__gf3d.setPuck(1.2, -1.5, 0, 0));
await sleep(600);
await a.evaluate(() => window.__gf3d.setPuck(1.2, -1.5, 0, 0));
await waitFor(b, () => Math.abs(window.__gf3d.state().puck.x + 1.2) < 0.15 && Math.abs(window.__gf3d.state().puck.z - 1.5) < 0.15);
const gp = await st(b);
assert.ok(Math.abs(gp.puck.x + 1.2) < 0.15 && Math.abs(gp.puck.z - 1.5) < 0.15, `guest puck mirrored ${JSON.stringify(gp.puck)}`);
console.log('guest puck (mirrored):', gp.puck.x.toFixed(2), gp.puck.z.toFixed(2));

// guest mallet input (guest view, bottom half) moves the host's second mallet to the mirrored spot
await b.evaluate(() => window.__gf3d.moveMallet(1.4, 2.2));
await waitFor(a, () => { const s = window.__gf3d.state(); return Math.abs(s.p2.x + 1.4) < 0.05 && Math.abs(s.p2.z + 2.2) < 0.05; });
const hs = await st(a);
console.log('host p2 mallet:', hs.p2.x.toFixed(2), hs.p2.z.toFixed(2));
// ...and comes back to the guest in the snapshot (guest view: own mallet at +z)
await waitFor(b, () => { const s = window.__gf3d.state(); return Math.abs(s.p1.x - 1.4) < 0.1 && Math.abs(s.p1.z - 2.2) < 0.1; });

// anti-cheat: a forged out-of-half input is clamped to the guest half on the host
await b.evaluate(() => window.__gf3d.p2p.send('in', { x: 0, z: -1 }));
await sleep(500);
assert.ok((await st(a)).p2.z < 0, 'host second mallet stays in its own half');
await b.evaluate(() => window.__gf3d.p2p.send('in', { x: 'bad', z: null }));
await b.evaluate(() => window.__gf3d.p2p.send('snap', { q: 1 })); // wrong direction: ignored by host
await sleep(300);
await b.evaluate(() => window.__gf3d.moveMallet(0, 2.8));

// a goal updates the score on both clients (host scores in the far goal)
await a.evaluate(() => window.__gf3d.setPuck(0, -4.0, 0, -12));
await waitFor(a, () => window.__gf3d.state().scores[0] === 1);
await waitFor(b, () => window.__gf3d.state().scores[1] === 1);
assert.deepEqual((await st(a)).scores, [1, 0]);
assert.deepEqual((await st(b)).scores, [0, 1], 'guest sees the host goal as the opponent score');
assert.match(await a.textContent('#score-pill'), /You 1 : 0 Opponent/);
assert.match(await b.textContent('#score-pill'), /You 0 : 1 Opponent/);
console.log('goal synced:', await a.textContent('#score-pill'), '|', await b.textContent('#score-pill'));

// the guest scores in the host's goal (near goal, +z on the host)
await sleep(1500);
await a.evaluate(() => window.__gf3d.setPuck(0, 4.0, 0, 12));
await waitFor(b, () => window.__gf3d.state().scores[0] === 1);
await waitFor(a, () => window.__gf3d.state().scores[1] === 1);
assert.match(await b.textContent('#score-pill'), /You 1 : 1 Opponent/);

// first to 7: host wins -> endgame overlay from each local perspective
for (let i = 0; i < 6; i++) {
  await sleep(1300);
  await a.evaluate(() => window.__gf3d.setPuck(0, -4.0, 0, -12));
  await waitFor(a, (n) => window.__gf3d.state().scores[0] === n, i + 2);
}
await waitFor(b, () => window.__gf3d.state().winner === 1);
assert.equal((await st(a)).winner, 0);
await waitFor(a, () => document.querySelector('.gf3d-eg-layer'));
await waitFor(b, () => document.querySelector('.gf3d-eg-layer'));
assert.match(await a.textContent('.gf3d-eg-card'), /Victory/);
assert.match(await b.textContent('.gf3d-eg-card'), /Opponent Wins/);
console.log('endgame overlays: host Victory / guest Opponent Wins');

// guest requests a rematch from the overlay -> host resets and broadcasts
await b.evaluate(() => document.getElementById('btn-reset').click());
await waitFor(a, () => window.__gf3d.state().scores.every((n) => n === 0) && window.__gf3d.state().winner === null);
await waitFor(b, () => window.__gf3d.state().scores.every((n) => n === 0) && window.__gf3d.state().winner === null);
await waitFor(b, () => !document.querySelector('.gf3d-eg-layer'));
await waitFor(a, () => !document.querySelector('.gf3d-eg-layer'));
console.log('rematch synced');

// host starts a new game mid-match
await a.evaluate(() => window.__gf3d.setPuck(0, -4.0, 0, -12));
await waitFor(b, () => window.__gf3d.state().scores[1] === 1);
await a.click('#btn-reset');
await waitFor(b, () => window.__gf3d.state().scores.every((n) => n === 0));

// disconnect: sim freezes, status text shown
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.match(await a.textContent('#status-pill'), /paused/i);
const frozen = await st(a);
await a.evaluate(() => window.__gf3d.setPuck(0, 0, 3, 3));
await sleep(500);
const after = await st(a);
assert.equal(after.puck.x, 0, 'simulation frozen after disconnect');

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('AIRHOCKEY3D P2P E2E PASSED');

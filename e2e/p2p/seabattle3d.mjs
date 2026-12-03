import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5661/seabattle3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const ev = (p, fn, arg) => p.evaluate(fn, arg);
const phase = (p) => ev(p, () => window.__gf3d.game.phase);
const turn = (p) => ev(p, () => window.__gf3d.game.turn);
const shots = (p, side) => ev(p, (s) => JSON.stringify(window.__gf3d.game.sides[s].shotsGrid), side);
const shipCells = (p) => ev(p, () => window.__gf3d.game.sides.player.ships.flatMap((s) => s.cells));

assert.equal(await ev(a, () => window.__gf3d.getRole()), 'host');
assert.equal(await ev(b, () => window.__gf3d.getRole()), 'guest');
assert.equal(await ev(a, () => window.__gf3d.getMode()), 'p2p');
assert.equal(await ev(b, () => window.__gf3d.getMode()), 'p2p');
assert.equal(await phase(a), 'setup');
assert.equal(await phase(b), 'setup');

// Out-of-phase "fire" must be ignored while still deploying
await b.evaluate(() => window.__gf3d.p2p.send('fire', { r: 0, c: 0 }));
await sleep(500);
assert.equal(await shots(a, 'player'), JSON.stringify(Array.from({ length: 10 }, () => Array(10).fill(null))), 'fire before battle ignored');

// Both deploy; guest first, host second -> battle starts
await b.evaluate(() => { window.__gf3d.randomizeFleet(); window.__gf3d.ready(); });
await sleep(600);
assert.equal(await phase(b), 'setup', 'guest waits for the host');
assert.equal(await phase(a), 'setup');
await a.evaluate(() => { window.__gf3d.randomizeFleet(); window.__gf3d.ready(); });
await sleep(1000);
assert.equal(await phase(a), 'battle');
assert.equal(await phase(b), 'battle');
assert.equal(await turn(a), 'player', 'host fires first');
assert.equal(await turn(b), 'enemy');

// Each client only knows its own fleet
assert.equal(await ev(a, () => window.__gf3d.game.sides.enemy.ships.length), 0);
assert.equal(await ev(b, () => window.__gf3d.game.sides.enemy.ships.length), 0);

// Guest tries to fire out of turn -> nothing happens
await b.evaluate(() => window.__gf3d.fire(0, 0));
await b.evaluate(() => window.__gf3d.p2p.send('fire', { r: 0, c: 0 }));
await sleep(800);
assert.equal(await shots(a, 'player'), JSON.stringify(Array.from({ length: 10 }, () => Array(10).fill(null))), 'out-of-turn fire ignored');

// Host fires at a known ship cell of the guest (read via test hook) -> result converges
const bShips = await shipCells(b);
await a.evaluate((c) => window.__gf3d.fire(c.r, c.c), bShips[0]);
await sleep(2500);
const aEnemy = await shots(a, 'enemy');
const bPlayer = await shots(b, 'player');
assert.equal(aEnemy, bPlayer, 'attacker board == defender fleet board');
assert.notEqual(JSON.parse(aEnemy)[bShips[0].r][bShips[0].c], null);
assert.equal(await turn(a), 'enemy');
assert.equal(await turn(b), 'player');

// Invalid: out of range and repeated shot
await a.evaluate(() => window.__gf3d.p2p.send('fire', { r: 12, c: 3 }));
await a.evaluate((c) => window.__gf3d.p2p.send('fire', { r: c.r, c: c.c }), bShips[0]);
await sleep(600);
assert.equal(await ev(b, () => window.__gf3d.game.history.length), 1, 'invalid/repeated/out-of-turn fire ignored by guest');

// Guest answers with a miss at a cell with no host ship, then play on until someone wins
const aShips = new Set((await shipCells(a)).map((c) => `${c.r},${c.c}`));
const free = [];
for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) if (!aShips.has(`${r},${c}`)) free.push({ r, c });
let hostTargets = bShips.slice(1);
let guestIdx = 0;
await b.evaluate((c) => window.__gf3d.fire(c.r, c.c), free[guestIdx++]);
await sleep(2200);
assert.equal(await shots(b, 'enemy'), await shots(a, 'player'));

// Host sinks the whole guest fleet; guest only misses
for (const cell of hostTargets) {
  if ((await phase(a)) === 'gameover') break;
  await a.waitForFunction(() => window.__gf3d.game.turn === 'player', null, { timeout: 8000 });
  await a.waitForFunction(() => !document.querySelector('#busy') || document.querySelector('#busy').classList.contains('hidden'), null, { timeout: 8000 });
  await a.evaluate((c) => window.__gf3d.fire(c.r, c.c), cell);
  await b.waitForFunction(() => window.__gf3d.game.turn === 'player' || window.__gf3d.game.phase === 'gameover', null, { timeout: 8000 });
  if ((await phase(b)) === 'gameover') break;
  await sleep(1800);
  await b.waitForFunction(() => document.querySelector('#busy')?.classList.contains('hidden'), null, { timeout: 8000 });
  await b.evaluate((c) => window.__gf3d.fire(c.r, c.c), free[guestIdx++]);
  await sleep(1800);
}
await sleep(2500);
assert.equal(await phase(a), 'gameover');
assert.equal(await phase(b), 'gameover');
assert.equal(await ev(a, () => window.__gf3d.game.winner), 'player', 'host wins');
assert.equal(await ev(b, () => window.__gf3d.game.winner), 'enemy');
assert.equal(await shots(a, 'enemy'), await shots(b, 'player'), 'final boards identical');
assert.equal(await ev(b, () => window.__gf3d.game.sides.enemy.ships.length), 5, 'loser sees the winner fleet after reveal');
const eg = (p) => p.evaluate(() => document.querySelector('.gf3d-eg-layer')?.textContent || '');
assert.match(await eg(a), /Victory/i);
assert.match(await eg(b), /Defeat/i);

// New battle syncs to both sides
await a.click('#btn-new-game');
await sleep(1200);
assert.equal(await phase(a), 'setup');
assert.equal(await phase(b), 'setup', 'new game propagated');
assert.equal(await ev(b, () => window.__gf3d.game.sides.player.ships.length), 0);

// Disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('SEABATTLE P2P E2E PASSED');

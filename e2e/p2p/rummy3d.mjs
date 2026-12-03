import { launchPair, sleep } from './lib.mjs';
import assert from 'node:assert/strict';

const url = process.argv[2] || 'http://localhost:5662/rummy3d/';
const { browser, a, b, code, errors } = await launchPair(url, { modeSelector: '#mode-p2p' });
console.log('connected, room', code);

const snap = (p) => p.evaluate(() => {
  const g = window.__gf3d.game;
  return {
    discard: g.discard.map((c) => c.id),
    stock: g.stock.length,
    stockHidden: g.stock.every((c) => c.hidden) || !g.hiddenOpponent,
    mine: g.hands[0].map((c) => c.id),
    opp: g.hands[1].length,
    oppIds: g.hands[1].filter((c) => !c.hidden).map((c) => c.id),
    turn: g.turn,
    phase: g.phase,
    winner: g.winner,
    scores: [...g.scores],
    melds: g.tableMelds.map((m) => m.cards.map((c) => c.id)),
  };
});
const waitFor = (p, fn, arg) => p.waitForFunction(fn, arg, { timeout: 10000 });

// connection + roles
assert.equal(await a.evaluate(() => window.__gf3d.getRole()), 'host');
assert.equal(await b.evaluate(() => window.__gf3d.getRole()), 'guest');
assert.equal(await a.evaluate(() => window.__gf3d.getMode()), 'p2p');
assert.equal(await b.evaluate(() => window.__gf3d.getMode()), 'p2p');

// the host deals; the guest receives only its own hand and counts
await waitFor(b, () => window.__gf3d.game.hands[0].length === 10);
let sa = await snap(a);
let sb = await snap(b);
assert.equal(sa.mine.length, 10);
assert.equal(sb.mine.length, 10);
assert.equal(sa.opp, 10);
assert.equal(sb.opp, 10);
assert.equal(sa.stock, 31);
assert.equal(sb.stock, 31);
assert.deepEqual(sa.discard, sb.discard);
assert.ok(!sa.mine.some((id) => sb.mine.includes(id)), 'hands are disjoint');
assert.equal(sb.stockHidden, true, 'guest does not know the stock');
const guestJson = await b.evaluate(() => JSON.stringify(window.__gf3d.game));
for (const id of sa.mine) assert.ok(!guestJson.includes(`"${id}"`), `host card ${id} leaked to the guest`);
assert.equal(sa.turn, 0, 'host plays first');
assert.equal(sb.turn, 1);
assert.equal(await a.isDisabled('#btn-draw-stock'), false);
assert.equal(await b.isDisabled('#btn-draw-stock'), true);

// guest acting out of turn is ignored by the host
await b.evaluate(() => window.__gf3d.p2p.send('draw', { source: 'discard' }));
await b.evaluate(() => window.__gf3d.p2p.send('discard', { card: { rank: 5, suit: 'spades', id: '5-spades' } }));
await b.evaluate(() => window.__gf3d.p2p.send('meld', { cards: 'nope' }));
await sleep(700);
sa = await snap(a);
assert.equal(sa.opp, 10);
assert.equal(sa.turn, 0);
assert.equal(sa.discard.length, 1);

// host draws from stock (hidden for the guest) and discards
await a.click('#btn-draw-stock');
await waitFor(b, () => window.__gf3d.game.hands[1].length === 11);
sb = await snap(b);
assert.equal(sb.stock, 30);
assert.equal(sb.oppIds.length, 0, 'guest does not learn the drawn card');
const hostDiscard = (await snap(a)).mine[0];
assert.equal(await a.evaluate((id) => window.__gf3d.discard(id), hostDiscard), true);
await waitFor(b, (id) => window.__gf3d.game.discard.at(-1).id === id && window.__gf3d.game.turn === 0, hostDiscard);

// guest draws from stock: request/response, host knows what it sent
await b.click('#btn-draw-stock');
await waitFor(b, () => window.__gf3d.game.hands[0].length === 11);
sa = await snap(a);
sb = await snap(b);
assert.deepEqual([...sa.mine].length, 10);
assert.equal(sa.stock, 29);
assert.equal(sb.stock, 29);
const hostSeesGuest = await a.evaluate(() => window.__gf3d.game.hands[1].map((c) => c.id));
assert.deepEqual([...hostSeesGuest].sort(), [...sb.mine].sort(), 'host and guest agree on the guest hand');

// guest discards -> host applies; then host takes the public discard
const guestDiscard = sb.mine[0];
assert.equal(await b.evaluate((id) => window.__gf3d.discard(id), guestDiscard), true);
await waitFor(a, (id) => window.__gf3d.game.discard.at(-1).id === id && window.__gf3d.game.turn === 0, guestDiscard);
await a.click('#btn-draw-discard');
await waitFor(b, (id) => window.__gf3d.game.hands[1].some((c) => c.id === id), guestDiscard);
sa = await snap(a);
sb = await snap(b);
assert.deepEqual(sa.discard, sb.discard);
assert.equal(sa.opp, sb.mine.length);
assert.equal(sb.opp, sa.mine.length);

// invalid forged discard of a card the host just took (the guest cannot know it) from the wrong turn is ignored
await b.evaluate(() => window.__gf3d.p2p.send('discard', { card: { rank: 1, suit: 'hearts', id: '1-hearts' } }));
await sleep(500);
assert.equal((await snap(a)).discard.length, sa.discard.length);

// finish this turn; both sides stay in step
const toDiscard = sa.mine.find((id) => id !== guestDiscard);
assert.equal(await a.evaluate((id) => window.__gf3d.discard(id), toDiscard), true);
await waitFor(b, (id) => window.__gf3d.game.discard.at(-1).id === id, toDiscard);
sa = await snap(a);
sb = await snap(b);
assert.deepEqual(sa.discard, sb.discard);
assert.equal(sa.stock, sb.stock);
assert.equal(sa.turn, 1 - sb.turn);

// Next Hand requested by the guest: the host deals a new hand, each side only gets its own cards
const oldHostHand = sa.mine.join();
await b.click('#btn-new-game');
await waitFor(a, (old) => window.__gf3d.game.hands[0].map((c) => c.id).join() !== old && window.__gf3d.game.turn === 0, oldHostHand);
await waitFor(b, () => window.__gf3d.game.hands[0].length === 10 && window.__gf3d.game.turn === 1);
sa = await snap(a);
sb = await snap(b);
assert.deepEqual(sa.discard, sb.discard);
assert.equal(sa.stock, 31);
assert.equal(sb.stock, 31);
assert.deepEqual([...await a.evaluate(() => window.__gf3d.game.hands[1].map((c) => c.id))].sort(), [...sb.mine].sort());
assert.equal(sa.melds.length + sb.melds.length, 0);
assert.deepEqual(sa.scores, [sb.scores[1], sb.scores[0]]);

// host-initiated Next Hand works too
await a.click('#btn-new-game');
await waitFor(b, (old) => window.__gf3d.game.hands[0].map((c) => c.id).join() !== old, sb.mine.join());
sa = await snap(a);
sb = await snap(b);
assert.deepEqual(sa.discard, sb.discard);
assert.equal(sa.turn, 0);
assert.equal(sb.turn, 1);

// disconnect handling
await b.click('[data-p2p="leave"]');
await sleep(1500);
const statusA = await a.evaluate(() => document.querySelector('[data-p2p="status"]').textContent);
console.log('host status after guest leaves:', statusA);
assert.match(statusA, /disconnected/i);
assert.equal(await a.isDisabled('#btn-draw-stock'), true, 'table is read-only after disconnect');

console.log('errors:', errors.filter((e) => !/WebGL|PCF|GPU|swiftshader/i.test(e)));
await browser.close();
console.log('RUMMY P2P E2E PASSED');

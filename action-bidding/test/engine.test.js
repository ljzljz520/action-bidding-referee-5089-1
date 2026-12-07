'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const E = require(path.join(__dirname, '..', 'src', 'engine.js'));
const oracle = require(path.join(__dirname, '..', 'tools', 'oracle.js'));
const practice = require(path.join(__dirname, '..', 'data', 'practice-scenario.js'));
const catalog = require(path.join(__dirname, '..', 'data', 'scenarios.js'));
const sample = require(path.join(__dirname, '..', 'data', 'market-sample.js'));

function wallets(run) {
  return Object.fromEntries(Object.entries(run.session.state.players).map(([id, p]) => [id, p.chips]));
}
function variantRun(scenarioId, variantId) {
  const sc = catalog.getScenario(scenarioId);
  const v = catalog.getVariant(sc, variantId);
  return E.runRecord(sc.market, v.events);
}

test('SHA-256 承诺原语与 node:crypto 一致', () => {
  for (const s of ['', 'abc', '行动竞价|两轮暗标集市', 'x'.repeat(500)]) {
    assert.equal(E.sha256Hex(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
  }
});

test('承诺可验密且篡改价格即失败', () => {
  const s = new E.MarketSession(practice.market);
  const ev = s.submitBid({ roundId: 'r1', playerId: 'P1', price: 40, bidId: 'tamper-1', nonce: 'n1', at: '10:00:00' });
  assert.ok(ev.effect.accepted);
  assert.equal(E.verifyBidCommitment(s.state.bids['tamper-1'], practice.market.id), true);
  s.state.bids['tamper-1'].price = 41;
  assert.equal(E.verifyBidCommitment(s.state.bids['tamper-1'], practice.market.id), false);
});

test('练习场景：引擎 / 人工参照 / 独立预言机三方一致', () => {
  const r = E.runRecord(practice.market, practice.events);
  const ref = practice.reference;
  const r1 = r.rounds[0];
  assert.deepEqual(r1.lockSequence.map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price]),
    ref.lockSequence.map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price]));
  assert.deepEqual(r1.revealSequence.map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify]),
    ref.revealSequence.map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify]));
  assert.equal(r1.result.adjudication.winnerBidId, 'p-b2');
  assert.equal(r1.result.adjudication.tieDecision.flagHolderId, 'P1');
  assert.deepEqual(wallets(r), ref.finalWallets);
  assert.equal(r.summary.pot, 55);
  assert.ok(r.summary.conservationOk && r.summary.commitmentsAllOk);

  const ora = oracle.derive(practice.market, practice.events);
  assert.equal(ora.results.r1.winnerBidId, 'p-b2');
  assert.deepEqual(ora.wallets, ref.finalWallets);
  assert.ok(ora.conservationOk);
});

test('S1 两种到达顺序：交错不改变裁决与资金，且无重复退款', () => {
  const a = variantRun('S1', 'A-withdraw-first');
  const b = variantRun('S1', 'B-bid-first');
  for (const r of [a, b]) {
    const res = r.rounds[0].result;
    assert.equal(res.adjudication.winnerBidId, 's1-b2');
    assert.equal(res.adjudication.winnerPlayerId, 'P1');
    assert.equal(r.summary.pot, 90);
    assert.deepEqual(wallets(r), { P1: 30, P2: 120, P3: 100 });
    assert.ok(r.summary.conservationOk && r.summary.commitmentsAllOk);
  }
  const ledA = Object.fromEntries(a.rounds[0].ledger.map((l) => [l.bidId, l]));
  const ledB = Object.fromEntries(b.rounds[0].ledger.map((l) => [l.bidId, l]));
  assert.equal(ledA['s1-b1'].outcome, 'withdrawn-returned');
  assert.equal(ledB['s1-b1'].outcome, 'superseded-returned');
  assert.equal(ledA['s1-b1'].returnedAmount, 60);
  assert.equal(ledB['s1-b1'].returnedAmount, 60);
  const wB = b.events.find((e) => e.type === 'WITHDRAW');
  assert.equal(wB.effect.accepted, false);
  assert.match(wB.effect.reason, /superseded/);
  assert.deepEqual(wallets(a), wallets(b));
  assert.equal(a.rounds[0].lockSequence.find((x) => x.bidId === 's1-b2').seq, 4);
  assert.equal(b.rounds[0].lockSequence.find((x) => x.bidId === 's1-b2').seq, 3);
});

test('S2 同价换序：序列互换而旗标胜者与对账不变', () => {
  const a = variantRun('S2', 'A-before-then-at');
  const b = variantRun('S2', 'B-swapped');
  assert.deepEqual(a.rounds[0].lockSequence.map((x) => x.bidId), ['s2-p1', 's2-p2', 's2-p3']);
  assert.deepEqual(b.rounds[0].lockSequence.map((x) => x.bidId), ['s2-p1', 's2-p3', 's2-p2']);
  assert.deepEqual(b.rounds[0].revealSequence.map((x) => x.bidId), ['s2-p1', 's2-p3', 's2-p2']);
  for (const r of [a, b]) {
    assert.equal(r.rounds[0].result.adjudication.winnerBidId, 's2-p2');
    assert.equal(r.rounds[0].result.adjudication.tieDecision.flagHolderId, 'P2');
    assert.deepEqual(wallets(r), { P1: 120, P2: 32, P3: 120 });
    assert.ok(r.summary.conservationOk);
  }
  const d = E.diffLockOrders(a.rounds[0].lockSequence, b.rounds[0].lockSequence);
  assert.ok(d.reorder);
});

test('S3 撤回与揭晓同刻：逾期撤回不影响冻结裁决，输家保留筹码', () => {
  const a = variantRun('S3', 'A-withdraw-then-reveal');
  const b = variantRun('S3', 'B-reveal-then-withdraw');
  for (const r of [a, b]) {
    assert.equal(r.rounds[0].result.adjudication.winnerBidId, 's3-p2');
    assert.equal(wallets(r).P3, 100);
    const p3 = r.rounds[0].ledger.find((l) => l.bidId === 's3-p3');
    assert.equal(p3.returnedAmount, 80);
    assert.equal(p3.consumedAmount, 0);
    assert.equal(p3.outcome, 'loser-refunded');
    assert.ok(r.summary.conservationOk);
  }
  const wA = a.events.find((e) => e.type === 'WITHDRAW');
  const wB = b.events.find((e) => e.type === 'WITHDRAW');
  assert.equal(wA.effect.late, true);
  assert.match(wA.effect.reason, /冻结后到达/);
  assert.match(wB.effect.reason, /揭标后到达/);
  const wEv = a.events.find((e) => e.key === 's3-w');
  const rEv = a.events.find((e) => e.key === 's3-reveal');
  assert.equal(wEv.at, rEv.at);
});

test('S4 截止刻两份同价：事先旗标决定中标者，与到达次序无关', () => {
  const a = variantRun('S4', 'A-p1-first');
  const b = variantRun('S4', 'B-p3-first');
  assert.deepEqual(a.rounds[0].lockSequence.map((x) => x.bidId), ['s4-p1', 's4-p3']);
  assert.deepEqual(b.rounds[0].lockSequence.map((x) => x.bidId), ['s4-p3', 's4-p1']);
  for (const r of [a, b]) {
    const adj = r.rounds[0].result.adjudication;
    assert.equal(adj.tieBroken, true);
    assert.equal(adj.tieDecision.flagHolderId, 'P3');
    assert.equal(adj.winnerPlayerId, 'P3');
    assert.deepEqual(wallets(r), { P1: 120, P2: 120, P3: 30 });
  }
});

test('真实小样：两轮人工标注序列逐条匹配，旗标轮转改判 r2 平手', () => {
  const r = E.runRecord(sample.market, sample.events);
  assert.deepEqual(wallets(r), sample.expected.finalWallets);
  assert.equal(r.summary.pot, 258);
  assert.ok(r.summary.conservationOk && r.summary.commitmentsAllOk);
  for (const rid of ['r1', 'r2']) {
    const round = r.rounds.find((x) => x.id === rid);
    assert.deepEqual(round.lockSequence.map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price]),
      sample.manualLockOrder[rid].map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price]));
    assert.deepEqual(round.revealSequence.map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify]),
      sample.manualRevealOrder[rid].map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify]));
  }
  const r2 = r.rounds.find((x) => x.id === 'r2');
  assert.equal(r2.result.adjudication.winnerBidId, 'm-r2-p3-2');
  assert.equal(r2.result.adjudication.tieDecision.flagHolderId, 'P2');
  assert.equal(r2.result.flagRotatedTo.holderId, 'P3');

  const mut = sample.mutations['sample-r2-swap'];
  const swapped = E.runRecord(sample.market, catalog.swapOrder(sample.events, mut.keys[0], mut.keys[1]));
  const sr2 = swapped.rounds.find((x) => x.id === 'r2');
  assert.deepEqual(sr2.lockSequence.map((x) => x.bidId), mut.expectedAfterSwap.lockOrderR2);
  assert.equal(sr2.result.adjudication.winnerBidId, 'm-r2-p3-2');
  assert.deepEqual(wallets(swapped), sample.expected.finalWallets);
});

test('所有对比预设均可运行且 A/B 守恒', () => {
  for (const p of catalog.COMPARE_PRESETS) {
    let ra; let rb; let rid = p.roundId || 'r1';
    if (p.scenarioId) {
      const sc = catalog.getScenario(p.scenarioId);
      ra = E.runRecord(sc.market, catalog.getVariant(sc, p.variantA).events);
      rb = E.runRecord(sc.market, catalog.getVariant(sc, p.variantB).events);
    } else {
      const mut = sample.mutations[p.sampleMutation];
      ra = E.runRecord(sample.market, sample.events);
      rb = E.runRecord(sample.market, catalog.swapOrder(sample.events, mut.keys[0], mut.keys[1]));
    }
    assert.ok(ra.summary.conservationOk && rb.summary.conservationOk, p.id + ' 守恒');
    const d = E.diffLockOrders(ra.rounds.find((x) => x.id === rid).lockSequence, rb.rounds.find((x) => x.id === rid).lockSequence);
    assert.ok(d.rows.length > 0, p.id + ' 生成 diff 行');
  }
});

test('冻结隔离：冻结后的事件不改变裁决', () => {
  const s = new E.MarketSession(catalog.defaultMarket);
  s.submitBid({ roundId: 'r1', playerId: 'P1', price: 100, bidId: 'iso-1', at: '20:00:00' });
  s.submitBid({ roundId: 'r1', playerId: 'P2', price: 90, bidId: 'iso-2', at: '20:00:01' });
  s.freezeRound('r1', '20:00:02');
  s.submitBid({ roundId: 'r1', playerId: 'P3', price: 999, bidId: 'iso-late', at: '20:00:03' });
  const lateEv = s.state.events[s.state.events.length - 1];
  assert.equal(lateEv.effect.accepted, false);
  s.revealRound('r1', '20:05:00');
  assert.equal(s.round('r1').result.adjudication.winnerBidId, 'iso-1');
});

test('会话序列化水合后状态与守恒保持', () => {
  const s = new E.MarketSession(catalog.defaultMarket);
  s.submitBid({ roundId: 'r1', playerId: 'P1', price: 100, bidId: 'persist-1' });
  s.freezeRound('r1');
  s.revealRound('r1');
  const restored = E.MarketSession.hydrate(s.serialize());
  assert.equal(restored.round('r1').status, 'revealed');
  assert.ok(restored.marketSummary().conservationOk);
  assert.equal(restored.round('r1').result.adjudication.winnerBidId, 'persist-1');
});

test('筹码不足与重复在标报价被拒绝', () => {
  const s = new E.MarketSession({
    id: 'edge', players: [{ id: 'A', name: 'A', chips: 5 }],
    seats: [{ id: 'S', label: 'S' }], rounds: [{ id: 'r', seatId: 'S' }], tie: { order: ['A'] }
  });
  assert.match(s.submitBid({ roundId: 'r', playerId: 'A', price: 10, bidId: 'e1' }).effect.reason, /筹码不足/);
  assert.ok(s.submitBid({ roundId: 'r', playerId: 'A', price: 5, bidId: 'e2' }).effect.accepted);
  const dup = s.submitBid({ roundId: 'r', playerId: 'A', price: 1, bidId: 'e3' });
  assert.equal(dup.effect.accepted, false);
  assert.match(dup.effect.reason, /第二次报价/);
});

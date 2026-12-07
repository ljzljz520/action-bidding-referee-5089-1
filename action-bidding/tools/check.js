/*
 * 全量核对：练习参照（人工值 vs 引擎 vs 独立预言机）、S1–S4 两顺序、
 * 真实小样人工标注、小样单输入变异、对比序列差异。
 * 用法：node tools/check.js   （失败时退出码 1）
 */
'use strict';

const path = require('path');
const crypto = require('crypto');
const E = require(path.join(__dirname, '..', 'src', 'engine.js'));
const oracle = require(path.join(__dirname, 'oracle.js'));
const practice = require(path.join(__dirname, '..', 'data', 'practice-scenario.js'));
const catalog = require(path.join(__dirname, '..', 'data', 'scenarios.js'));
const sample = require(path.join(__dirname, '..', 'data', 'market-sample.js'));
const incident = require(path.join(__dirname, '..', 'data', 'proxy-incident.js'));

let failures = 0;
let checks = 0;
function ok(cond, msg) {
  checks += 1;
  if (cond) { console.log('  ✓ ' + msg); }
  else { failures += 1; console.error('  ✗ ' + msg); }
}
function eq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  ok(a === b, msg + (a === b ? '' : '\n      期望: ' + b + '\n      实际: ' + a));
}
function section(title) { console.log('\n=== ' + title + ' ==='); }

/* SHA-256 与 Node 标准库交叉验证（承诺原语可信） */
section('0. 承诺哈希原语交叉验证');
{
  const payload = 'M|r|b|P1|90|nonce-x';
  const got = E.sha256Hex(payload);
  const want = crypto.createHash('sha256').update(payload).digest('hex');
  eq(got, want, '内置 SHA-256 与 node:crypto 一致');
}

/* ---------------- 练习场景：人工参照 vs 引擎 vs 预言机 ---------------- */
section('1. 练习场景参照值（独立推导三方核对）');
{
  const r = E.runRecord(practice.market, practice.events);
  const ref = practice.reference;
  const r1 = r.rounds[0];

  eq(r1.lockSequence.map((x) => ({ index: x.index, seq: x.seq, bidId: x.bidId, playerId: x.playerId, playerName: x.playerName, publicAt: x.publicAt, price: x.price })),
    ref.lockSequence, '引擎锁价序列 == 人工参照');
  eq(r1.revealSequence.map((x) => ({ revealIndex: x.revealIndex, bidId: x.bidId, playerId: x.playerId, playerName: x.playerName, publicAt: x.publicAt, price: x.price, verify: x.verify })),
    ref.revealSequence, '引擎揭价序列 == 人工参照');
  eq({ winnerBidId: r1.result.adjudication.winnerBidId, winnerPlayerId: r1.result.adjudication.winnerPlayerId, winnerPrice: r1.result.adjudication.winnerPrice, seatId: r1.result.adjudication.seatId, tieBroken: r1.result.adjudication.tieBroken },
    { winnerBidId: ref.adjudication.winnerBidId, winnerPlayerId: ref.adjudication.winnerPlayerId, winnerPrice: ref.adjudication.winnerPrice, seatId: ref.adjudication.seatId, tieBroken: ref.adjudication.tieBroken }, '裁决 == 人工参照（P2 旗距 1 胜 P3）');
  eq(r1.ledger.map((x) => ({ bidId: x.bidId, playerId: x.playerId, price: x.price, lockedAmount: x.lockedAmount, returnedAmount: x.returnedAmount, consumedAmount: x.consumedAmount, outcome: x.outcome })),
    ref.ledger, '押金逐项对账 == 人工参照');
  eq(r.summary && walletMap(r.session), ref.finalWallets, '期末钱包 == 人工参照');
  eq(r.summary.pot, ref.pot, '筹码池 == 55');
  ok(r.summary.conservationOk, '筹码守恒（钱包+池=初始 300）');
  ok(r.summary.commitmentsAllOk, '三笔密封承诺全部验密通过');

  const ora = oracle.derive(practice.market, practice.events);
  eq(ora.results.r1.lockOrder.map((x) => ({ bidId: x.bidId, playerId: x.playerId, publicAt: x.publicAt, price: x.price })),
    ref.lockSequence.map((x) => ({ bidId: x.bidId, playerId: x.playerId, publicAt: x.publicAt, price: x.price })), '独立预言机锁价序 == 人工参照');
  eq(ora.results.r1.winnerBidId, ref.adjudication.winnerBidId, '独立预言机裁决 == 人工参照');
  eq(ora.wallets, ref.finalWallets, '独立预言机钱包 == 人工参照');
  ok(ora.conservationOk, '独立预言机守恒成立');
}

function walletMap(session) {
  const out = {};
  for (const [id, p] of Object.entries(session.state.players)) out[id] = p.chips;
  return out;
}

/* ---------------- S1–S4 情景 ---------------- */
for (const sc of catalog.SCENARIOS) {
  section(sc.id + ' ' + sc.title);
  const runs = {};
  for (const v of sc.variants) {
    const r = E.runRecord(sc.market, v.events);
    runs[v.id] = { r, v };
    const exp = sc.expect;
    const rr = r.rounds[0];
    eq(walletMap(r.session), exp.wallets, '[' + v.label + '] 期末钱包符合手算');
    eq(r.summary.pot, exp.pot, '[' + v.label + '] 筹码池 = ' + exp.pot);
    ok(r.summary.conservationOk, '[' + v.label + '] 筹码守恒');
    ok(r.summary.commitmentsAllOk, '[' + v.label + '] 全部承诺验密通过（两种到达顺序验密）');
    eq(rr.result.adjudication.winnerBidId, exp.winnerBidId, '[' + v.label + '] 胜者 = ' + exp.winnerBidId);
    eq(rr.result.adjudication.winnerPlayerId, exp.winnerPlayerId, '[' + v.label + '] 胜方玩家 = ' + exp.winnerPlayerId);
    eq(rr.result.adjudication.tieBroken, !!exp.tieBroken, '[' + v.label + '] 平手裁决标记');

    const ora = oracle.derive(sc.market, v.events);
    eq(ora.results.r1.winnerBidId, exp.winnerBidId, '[' + v.label + '] 独立预言机胜者一致');
    eq(ora.wallets, exp.wallets, '[' + v.label + '] 独立预言机钱包一致');
  }

  if (sc.id === 'S1') {
    const a = runs['A-withdraw-first'].r;
    const b = runs['B-bid-first'].r;
    const la = a.rounds[0].ledger; const lb = b.rounds[0].ledger;
    const find = (led, id) => led.find((x) => x.bidId === id);
    const eA = sc.expect.perVariant['A-withdraw-first'];
    const eB = sc.expect.perVariant['B-bid-first'];
    eq(find(la, 's1-b1').outcome, eA.b1Outcome, 'A：首报结局 withdrawn-returned');
    eq(find(lb, 's1-b1').outcome, eB.b1Outcome, 'B：首报结局 superseded-returned');
    eq(find(la, 's1-b2').outcome, eA.b2Outcome, 'A：二报中标');
    eq(find(lb, 's1-b2').outcome, eB.b2Outcome, 'B：二报中标');
    eq(find(la, 's1-p2').outcome, eA.p2Outcome, 'A：P2 落标退回');
    eq(find(lb, 's1-p2').outcome, eB.p2Outcome, 'B：P2 落标退回');
    const wA = a.events.find((e) => e.type === 'WITHDRAW');
    const wB = b.events.find((e) => e.type === 'WITHDRAW');
    eq(wA.effect.accepted, eA.withdrawAccepted, 'A：撤回成立并退款 ' + eA.withdrawReturned);
    eq(wA.effect.returnedAmount, eA.withdrawReturned, 'A：撤回退回金额 60');
    eq(wB.effect.accepted, eB.withdrawAccepted, 'B：交错后的撤回为空操作（不重复退款）');
    ok(String(wB.effect.reason).includes(eB.withdrawReasonIncludes), 'B：撤回原因说明目标已 superseded');
    eq(walletMap(a.session), walletMap(b.session), '两种到达顺序期末钱包完全一致');
    eq(a.summary.pot, b.summary.pot, '两种到达顺序筹码池一致');
    const orderA = a.rounds[0].lockSequence.map((x) => x.bidId);
    const orderB = b.rounds[0].lockSequence.map((x) => x.bidId);
    eq(orderA, ['s1-b1', 's1-p2', 's1-b2'], 'A 锁价序（二报 seq4）');
    eq(orderB, ['s1-b1', 's1-p2', 's1-b2'], 'B 锁价序 bid 次序不变（二报 seq3，交错位置变化）');
    ok(a.rounds[0].lockSequence.find((x) => x.bidId === 's1-b2').seq === 4, 'A 中第二次报价 seq=4');
    ok(b.rounds[0].lockSequence.find((x) => x.bidId === 's1-b2').seq === 3, 'B 中第二次报价 seq=3');
  }

  if (sc.id === 'S2') {
    const a = runs['A-before-then-at'].r;
    const b = runs['B-swapped'].r;
    eq(a.rounds[0].lockSequence.map((x) => x.bidId), sc.expect.lockOrderA, 'A 锁价序列顺序');
    eq(b.rounds[0].lockSequence.map((x) => x.bidId), sc.expect.lockOrderB, 'B 锁价序列顺序（P2/P3 互换）');
    eq(a.rounds[0].revealSequence.map((x) => x.bidId), sc.expect.lockOrderA, 'A 揭价序列按锁价序');
    eq(b.rounds[0].revealSequence.map((x) => x.bidId), sc.expect.lockOrderB, 'B 揭价序列同步互换');
    eq(a.rounds[0].result.adjudication.tieDecision.flagHolderId, 'P2', '平手旗手 P2（事先声明）');
    eq(b.rounds[0].result.adjudication.winnerBidId, 's2-p2', '换序后中标者仍为旗手 P2');
    const diff = E.diffLockOrders(a.rounds[0].lockSequence, b.rounds[0].lockSequence);
    ok(diff.reorder, 'diff 检测到序列重排');
    eq(b.rounds[0].ledger.filter((x) => x.outcome === 'winner-seat').map((x) => x.bidId), ['s2-p2'], '逐项对账：唯一获胜席位归 P2');
  }

  if (sc.id === 'S3') {
    const a = runs['A-withdraw-then-reveal'].r;
    const b = runs['B-reveal-then-withdraw'].r;
    const p3a = walletMap(a.session).P3;
    const p3b = walletMap(b.session).P3;
    eq(p3a, sc.expect.loserKeptChipsAmount, 'A：输家 P3 保留未消费筹码 100');
    eq(p3b, sc.expect.loserKeptChipsAmount, 'B：输家 P3 保留未消费筹码 100');
    const ledA = a.rounds[0].ledger.find((x) => x.bidId === 's3-p3');
    eq({ price: ledA.price, returnedAmount: ledA.returnedAmount, consumedAmount: ledA.consumedAmount, outcome: ledA.outcome }, sc.expect.p3Ledger, 'P3 押金逐项对回：80 全退、0 消费');
    const wA = a.events.find((e) => e.type === 'WITHDRAW');
    const wB = b.events.find((e) => e.type === 'WITHDRAW');
    eq(wA.effect.late, true, 'A：同刻撤回标记为冻结后逾期');
    ok(String(wA.effect.reason).includes(sc.expect.perVariant['A-withdraw-then-reveal'].withdrawReasonIncludes), 'A 撤回原因');
    ok(String(wB.effect.reason).includes(sc.expect.perVariant['B-reveal-then-withdraw'].withdrawReasonIncludes), 'B：揭晓先于撤回，撤回判揭标后到达');
    const sameInstant = a.events.find((e) => e.key === 's3-w').at === a.events.find((e) => e.key === 's3-reveal').at;
    ok(sameInstant, '撤回与揭晓公开时点同为 20:05:00');
    eq(a.rounds[0].result.adjudication.winnerBidId, 's3-p2', '冻结集合裁决胜者仍为 P2@90');
  }

  if (sc.id === 'S4') {
    const a = runs['A-p1-first'].r;
    const b = runs['B-p3-first'].r;
    eq(a.rounds[0].lockSequence.map((x) => x.bidId), sc.expect.lockOrderA, 'A 截止同价到达序 P1→P3');
    eq(b.rounds[0].lockSequence.map((x) => x.bidId), sc.expect.lockOrderB, 'B 交换后 P3→P1');
    eq(a.rounds[0].result.adjudication.tieDecision.flagHolderId, 'P3', '事先声明旗手 P3');
    eq(a.rounds[0].result.adjudication.winnerPlayerId, 'P3', 'A：旗标条件核对中标者 P3（与到达序无关）');
    eq(b.rounds[0].result.adjudication.winnerPlayerId, 'P3', 'B：交换次序后中标者仍 P3');
    eq(a.rounds[0].revealSequence.map((x) => x.bidId), ['s4-p1', 's4-p3'], 'A 揭价序列次序');
    eq(b.rounds[0].revealSequence.map((x) => x.bidId), ['s4-p3', 's4-p1'], 'B 揭价序列次序');
  }
}

/* ---------------- 真实小样：人工标注逐条核对 ---------------- */
section('5. 两轮暗标集市真实小样 × 人工标注');
{
  const r = E.runRecord(sample.market, sample.events);
  eq(walletMap(r.session), sample.expected.finalWallets, '小样期末钱包（人工账）');
  eq(r.summary.pot, sample.expected.pot, '小样筹码池 = 258（118+140）');
  ok(r.summary.conservationOk, '小样全场筹码守恒 1600');
  ok(r.summary.commitmentsAllOk, '小样 11 笔报价承诺全部验密通过');
  eq(r.summary.finalSeats.map((x) => ({ roundId: x.roundId, seatId: x.seatId, winnerBidId: x.winnerBidId, winnerPlayerId: x.winnerPlayerId, winnerPrice: x.winnerPrice, tieBroken: x.tieBroken })),
    sample.expected.finalSeats.map((x) => ({ roundId: x.roundId, seatId: x.seatId, winnerBidId: x.winnerBidId, winnerPlayerId: x.winnerPlayerId, winnerPrice: x.winnerPrice, tieBroken: x.tieBroken })),
    '两轮最终获胜席位与人工标注一致（r1 林岚 118 / r2 陈默 140 旗裁）');

  for (const rid of ['r1', 'r2']) {
    const lock = r.rounds.find((x) => x.id === rid).lockSequence;
    const manualLock = sample.manualLockOrder[rid];
    eq(lock.map((x) => ({ seq: x.seq, bidId: x.bidId, playerId: x.playerId, publicAt: x.publicAt, price: x.price })),
      manualLock.map((x) => ({ seq: x.seq, bidId: x.bidId, playerId: x.playerId, publicAt: x.publicAt, price: x.price })),
      rid + ' 引擎锁价序列与人工标注逐条一致（玩家+公开时点+价格）');
    const rev = r.rounds.find((x) => x.id === rid).revealSequence;
    const manualRev = sample.manualRevealOrder[rid];
    eq(rev.map((x) => ({ revealIndex: x.revealIndex, bidId: x.bidId, playerId: x.playerId, publicAt: x.publicAt, price: x.price, verify: x.verify })),
      manualRev.map((x) => ({ revealIndex: x.revealIndex, bidId: x.bidId, playerId: x.playerId, publicAt: x.publicAt, price: x.price, verify: x.verify })),
      rid + ' 引擎揭价序列与人工标注逐条一致');
    const ora = oracle.derive(sample.market, sample.events);
    eq(ora.results[rid].winnerBidId, sample.expected.finalSeats.find((s) => s.roundId === rid).winnerBidId, rid + ' 独立预言机胜者一致');
  }
  const oraAll = oracle.derive(sample.market, sample.events);
  eq(oraAll.wallets, sample.expected.finalWallets, '独立预言机小样钱包一致');
  ok(oraAll.conservationOk, '独立预言机小样守恒');

  /* 小样单输入变异：只交换 r2 两份 140 同价报价次序 */
  const mut = sample.mutations['sample-r2-swap'];
  const mutatedEvents = catalog.swapOrder(sample.events, mut.keys[0], mut.keys[1]);
  const r2 = E.runRecord(sample.market, mutatedEvents);
  const r2round = r2.rounds.find((x) => x.id === 'r2');
  eq(r2round.lockSequence.filter((x) => x.roundId === 'r2').map((x) => x.bidId), mut.expectedAfterSwap.lockOrderR2, '单输入变异后 r2 锁价序列（同价对互换）');
  eq(r2round.result.adjudication.winnerBidId, mut.expectedAfterSwap.winnerBidId, '变异后胜者仍为旗裁 P3 m-r2-p3-2');
  eq(walletMap(r2.session), sample.expected.finalWallets, '变异只改次序，钱包对账不变');
  const baseR2 = r.rounds.find((x) => x.id === 'r2');
  const diff = E.diffLockOrders(baseR2.lockSequence, r2round.lockSequence);
  ok(diff.reorder, '并排 diff 检出小样 r2 序列重排');
}

/* ---------------- 对比预设可运行性 ---------------- */
section('6. 对比实验室预设');
{
  for (const preset of catalog.COMPARE_PRESETS) {
    if (preset.scenarioId) {
      const sc = catalog.getScenario(preset.scenarioId);
      const va = catalog.getVariant(sc, preset.variantA);
      const vb = catalog.getVariant(sc, preset.variantB);
      const ra = E.runRecord(sc.market, va.events);
      const rb = E.runRecord(sc.market, vb.events);
      const d = E.diffLockOrders(ra.rounds[0].lockSequence, rb.rounds[0].lockSequence);
      ok(Array.isArray(d.rows) && d.rows.length > 0, preset.id + ' 可生成并排核对行');
      ok(ra.summary.conservationOk && rb.summary.conservationOk, preset.id + ' 两版均守恒');
    } else if (preset.sampleMutation) {
      const mut = sample.mutations[preset.sampleMutation];
      const base = E.runRecord(sample.market, sample.events);
      const swapped = E.runRecord(sample.market, catalog.swapOrder(sample.events, mut.keys[0], mut.keys[1]));
      const d = E.diffLockOrders(base.rounds[1].lockSequence, swapped.rounds[1].lockSequence);
      ok(d.reorder, preset.id + ' 小样变异 diff 重排可见');
    }
  }
}

/* ---------------- 交互状态机补充：拖拽式提交/撤回/持久化序列化 ---------------- */
section('7. 会话交互与序列化');
{
  const s = new E.MarketSession(catalog.defaultMarket);
  const ev1 = s.submitBid({ roundId: 'r1', playerId: 'P1', price: 100, bidId: 'ui-b1', at: '21:00:00', publicAt: '21:00:00' });
  ok(ev1.effect.accepted, '交互提交锁价成功');
  eq(s.player('P1').chips, 400, '锁价即时冻结押金 100（500→400）');
  const ev2 = s.submitBid({ roundId: 'r1', playerId: 'P1', price: 120, bidId: 'ui-b2', replaces: 'ui-b1', at: '21:01:00', publicAt: '21:01:00' });
  ok(ev2.effect.accepted && ev2.effect.replacedBidId === 'ui-b1', '第二次报价替换首报');
  eq(s.player('P1').chips, 380, '替换后押金净占用 120（退回 100 再锁 120：400+100-120=380）');
  const w = s.withdrawBid({ roundId: 'r1', targetBidId: 'ui-b1', at: '21:02:00' });
  ok(!w.effect.accepted, '对已被替换的首报撤回为空操作');
  s.freezeRound('r1', '21:03:00');
  const late = s.withdrawBid({ roundId: 'r1', targetBidId: 'ui-b2', at: '21:04:00' });
  ok(late.effect.late === true, '冻结后撤回被拒');
  s.revealRound('r1', '21:05:00');
  const res = s.round('r1').result;
  eq(res.adjudication.winnerBidId, 'ui-b2', '交互流裁决 P1 二报中标 SEAT-1');
  eq(s.player('P1').chips, 380, '中标价款已消费，钱包维持 380');
  const json = s.serialize();
  const restored = E.MarketSession.hydrate(json);
  eq(restored.round('r1').status, 'revealed', '序列化/水合保留轮次状态');
  eq(Object.keys(restored.state.bids).sort(), Object.keys(s.state.bids).sort(), '序列化保留全部报价');
  ok(restored.marketSummary().conservationOk, '水合后守恒仍成立');

  /* 筹码不足边界 */
  const s2 = new E.MarketSession({ id: 'T', players: [{ id: 'A', name: 'A', chips: 5 }], seats: [{ id: 'S', label: 'S' }], rounds: [{ id: 'r', seatId: 'S' }], tie: { order: ['A'] } });
  const bad = s2.submitBid({ roundId: 'r', playerId: 'A', price: 10, bidId: 'x1' });
  ok(!bad.effect.accepted && /筹码不足/.test(bad.effect.reason), '筹码不足时拒绝锁价');
}

/* ---------------- 代理封标：误交复演、委托规则、回执与证据审计 ---------------- */
section('8. 代理封标 · 拍卖师失联后的代理封标与误交复演');
{
  const r = E.runRecord(incident.market, incident.events.map((e) => ({ ...e })));
  const find = (key) => r.events.find((e) => e.key === key);

  const leak = find('r1-misdelivery');
  eq(leak.effect.accepted, false, '误交预览被 ingest 拒收');
  eq(leak.effect.rejectedAsPreview, true, '拒收事件带 rejectedAsPreview 标记');
  ok(!r.state.bids['r1-preview-leak'], '预览未进入正式报价集合 state.bids');
  const r1 = r.session.round('r1');
  eq(r1.freeze.commitments.map((c) => c.bidId), incident.expected.r1.frozenBidIds, 'FREEZE 快照不含误交预览');
  eq(r1.result.adjudication.winnerBidId, 'r1-p1-pb', 'r1 正式胜者为代理封标（非预览价 130）');
  eq(r1.result.adjudication.winnerPrice, 120, 'r1 中标价 120，预览 130 未泄漏进结果');

  const lateRevoke = find('r1-late-revoke');
  eq(lateRevoke.effect.accepted, false, '迟到撤权不受理');
  eq(lateRevoke.effect.late, true, '迟到撤权带 late 标记');
  ok(/冻结后到达/.test(lateRevoke.effect.reason), '迟到撤权原因说明冻结后到达');
  eq(r.state.proxyGrants['g-r1-p1'].state, 'exercised', '迟到撤权不改变委托与领牌结果');

  const r2 = r.session.round('r2');
  eq(r2.result.adjudication.winnerBidId, 'r2-p3-pb', 'r2 换桌后代理封标中标');
  eq(find('r2-revoke-ok').effect.accepted, true, '冻结前撤权受理');
  eq(find('r2-pb-after-revoke').effect.accepted, false, '撤权后代理封标被拒');
  eq(r.state.proxyGrants['g-r2-p2'].state, 'revoked', '被撤委托保持 revoked');

  const receipt = r.session.winnerReceipt('r1');
  eq(receipt.viaProxy, true, '领牌人回执标记为代理封标');
  eq(receipt.commitmentVerify, true, '领牌人报价承诺验密通过');
  eq(receipt.grantVerify, true, '密封委托承诺验密通过');
  eq(receipt.proxyReceiptVerify, true, '代理密封回执归属可验');
  ok(r.summary.commitmentsAllOk && r.summary.grantChecksAllOk && r.summary.proxyReceiptsAllOk, '全部承诺/委托/回执验密通过');
  eq(walletMap(r.session), incident.expected.finalWallets, '代理封标全场期末钱包');
  eq(r.summary.pot, incident.expected.pot, '代理封标筹码池 240');
  ok(r.summary.conservationOk, '代理封标全场筹码守恒');

  const audit = r.session.evidenceAudit();
  eq(audit.ok, true, '完整集市证据审计通过');
  const strippedSession = E.MarketSession.hydrate(E.stripSeatSwapEvidence(r.state));
  const strippedAudit = strippedSession.evidenceAudit();
  eq(strippedAudit.ok, false, '抽走换桌旁证后审计不通过');
  ok(strippedAudit.findings.some((f) => f.code === 'seat-swap'), '审计明确指出缺少 seat-swap 旁证');
  eq(r.session.evidenceAudit().ok, true, '抽离只作用于副本，原会话完好');

  /* 预览草稿与正式集合隔离 */
  const s = new E.MarketSession(incident.market);
  s.submitBid({ roundId: 'r1', playerId: 'P2', price: 60, bidId: 'vc-b1' });
  s.submitProxyGrant({ roundId: 'r1', playerId: 'P1', grantId: 'vc-g', seatId: 'ANON-A', cap: 150, nonce: 'vc-n' });
  s.saveProxyDraft({ roundId: 'r1', grantId: 'vc-g', agentId: 'P4', price: 99, draftId: 'vc-d' });
  const fz = s.freezeRound('r1', '20:00:00');
  eq(fz.effect.excludedPreviewDraftCount, 1, '冻结计数排除 1 份预览草稿');
  eq(s.round('r1').freeze.commitments.map((c) => c.bidId), ['vc-b1'], '草稿未进入冻结快照');
  s.revealRound('r1', '20:05:00');
  eq(s.round('r1').result.adjudication.winnerBidId, 'vc-b1', '草稿未参与裁决');
}

console.log('\n------------------------------------------------------------');
console.log('核对项 ' + checks + '，失败 ' + failures);
if (failures > 0) { console.error('CHECK FAILED'); process.exit(1); }
console.log('ALL CHECKS PASSED');

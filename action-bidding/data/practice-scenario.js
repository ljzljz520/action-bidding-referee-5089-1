/*
 * 练习场景 + 参照值（reference）
 * ------------------------------------------------------------------
 * 参照值由本文件中的 derivation 步骤按纸面规则独立推导，不调用引擎；
 * tools/oracle.js 用另一套独立实现再算一遍；test/engine.test.js 要求
 * 引擎输出与本参照逐字段一致。三者交叉核对。
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  if (root) root.AB_PRACTICE = data;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  const market = {
    id: 'PRACTICE-DERIVE-01',
    name: '练习场景 · 三玩家单席（参照值独立推导）',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 100, color: '#7c5cff' },
      { id: 'P2', name: '周屿', chips: 100, color: '#0ea5a4' },
      { id: 'P3', name: '陈默', chips: 100, color: '#d97706' }
    ],
    seats: [{ id: 'SEAT-P', label: '练习席（单席）' }],
    rounds: [
      { id: 'r1', label: '练习轮', seatId: 'SEAT-P', seatLabel: '练习席（单席）', deadlineAt: '10:00:00', revealAt: '10:05:00' }
    ],
    tie: { order: ['P1', 'P2', 'P3'], flagIndex: 0, rotateAfterRound: false, rule: 'cyclic-distance-from-flag' }
  };

  const events = [
    { seq: 1, type: 'BID', round: 'r1', bidId: 'p-b1', playerId: 'P1', seatId: 'SEAT-P', price: 40, nonce: 'practice-n1', at: '09:50:00', publicAt: '09:50:00', annotation: { tag: '练习参照', note: '首笔锁价，早于平价组' } },
    { seq: 2, type: 'BID', round: 'r1', bidId: 'p-b2', playerId: 'P2', seatId: 'SEAT-P', price: 55, nonce: 'practice-n2', at: '09:52:00', publicAt: '09:52:00', annotation: { tag: '平价组', note: '55 同价之一，轮转距离 1' } },
    { seq: 3, type: 'BID', round: 'r1', bidId: 'p-b3', playerId: 'P3', seatId: 'SEAT-P', price: 55, nonce: 'practice-n3', at: '09:55:00', publicAt: '09:55:00', annotation: { tag: '平价组', note: '55 同价之一，轮转距离 2' } },
    { seq: 4, type: 'FREEZE', round: 'r1', at: '10:00:00', publicAt: '10:00:00' },
    { seq: 5, type: 'REVEAL', round: 'r1', at: '10:05:00', publicAt: '10:05:00' }
  ];

  const reference = {
    id: 'PRACTICE-REF-V1',
    derivedBy: '纸面人工推导（与引擎实现解耦）',
    derivation: [
      '① 到达入序：09:50:00 P1 锁定 40（押金 40，可用筹码 100→60）；09:52:00 P2 锁定 55（100→45）；09:55:00 P3 锁定 55（100→45）。锁价序列即 L1→L2→L3，公开时点为各自入序时刻；锁价阶段外界只见承诺不见价格。',
      '② 10:00:00 FREEZE：冻结快照只含 3 份 sealed 承诺、事件次序与平手旗状态（轮转序 P1→P2→P3，旗 index=0 持旗人 P1）。裁决此后只读该快照。',
      '③ 10:05:00 REVEAL：同一轮次批量揭晓，按锁价序逐笔重算 SHA-256 承诺并验密，三笔均 ok；揭价序列公开时点统一为 10:05:00（同轮同时），批内次序为 P1/40、P2/55、P3/55。',
      '④ 裁决：最高价 55 由 P2、P3 同价并列；事先声明的平手条件为“自持旗人沿轮转序取距离最近者”。持旗人 P1 不在并列组，P2 距离 1、P3 距离 2，故 P2 中标练习席；P1 的 40 不影响胜负。',
      '⑤ 押金逐项对回：P1 押金 40 全额退回（钱包恢复 100）；P2 押金 55 作为中标价款消费（钱包 45）并取得练习席；P3 押金 55 全额退回（钱包恢复 100）。集市筹码池 +55。',
      '⑥ 守恒核对：期末钱包 100+45+100=245，加筹码池 55，合计 300，等于初始筹码 100×3。两名输家均保留未消费筹码。'
    ],
    lockSequence: [
      { index: 1, seq: 1, bidId: 'p-b1', playerId: 'P1', playerName: '林岚', publicAt: '09:50:00', price: 40 },
      { index: 2, seq: 2, bidId: 'p-b2', playerId: 'P2', playerName: '周屿', publicAt: '09:52:00', price: 55 },
      { index: 3, seq: 3, bidId: 'p-b3', playerId: 'P3', playerName: '陈默', publicAt: '09:55:00', price: 55 }
    ],
    revealSequence: [
      { revealIndex: 1, bidId: 'p-b1', playerId: 'P1', playerName: '林岚', publicAt: '10:05:00', price: 40, verify: 'ok' },
      { revealIndex: 2, bidId: 'p-b2', playerId: 'P2', playerName: '周屿', publicAt: '10:05:00', price: 55, verify: 'ok' },
      { revealIndex: 3, bidId: 'p-b3', playerId: 'P3', playerName: '陈默', publicAt: '10:05:00', price: 55, verify: 'ok' }
    ],
    adjudication: { winnerBidId: 'p-b2', winnerPlayerId: 'P2', winnerName: '周屿', winnerPrice: 55, seatId: 'SEAT-P', seatLabel: '练习席（单席）', tieBroken: true, tieChosenPlayerId: 'P2', tieDistanceWinner: 1 },
    ledger: [
      { bidId: 'p-b1', playerId: 'P1', price: 40, lockedAmount: 40, returnedAmount: 40, consumedAmount: 0, outcome: 'loser-refunded' },
      { bidId: 'p-b2', playerId: 'P2', price: 55, lockedAmount: 55, returnedAmount: 0, consumedAmount: 55, outcome: 'winner-seat' },
      { bidId: 'p-b3', playerId: 'P3', price: 55, lockedAmount: 55, returnedAmount: 55, consumedAmount: 0, outcome: 'loser-refunded' }
    ],
    finalWallets: { P1: 100, P2: 45, P3: 100 },
    pot: 55,
    totalInitial: 300,
    conservationOk: true,
    commitmentsAllOk: true
  };

  return { id: 'AB-PRACTICE-01', market, events, reference };
});

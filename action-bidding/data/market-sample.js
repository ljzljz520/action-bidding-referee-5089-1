/*
 * 行动竞价小样 · 两轮暗标集市真实数据 + 人工标注
 * ------------------------------------------------------------------
 * 数据形态与图形入口 localStorage 导出的集市存档一致（market + 有序事件流）。
 * manual.* 是标注人依据该真实记录逐行人工标注的锁价/揭价序列参照：
 * 每条标注都带所属玩家与公开时点；tools/check.js 与 test 会用引擎回放
 * 结果逐条核对，标注与引擎序列不一致即失败。
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  if (root) root.AB_SAMPLE = data;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  const market = {
    id: 'MKT-ACTION-DEFAULT',
    name: '两轮暗标集市 · 行动竞价小样（真实记录人工标注版）',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 500, color: '#7c5cff' },
      { id: 'P2', name: '周屿', chips: 400, color: '#0ea5a4' },
      { id: 'P3', name: '陈默', chips: 400, color: '#d97706' },
      { id: 'P4', name: '苏禾', chips: 300, color: '#e11d48' }
    ],
    seats: [
      { id: 'SEAT-1', label: '第一获胜席（第一轮）' },
      { id: 'SEAT-2', label: '第二获胜席（第二轮）' }
    ],
    rounds: [
      { id: 'r1', label: '第一轮暗标', seatId: 'SEAT-1', seatLabel: '第一获胜席', deadlineAt: '20:00:00', revealAt: '20:05:00' },
      { id: 'r2', label: '第二轮暗标', seatId: 'SEAT-2', seatLabel: '第二获胜席', deadlineAt: '20:30:00', revealAt: '20:35:00' }
    ],
    tie: { order: ['P1', 'P2', 'P3', 'P4'], flagIndex: 0, rotateAfterRound: true, rule: 'cyclic-distance-from-flag', declaredNote: '开集前声明：优先旗按 P1→P2→P3→P4 每轮轮转；r1 旗在 P1，r1 揭标后轮转至 P2（r2 持旗）' }
  };

  const events = [
    /* ---------------- 第一轮：含截止刻“撤回 × 第二次报价”交错 ---------------- */
    { key: 'm-r1-p4-1', seq: 1, type: 'BID', round: 'r1', bidId: 'm-r1-p4-1', playerId: 'P4', seatId: 'SEAT-1', price: 60, nonce: 'm-r1-n4a', at: '19:42:11', publicAt: '19:42:11' },
    { key: 'm-r1-p1-1', seq: 2, type: 'BID', round: 'r1', bidId: 'm-r1-p1-1', playerId: 'P1', seatId: 'SEAT-1', price: 80, nonce: 'm-r1-n1a', at: '19:47:03', publicAt: '19:47:03' },
    { key: 'm-r1-p2-1', seq: 3, type: 'BID', round: 'r1', bidId: 'm-r1-p2-1', playerId: 'P2', seatId: 'SEAT-1', price: 95, nonce: 'm-r1-n2a', at: '19:52:40', publicAt: '19:52:40' },
    { key: 'm-r1-p3-1', seq: 4, type: 'BID', round: 'r1', bidId: 'm-r1-p3-1', playerId: 'P3', seatId: 'SEAT-1', price: 100, nonce: 'm-r1-n3a', at: '19:58:09', publicAt: '19:58:09' },
    { key: 'm-r1-w1', seq: 5, type: 'WITHDRAW', round: 'r1', targetBidId: 'm-r1-p1-1', at: '20:00:00', publicAt: '20:00:00', sameInstant: true, note: '截止同刻到达：撤回 P1 首报 80' },
    { key: 'm-r1-p1-2', seq: 6, type: 'BID', round: 'r1', bidId: 'm-r1-p1-2', playerId: 'P1', seatId: 'SEAT-1', price: 118, nonce: 'm-r1-n1b', replaces: 'm-r1-p1-1', at: '20:00:00', publicAt: '20:00:00', sameInstant: true, note: '截止同刻到达：P1 第二次报价 118，替换首报' },
    { key: 'm-r1-freeze', seq: 7, type: 'FREEZE', round: 'r1', at: '20:00:00', publicAt: '20:00:00' },
    { key: 'm-r1-reveal', seq: 8, type: 'REVEAL', round: 'r1', at: '20:05:00', publicAt: '20:05:00' },

    /* ---------------- 第二轮：截止刻两份 140 同价 + 轮转旗裁决 ---------------- */
    { key: 'm-r2-p1-1', seq: 1, type: 'BID', round: 'r2', bidId: 'm-r2-p1-1', playerId: 'P1', seatId: 'SEAT-2', price: 120, nonce: 'm-r2-n1a', at: '20:10:00', publicAt: '20:10:00' },
    { key: 'm-r2-p2-1', seq: 2, type: 'BID', round: 'r2', bidId: 'm-r2-p2-1', playerId: 'P2', seatId: 'SEAT-2', price: 110, nonce: 'm-r2-n2a', at: '20:15:00', publicAt: '20:15:00' },
    { key: 'm-r2-p3-1', seq: 3, type: 'BID', round: 'r2', bidId: 'm-r2-p3-1', playerId: 'P3', seatId: 'SEAT-2', price: 100, nonce: 'm-r2-n3a', at: '20:20:00', publicAt: '20:20:00' },
    { key: 'm-r2-p4-1', seq: 4, type: 'BID', round: 'r2', bidId: 'm-r2-p4-1', playerId: 'P4', seatId: 'SEAT-2', price: 90, nonce: 'm-r2-n4a', at: '20:25:00', publicAt: '20:25:00' },
    { key: 'm-r2-p3-2', seq: 5, type: 'BID', round: 'r2', bidId: 'm-r2-p3-2', playerId: 'P3', seatId: 'SEAT-2', price: 140, nonce: 'm-r2-n3b', replaces: 'm-r2-p3-1', at: '20:30:00', publicAt: '20:30:00', sameInstant: true, note: '截止刻：P3 第二次报价 140，替换 100 首报' },
    { key: 'm-r2-p4-2', seq: 6, type: 'BID', round: 'r2', bidId: 'm-r2-p4-2', playerId: 'P4', seatId: 'SEAT-2', price: 140, nonce: 'm-r2-n4b', replaces: 'm-r2-p4-1', at: '20:30:00', publicAt: '20:30:00', sameInstant: true, note: '截止刻：P4 第二次报价 140，替换 90 首报；与 P3 同价' },
    { key: 'm-r2-freeze', seq: 7, type: 'FREEZE', round: 'r2', at: '20:30:00', publicAt: '20:30:00' },
    { key: 'm-r2-reveal', seq: 8, type: 'REVEAL', round: 'r2', at: '20:35:00', publicAt: '20:35:00' }
  ];

  /* 人工标注：锁价序列（按到达序，含全部报价版本；撤回事件在时间线中另列） */
  const manualLockOrder = {
    r1: [
      { seq: 1, bidId: 'm-r1-p4-1', playerId: 'P4', playerName: '苏禾', publicAt: '19:42:11', price: 60, annotation: '人工标注 L1：苏禾首笔锁价，公开时点 19:42:11' },
      { seq: 2, bidId: 'm-r1-p1-1', playerId: 'P1', playerName: '林岚', publicAt: '19:47:03', price: 80, annotation: '人工标注 L2：林岚首报 80，后于截止刻撤回' },
      { seq: 3, bidId: 'm-r1-p2-1', playerId: 'P2', playerName: '周屿', publicAt: '19:52:40', price: 95, annotation: '人工标注 L3：周屿 95，第一轮落标' },
      { seq: 4, bidId: 'm-r1-p3-1', playerId: 'P3', playerName: '陈默', publicAt: '19:58:09', price: 100, annotation: '人工标注 L4：陈默 100，第一轮落标' },
      { seq: 6, bidId: 'm-r1-p1-2', playerId: 'P1', playerName: '林岚', publicAt: '20:00:00', price: 118, annotation: '人工标注 L5：林岚第二次报价 118，与撤回同刻交错（撤回 seq5 在前），第一轮中标' }
    ],
    r2: [
      { seq: 1, bidId: 'm-r2-p1-1', playerId: 'P1', playerName: '林岚', publicAt: '20:10:00', price: 120, annotation: '人工标注 L1：林岚第二轮 120，落标退回' },
      { seq: 2, bidId: 'm-r2-p2-1', playerId: 'P2', playerName: '周屿', publicAt: '20:15:00', price: 110, annotation: '人工标注 L2：周屿 110，落标退回；本轮轮转旗持旗人' },
      { seq: 3, bidId: 'm-r2-p3-1', playerId: 'P3', playerName: '陈默', publicAt: '20:20:00', price: 100, annotation: '人工标注 L3：陈默首报 100，截止刻被第二次报价替换并退押金' },
      { seq: 4, bidId: 'm-r2-p4-1', playerId: 'P4', playerName: '苏禾', publicAt: '20:25:00', price: 90, annotation: '人工标注 L4：苏禾首报 90，截止刻被第二次报价替换并退押金' },
      { seq: 5, bidId: 'm-r2-p3-2', playerId: 'P3', playerName: '陈默', publicAt: '20:30:00', price: 140, annotation: '人工标注 L5：陈默二报 140，截止刻同价对中靠轮转旗距离 1 胜出' },
      { seq: 6, bidId: 'm-r2-p4-2', playerId: 'P4', playerName: '苏禾', publicAt: '20:30:00', price: 140, annotation: '人工标注 L6：苏禾二报 140，截止刻同价，旗距 2 落标，押金全额退回' }
    ]
  };

  /* 人工标注：揭价序列（同一轮次批量揭晓，按锁价序；公开时点为该轮揭标时刻） */
  const manualRevealOrder = {
    r1: [
      { revealIndex: 1, bidId: 'm-r1-p4-1', playerId: 'P4', playerName: '苏禾', publicAt: '20:05:00', price: 60, verify: 'ok', outcome: 'loser-refunded' },
      { revealIndex: 2, bidId: 'm-r1-p1-1', playerId: 'P1', playerName: '林岚', publicAt: '20:05:00', price: 80, verify: 'ok', outcome: 'withdrawn-returned' },
      { revealIndex: 3, bidId: 'm-r1-p2-1', playerId: 'P2', playerName: '周屿', publicAt: '20:05:00', price: 95, verify: 'ok', outcome: 'loser-refunded' },
      { revealIndex: 4, bidId: 'm-r1-p3-1', playerId: 'P3', playerName: '陈默', publicAt: '20:05:00', price: 100, verify: 'ok', outcome: 'loser-refunded' },
      { revealIndex: 5, bidId: 'm-r1-p1-2', playerId: 'P1', playerName: '林岚', publicAt: '20:05:00', price: 118, verify: 'ok', outcome: 'winner-seat', seatLabel: '第一获胜席' }
    ],
    r2: [
      { revealIndex: 1, bidId: 'm-r2-p1-1', playerId: 'P1', playerName: '林岚', publicAt: '20:35:00', price: 120, verify: 'ok', outcome: 'loser-refunded' },
      { revealIndex: 2, bidId: 'm-r2-p2-1', playerId: 'P2', playerName: '周屿', publicAt: '20:35:00', price: 110, verify: 'ok', outcome: 'loser-refunded' },
      { revealIndex: 3, bidId: 'm-r2-p3-1', playerId: 'P3', playerName: '陈默', publicAt: '20:35:00', price: 100, verify: 'ok', outcome: 'superseded-returned' },
      { revealIndex: 4, bidId: 'm-r2-p4-1', playerId: 'P4', playerName: '苏禾', publicAt: '20:35:00', price: 90, verify: 'ok', outcome: 'superseded-returned' },
      { revealIndex: 5, bidId: 'm-r2-p3-2', playerId: 'P3', playerName: '陈默', publicAt: '20:35:00', price: 140, verify: 'ok', outcome: 'winner-seat', seatLabel: '第二获胜席', tieBroken: true },
      { revealIndex: 6, bidId: 'm-r2-p4-2', playerId: 'P4', playerName: '苏禾', publicAt: '20:35:00', price: 140, verify: 'ok', outcome: 'loser-refunded', tieBroken: true }
    ]
  };

  const expected = {
    finalSeats: [
      { roundId: 'r1', seatId: 'SEAT-1', seatLabel: '第一获胜席', winnerBidId: 'm-r1-p1-2', winnerPlayerId: 'P1', winnerName: '林岚', winnerPrice: 118, tieBroken: false },
      { roundId: 'r2', seatId: 'SEAT-2', seatLabel: '第二获胜席', winnerBidId: 'm-r2-p3-2', winnerPlayerId: 'P3', winnerName: '陈默', winnerPrice: 140, tieBroken: true, flagHolderAtFreeze: 'P2', tieChosenDistance: 1 }
    ],
    finalWallets: { P1: 382, P2: 400, P3: 260, P4: 300 },
    pot: 258,
    totalInitial: 1600,
    conservationOk: true,
    commitmentsAllOk: true
  };

  const mutations = {
    'sample-r2-swap': {
      id: 'sample-r2-swap',
      title: '只改一处输入：交换真实小样 r2 两份 140 同价报价的到达次序',
      keys: ['m-r2-p3-2', 'm-r2-p4-2'],
      expectedAfterSwap: { winnerBidId: 'm-r2-p3-2', winnerPlayerId: 'P3', lockOrderR2: ['m-r2-p1-1', 'm-r2-p2-1', 'm-r2-p3-1', 'm-r2-p4-1', 'm-r2-p4-2', 'm-r2-p3-2'] }
    }
  };

  return {
    id: 'AB-SAMPLE-01',
    kind: 'two-round-market-real-record-annotated',
    provenance: {
      source: '两轮暗标集市独立图形入口（index.html）本地存档导出的真实两轮事件流（市场 MKT-ACTION-DEFAULT）',
      storageKey: 'ab-action-bidding-v1::MKT-ACTION-DEFAULT',
      recordedAt: '2026-12-07T20:36:00+08:00',
      annotator: '行动竞价项目 · 人工标注',
      method: '以两轮暗标集市导出的真实事件流为底，逐行标注锁价/揭价序列的所属玩家与公开时点，并与引擎回放结果核对'
    },
    market,
    events,
    manualLockOrder,
    manualRevealOrder,
    expected,
    mutations
  };
});

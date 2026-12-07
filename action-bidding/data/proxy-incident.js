/*
 * 代理封标 · 误交事件档案（拍卖师失联后的代理封标）
 * ------------------------------------------------------------------
 * 本文件同时服务于：
 *   - test/proxy-sealed.test.js（可单独重跑：node --test test/proxy-sealed.test.js）
 *   - 图形界面「代理封标席」视图的“复演误交”入口
 *
 * 误交链路（incident 字段逐步标注是哪次状态变化把预览送进正式结果）：
 *   1. 代理人把一份只在本机可见的代理预览（preview:true）误交到正式事件流；
 *   2. 修复前：预览被写进 state.bids；FREEZE 只按 roundId/state 过滤，
 *      于是 handleFreeze 这一次状态变化把预览快照进了冻结集合；
 *   3. REVEAL 只读取冻结快照裁决，预览价格由此进入正式结果（误交成立）。
 * 修复后：ingest 在入正式状态机前拒绝一切 preview/draftOnly 事件；
 *   预览只能存于 state.proxyDrafts，FREEZE 显式断言正式集合不含草稿。
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  if (root) root.AB_PROXY_INCIDENT = data;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  const market = {
    id: 'P-SCENARIO-01',
    name: '代理封标误交复演 · 两轮换桌集市',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 200, color: '#7c5cff' },
      { id: 'P2', name: '周屿', chips: 200, color: '#0ea5a4' },
      { id: 'P3', name: '陈默', chips: 200, color: '#d97706' },
      { id: 'P4', name: '苏禾', chips: 200, color: '#e11d48' }
    ],
    seats: [
      { id: 'SEAT-1', label: '第一获胜席（第一轮）' },
      { id: 'SEAT-2', label: '第二获胜席（第二轮）' },
      { id: 'ANON-A', label: '匿名席位 A（代理封标）' },
      { id: 'ANON-B', label: '匿名席位 B（代理封标）' }
    ],
    rounds: [
      { id: 'r1', label: '第一轮暗标', seatId: 'SEAT-1', seatLabel: '第一获胜席', deadlineAt: '20:00:00', revealAt: '20:05:00' },
      { id: 'r2', label: '第二轮暗标', seatId: 'SEAT-2', seatLabel: '第二获胜席', deadlineAt: '20:30:00', revealAt: '20:35:00' }
    ],
    tie: { order: ['P1', 'P2', 'P3', 'P4'], flagIndex: 0, rotateAfterRound: true, rule: 'cyclic-distance-from-flag' }
  };

  /* 正式事件流：含一份被误交的预览（preview:true），修复后应在 ingest 处被拒收 */
  const events = [
    /* ---------------- 第一轮：委托、代理封标、误交预览、迟到撤权 ---------------- */
    { key: 'r1-p2-direct', seq: 1, type: 'BID', round: 'r1', bidId: 'r1-p2-direct', playerId: 'P2', seatId: 'SEAT-1', price: 80, nonce: 'r1-n-p2', at: '19:40:00', publicAt: '19:40:00' },
    { key: 'r1-p1-b1', seq: 2, type: 'BID', round: 'r1', bidId: 'r1-p1-b1', playerId: 'P1', seatId: 'SEAT-1', price: 70, nonce: 'r1-n-p1a', at: '19:45:00', publicAt: '19:45:00' },
    { key: 'r1-grant1', seq: 3, type: 'PROXY_GRANT', round: 'r1', grantId: 'g-r1-p1', playerId: 'P1', seatId: 'ANON-A', cap: 150, nonce: 'r1-n-g1', at: '19:50:00', publicAt: '19:50:00', annotation: { tag: '密封委托', note: 'P1 失联前密封：匿名席 A，代理上限 150（高于在标首报 70）' } },
    { key: 'r1-pb1', seq: 4, type: 'PROXY_BID', round: 'r1', grantId: 'g-r1-p1', agentId: 'P4', bidId: 'r1-p1-pb', price: 120, at: '19:55:00', publicAt: '19:55:00', replaces: 'r1-p1-b1', annotation: { tag: '代理封标', note: '代理人 P4 在匿名席 A 替 P1 封 120，替换 P1 首报' } },
    { key: 'r1-misdelivery', seq: 5, type: 'PROXY_BID', round: 'r1', grantId: 'g-r1-p1', agentId: 'P4', bidId: 'r1-preview-leak', price: 130, preview: true, draftOnly: true, at: '19:58:00', publicAt: '19:58:00', note: '误交：本机代理预览被送进正式事件流（应被拒收，不得冻结/裁决）' },
    { key: 'r1-freeze', seq: 6, type: 'FREEZE', round: 'r1', at: '20:00:00', publicAt: '20:00:00' },
    { key: 'r1-late-revoke', seq: 7, type: 'PROXY_REVOKE', round: 'r1', grantId: 'g-r1-p1', at: '20:01:00', publicAt: '20:01:00', note: '迟到撤权：冻结后才到达，不改变冻结集合与领牌人' },
    { key: 'r1-reveal', seq: 8, type: 'REVEAL', round: 'r1', at: '20:05:00', publicAt: '20:05:00' },

    /* ---------------- 第二轮（换桌后）：旧委托失效、新委托、及时撤权 ---------------- */
    { key: 'r2-p3-direct', seq: 1, type: 'BID', round: 'r2', bidId: 'r2-p3-direct', playerId: 'P3', seatId: 'SEAT-2', price: 90, nonce: 'r2-n-p3', at: '20:10:00', publicAt: '20:10:00' },
    { key: 'r2-grant2', seq: 2, type: 'PROXY_GRANT', round: 'r2', grantId: 'g-r2-p2', playerId: 'P2', seatId: 'ANON-B', cap: 110, nonce: 'r2-n-g2', at: '20:15:00', publicAt: '20:15:00', annotation: { tag: '换桌后新委托', note: '委托只到换桌前；r2 需重新密封委托' } },
    { key: 'r2-grant3', seq: 3, type: 'PROXY_GRANT', round: 'r2', grantId: 'g-r2-p3', playerId: 'P3', seatId: 'ANON-A', cap: 130, nonce: 'r2-n-g3', at: '20:18:00', publicAt: '20:18:00' },
    { key: 'r2-pb2', seq: 4, type: 'PROXY_BID', round: 'r2', grantId: 'g-r2-p3', agentId: 'P4', bidId: 'r2-p3-pb', price: 120, at: '20:22:00', publicAt: '20:22:00', replaces: 'r2-p3-direct', annotation: { tag: '代理封标', note: 'P4 替 P3 在匿名席 A 封 120，替换 P3 直报 90' } },
    { key: 'r2-revoke-ok', seq: 5, type: 'PROXY_REVOKE', round: 'r2', grantId: 'g-r2-p2', at: '20:25:00', publicAt: '20:25:00', note: '换桌前（冻结前）及时撤权：受理，该委托不得再被代理封标' },
    { key: 'r2-pb-after-revoke', seq: 6, type: 'PROXY_BID', round: 'r2', grantId: 'g-r2-p2', agentId: 'P4', bidId: 'r2-p2-pb-blocked', price: 105, at: '20:27:00', publicAt: '20:27:00', note: '撤权后的代理封标：必须被拒绝' },
    { key: 'r2-freeze', seq: 7, type: 'FREEZE', round: 'r2', at: '20:30:00', publicAt: '20:30:00' },
    { key: 'r2-reveal', seq: 8, type: 'REVEAL', round: 'r2', at: '20:35:00', publicAt: '20:35:00' }
  ];

  const expected = {
    r1: {
      winnerBidId: 'r1-p1-pb',
      winnerPlayerId: 'P1',
      winnerPrice: 120,
      winnerViaProxy: true,
      winnerAgentId: 'P4',
      frozenBidIds: ['r1-p2-direct', 'r1-p1-pb'],
      rejectedEventKeys: ['r1-misdelivery'],
      lateRevokeKeys: ['r1-late-revoke'],
      grantFinalState: 'exercised',
      misdeliveryPreviewPrice: 130
    },
    r2: {
      winnerBidId: 'r2-p3-pb',
      winnerPlayerId: 'P3',
      winnerPrice: 120,
      winnerViaProxy: true,
      winnerAgentId: 'P4',
      frozenBidIds: ['r2-p3-pb'],
      timelyRevokeGrant: 'g-r2-p2',
      blockedProxyBidKey: 'r2-pb-after-revoke',
      revokedGrantFinalState: 'revoked'
    },
    finalWallets: { P1: 80, P2: 200, P3: 80, P4: 200 },
    pot: 240,
    /* 误交链路定责：哪次状态变化把预览送进正式结果 */
    incident: {
      id: 'INC-PREVIEW-LEAK-01',
      title: '代理预览误交进正式结果',
      leakEventKey: 'r1-misdelivery',
      previewPrice: 130,
      buggyStateTransition: 'FREEZE（handleFreeze 把误入 state.bids 的预览快照进 round.freeze.commitments）',
      fixBoundary: 'ingest 入口拒收 preview/draftOnly；预览只存 state.proxyDrafts，handleFreeze 断言正式集合无草稿',
      buggyWouldFreeze: ['r1-p2-direct', 'r1-p1-pb', 'r1-preview-leak'],
      buggyWouldElect: 'r1-preview-leak'
    }
  };

  return { id: 'AB-PROXY-INCIDENT-01', market, events, expected };
});

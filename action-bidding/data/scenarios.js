/*
 * 规定情景库 + 对比实验预设 + 图形入口默认集市
 * 每个情景的 A/B 两个版本“只改一处输入”：一对事件的到达次序。
 * 版本 B 由 swapOrder() 对人工基线做一次对调并按轮次重编 seq 得到，
 * 市场配置、玩家筹码、价格、承诺 nonce、冻结/揭标时刻全部不变。
 */
(function (root, factory) {
  const data = factory();
  if (typeof module === 'object' && module.exports) module.exports = data;
  if (root) root.AB_SCENARIOS = data;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  const COLORS = { P1: '#7c5cff', P2: '#0ea5a4', P3: '#d97706', P4: '#e11d48' };

  /* 单输入变异：交换同一轮中两个事件在到达流里的位置，并按位置重编 seq */
  function swapOrder(events, keyA, keyB) {
    const out = events.map((e) => ({ ...e }));
    const ia = out.findIndex((e) => e.key === keyA);
    const ib = out.findIndex((e) => e.key === keyB);
    if (ia < 0 || ib < 0) throw new Error('swapOrder 找不到事件 key: ' + keyA + ' / ' + keyB);
    const tmp = out[ia]; out[ia] = out[ib]; out[ib] = tmp;
    const counters = {};
    for (const e of out) {
      counters[e.round] = (counters[e.round] || 0) + 1;
      e.seq = counters[e.round];
    }
    return out;
  }

  function variant(base, id, label, swapKeys, changeNote) {
    const events = swapKeys ? swapOrder(base, swapKeys[0], swapKeys[1]) : base.map((e) => ({ ...e }));
    return { id, label, changeNote, events };
  }

  /* ---------------- 默认两轮暗标集市（图形入口启动即此集市） ---------------- */

  const defaultMarket = {
    id: 'MKT-ACTION-DEFAULT',
    name: '两轮暗标集市 · 行动竞价（默认演练场）',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 500, color: COLORS.P1 },
      { id: 'P2', name: '周屿', chips: 400, color: COLORS.P2 },
      { id: 'P3', name: '陈默', chips: 400, color: COLORS.P3 },
      { id: 'P4', name: '苏禾', chips: 300, color: COLORS.P4 }
    ],
    seats: [
      { id: 'SEAT-1', label: '第一获胜席（第一轮）' },
      { id: 'SEAT-2', label: '第二获胜席（第二轮）' }
    ],
    rounds: [
      { id: 'r1', label: '第一轮暗标', seatId: 'SEAT-1', seatLabel: '第一获胜席', deadlineAt: '20:00:00', revealAt: '20:05:00' },
      { id: 'r2', label: '第二轮暗标', seatId: 'SEAT-2', seatLabel: '第二获胜席', deadlineAt: '20:30:00', revealAt: '20:35:00' }
    ],
    tie: { order: ['P1', 'P2', 'P3', 'P4'], flagIndex: 0, rotateAfterRound: true, rule: 'cyclic-distance-from-flag' }
  };

  /* ---------------- S1：截止时撤回 × 第二次报价交错，两种到达顺序验密 ---------------- */

  const s1Market = {
    id: 'S1-DEADLINE-INTERLEAVE',
    name: '情景 S1 · 截止交错：撤回与第二次报价',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 120, color: COLORS.P1 },
      { id: 'P2', name: '周屿', chips: 120, color: COLORS.P2 },
      { id: 'P3', name: '陈默', chips: 100, color: COLORS.P3 }
    ],
    seats: [{ id: 'SEAT-S1', label: 'S1 裁决席' }],
    rounds: [{ id: 'r1', label: '截止轮', seatId: 'SEAT-S1', seatLabel: 'S1 裁决席', deadlineAt: '20:00:00', revealAt: '20:05:00' }],
    tie: { order: ['P2', 'P3', 'P1'], flagIndex: 0, rotateAfterRound: false, rule: 'cyclic-distance-from-flag' }
  };

  const s1BaseA = [
    { key: 's1-b1-lock', seq: 1, type: 'BID', round: 'r1', bidId: 's1-b1', playerId: 'P1', seatId: 'SEAT-S1', price: 60, nonce: 's1-n1', at: '19:50:00', publicAt: '19:50:00', annotation: { tag: '首报', note: 'P1 第一次报价 60，已锁押金' } },
    { key: 's1-p2-lock', seq: 2, type: 'BID', round: 'r1', bidId: 's1-p2', playerId: 'P2', seatId: 'SEAT-S1', price: 70, nonce: 's1-n2', at: '19:56:00', publicAt: '19:56:00', annotation: { tag: '在场报价', note: 'P2 报价 70' } },
    { key: 's1-w', seq: 3, type: 'WITHDRAW', round: 'r1', targetBidId: 's1-b1', at: '20:00:00', publicAt: '20:00:00', sameInstant: true, note: '截止同刻到达：撤回 P1 首报' },
    { key: 's1-b2', seq: 4, type: 'BID', round: 'r1', bidId: 's1-b2', playerId: 'P1', seatId: 'SEAT-S1', price: 90, nonce: 's1-n3', replaces: 's1-b1', at: '20:00:00', publicAt: '20:00:00', sameInstant: true, annotation: { tag: '第二次报价', note: 'P1 第二次报价 90，声明替换首报' } },
    { key: 's1-freeze', seq: 5, type: 'FREEZE', round: 'r1', at: '20:00:00', publicAt: '20:00:00' },
    { key: 's1-reveal', seq: 6, type: 'REVEAL', round: 'r1', at: '20:05:00', publicAt: '20:05:00' }
  ];

  const s1Variants = [
    variant(s1BaseA, 'A-withdraw-first', '顺序 A：撤回先到，第二次报价后到', null, '基线：同刻事件按 撤回(W#3) → 第二次报价(B#4) 入序'),
    variant(s1BaseA, 'B-bid-first', '顺序 B：第二次报价先到，撤回后到', ['s1-w', 's1-b2'], '唯一改动：对调同刻的 撤回 与 第二次报价 到达次序')
  ];

  const s1Expect = {
    winnerBidId: 's1-b2', winnerPlayerId: 'P1', winnerPrice: 90, seatId: 'SEAT-S1', tieBroken: false,
    wallets: { P1: 30, P2: 120, P3: 100 }, pot: 90,
    conservationOk: true, commitmentsAllOk: true,
    perVariant: {
      'A-withdraw-first': { b1Outcome: 'withdrawn-returned', b2Outcome: 'winner-seat', p2Outcome: 'loser-refunded', withdrawAccepted: true, withdrawReturned: 60 },
      'B-bid-first': { b1Outcome: 'superseded-returned', b2Outcome: 'winner-seat', p2Outcome: 'loser-refunded', withdrawAccepted: false, withdrawReasonIncludes: 'superseded' }
    }
  };

  /* ---------------- S2：截标前后两份同价报价交换到达次序，逐项对账 ---------------- */

  const s2Market = {
    id: 'S2-EQUAL-ORDER-SWAP',
    name: '情景 S2 · 同价换序与押金逐项对回',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 120, color: COLORS.P1 },
      { id: 'P2', name: '周屿', chips: 120, color: COLORS.P2 },
      { id: 'P3', name: '陈默', chips: 120, color: COLORS.P3 }
    ],
    seats: [{ id: 'SEAT-S2', label: 'S2 同价席位' }],
    rounds: [{ id: 'r1', label: '换序轮', seatId: 'SEAT-S2', seatLabel: 'S2 同价席位', deadlineAt: '20:00:00', revealAt: '20:05:00' }],
    tie: { order: ['P1', 'P2', 'P3'], flagIndex: 1, rotateAfterRound: false, rule: 'cyclic-distance-from-flag', declaredNote: '开标前事先声明：本轮优先旗在 P2 手中（轮转序 P1→P2→P3）' }
  };

  const s2BaseA = [
    { key: 's2-p1', seq: 1, type: 'BID', round: 'r1', bidId: 's2-p1', playerId: 'P1', seatId: 'SEAT-S2', price: 50, nonce: 's2-n1', at: '19:40:00', publicAt: '19:40:00', annotation: { tag: '陪跑报价', note: 'P1 @50' } },
    { key: 's2-p2', seq: 2, type: 'BID', round: 'r1', bidId: 's2-p2', playerId: 'P2', seatId: 'SEAT-S2', price: 88, nonce: 's2-n2', at: '19:59:59', publicAt: '19:59:59', cutoffRelation: 'before-deadline', annotation: { tag: '同价 A', note: 'P2 @88，截标前 1 秒到达；本轮旗手' } },
    { key: 's2-p3', seq: 3, type: 'BID', round: 'r1', bidId: 's2-p3', playerId: 'P3', seatId: 'SEAT-S2', price: 88, nonce: 's2-n3', at: '20:00:00', publicAt: '20:00:00', cutoffRelation: 'at-deadline', sameInstant: true, annotation: { tag: '同价 B', note: 'P3 @88，截止时刻到达（含截止时刻）' } },
    { key: 's2-freeze', seq: 4, type: 'FREEZE', round: 'r1', at: '20:00:00', publicAt: '20:00:00' },
    { key: 's2-reveal', seq: 5, type: 'REVEAL', round: 'r1', at: '20:05:00', publicAt: '20:05:00' }
  ];

  const s2Variants = [
    variant(s2BaseA, 'A-before-then-at', '顺序 A：P2(截标前) → P3(截止刻)', null, '基线时间序：19:59:59 P2@88，20:00:00 P3@88'),
    variant(s2BaseA, 'B-swapped', '顺序 B：交换两份同价报价的到达次序', ['s2-p2', 's2-p3'], '唯一改动：对调 P2/P3 两份 88 报价在到达流中的次序（时间戳保留，可观察次序倒挂）')
  ];

  const s2Expect = {
    winnerBidId: 's2-p2', winnerPlayerId: 'P2', winnerPrice: 88, seatId: 'SEAT-S2', tieBroken: true, flagHolderId: 'P2',
    wallets: { P1: 120, P2: 32, P3: 120 }, pot: 88,
    conservationOk: true, commitmentsAllOk: true,
    lockOrderA: ['s2-p1', 's2-p2', 's2-p3'],
    lockOrderB: ['s2-p1', 's2-p3', 's2-p2']
  };

  /* ---------------- S3：撤回与揭晓同刻到达，输家保留未消费筹码 ---------------- */

  const s3Market = {
    id: 'S3-WITHDRAW-REVEAL-SAME-INSTANT',
    name: '情景 S3 · 撤回与揭晓同刻',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 100, color: COLORS.P1 },
      { id: 'P2', name: '周屿', chips: 100, color: COLORS.P2 },
      { id: 'P3', name: '陈默', chips: 100, color: COLORS.P3 }
    ],
    seats: [{ id: 'SEAT-S3', label: 'S3 席位' }],
    rounds: [{ id: 'r1', label: '同刻轮', seatId: 'SEAT-S3', seatLabel: 'S3 席位', deadlineAt: '20:00:00', revealAt: '20:05:00' }],
    tie: { order: ['P1', 'P2', 'P3'], flagIndex: 0, rotateAfterRound: false, rule: 'cyclic-distance-from-flag' }
  };

  const s3BaseA = [
    { key: 's3-p1', seq: 1, type: 'BID', round: 'r1', bidId: 's3-p1', playerId: 'P1', seatId: 'SEAT-S3', price: 70, nonce: 's3-n1', at: '19:50:00', publicAt: '19:50:00' },
    { key: 's3-p2', seq: 2, type: 'BID', round: 'r1', bidId: 's3-p2', playerId: 'P2', seatId: 'SEAT-S3', price: 90, nonce: 's3-n2', at: '19:55:00', publicAt: '19:55:00', annotation: { tag: '中标价', note: 'P2 @90 最高' } },
    { key: 's3-p3', seq: 3, type: 'BID', round: 'r1', bidId: 's3-p3', playerId: 'P3', seatId: 'SEAT-S3', price: 80, nonce: 's3-n3', at: '19:57:00', publicAt: '19:57:00', annotation: { tag: '被撤回候选', note: 'P3 @80；其撤回在揭晓同刻才到达' } },
    { key: 's3-freeze', seq: 4, type: 'FREEZE', round: 'r1', at: '20:00:00', publicAt: '20:00:00' },
    { key: 's3-w', seq: 5, type: 'WITHDRAW', round: 'r1', targetBidId: 's3-p3', at: '20:05:00', publicAt: '20:05:00', sameInstant: true, sameInstantAs: 'REVEAL', note: '与揭晓同刻到达的撤回（冻结后）' },
    { key: 's3-reveal', seq: 6, type: 'REVEAL', round: 'r1', at: '20:05:00', publicAt: '20:05:00', sameInstant: true }
  ];

  const s3Variants = [
    variant(s3BaseA, 'A-withdraw-then-reveal', '顺序 A：同刻 撤回(seq5) → 揭晓(seq6)', null, '撤回在冻结之后、揭晓之前到达，判为逾期撤回'),
    variant(s3BaseA, 'B-reveal-then-withdraw', '顺序 B：同刻 揭晓(seq5) → 撤回(seq6)', ['s3-w', 's3-reveal'], '唯一改动：同刻的撤回与揭晓互换先后')
  ];

  const s3Expect = {
    winnerBidId: 's3-p2', winnerPlayerId: 'P2', winnerPrice: 90, seatId: 'SEAT-S3', tieBroken: false,
    wallets: { P1: 100, P2: 10, P3: 100 }, pot: 90,
    conservationOk: true, commitmentsAllOk: true,
    loserKeptChipsPlayerId: 'P3', loserKeptChipsAmount: 100,
    p3Ledger: { price: 80, returnedAmount: 80, consumedAmount: 0, outcome: 'loser-refunded' },
    perVariant: {
      'A-withdraw-then-reveal': { withdrawAccepted: false, withdrawLate: true, withdrawReasonIncludes: '冻结后到达' },
      'B-reveal-then-withdraw': { withdrawAccepted: false, withdrawReasonIncludes: '揭标后到达' }
    }
  };

  /* ---------------- S4：两份同价报价在截止时刻到达，按事先平手条件核对 ---------------- */

  const s4Market = {
    id: 'S4-DEADLINE-TIE-FLAG',
    name: '情景 S4 · 截止刻同价与轮转优先旗',
    currency: '筹码',
    withdrawalPolicy: 'before-freeze-only',
    players: [
      { id: 'P1', name: '林岚', chips: 120, color: COLORS.P1 },
      { id: 'P2', name: '周屿', chips: 120, color: COLORS.P2 },
      { id: 'P3', name: '陈默', chips: 120, color: COLORS.P3 }
    ],
    seats: [{ id: 'SEAT-S4', label: 'S4 平手席位' }],
    rounds: [{ id: 'r1', label: '截止同价轮', seatId: 'SEAT-S4', seatLabel: 'S4 平手席位', deadlineAt: '20:00:00', revealAt: '20:05:00' }],
    tie: { order: ['P3', 'P1', 'P2'], flagIndex: 0, rotateAfterRound: false, rule: 'cyclic-distance-from-flag', declaredNote: '事先声明：本轮优先旗初始在 P3（轮转序 P3→P1→P2）；同价时旗手优先' }
  };

  const s4BaseA = [
    { key: 's4-p1', seq: 1, type: 'BID', round: 'r1', bidId: 's4-p1', playerId: 'P1', seatId: 'SEAT-S4', price: 90, nonce: 's4-n1', at: '20:00:00', publicAt: '20:00:00', atDeadline: true, sameInstant: true, annotation: { tag: '截止同价-先', note: 'P1 @90，截止时刻到达，入序 #1' } },
    { key: 's4-p3', seq: 2, type: 'BID', round: 'r1', bidId: 's4-p3', playerId: 'P3', seatId: 'SEAT-S4', price: 90, nonce: 's4-n3', at: '20:00:00', publicAt: '20:00:00', atDeadline: true, sameInstant: true, annotation: { tag: '截止同价-后', note: 'P3 @90，截止时刻到达，入序 #2；本轮旗手' } },
    { key: 's4-freeze', seq: 3, type: 'FREEZE', round: 'r1', at: '20:00:00', publicAt: '20:00:00' },
    { key: 's4-reveal', seq: 4, type: 'REVEAL', round: 'r1', at: '20:05:00', publicAt: '20:05:00' }
  ];

  const s4Variants = [
    variant(s4BaseA, 'A-p1-first', '顺序 A：P1 同刻先入序，P3 后入序', null, '到达序 P1#1 → P3#2，时间戳同为截止时刻'),
    variant(s4BaseA, 'B-p3-first', '顺序 B：交换两份同价报价的到达次序', ['s4-p1', 's4-p3'], '唯一改动：对调 P1/P3 的到达次序')
  ];

  const s4Expect = {
    winnerBidId: 's4-p3', winnerPlayerId: 'P3', winnerPrice: 90, seatId: 'SEAT-S4', tieBroken: true, flagHolderId: 'P3',
    wallets: { P1: 120, P2: 120, P3: 30 }, pot: 90,
    conservationOk: true, commitmentsAllOk: true,
    lockOrderA: ['s4-p1', 's4-p3'],
    lockOrderB: ['s4-p3', 's4-p1']
  };

  const SCENARIOS = [
    { id: 'S1', title: '截止交错：撤回 × 第二次报价', subtitle: '两种到达顺序验密 · 先冻结再裁决', market: s1Market, variants: s1Variants, expect: s1Expect,
      requirement: '暗标截止时一份撤回与第二次报价交错；先冻结可见信息再裁决胜者；用两种到达顺序验密。',
      checks: ['两版最终胜者与押金结果完全一致', '每笔承诺在两种顺序下均验密通过', '撤回与替换的交错不产生重复退款'] },
    { id: 'S2', title: '同价换序：押金逐项对回与获胜席位', subtitle: '截标前后交换两份同价报价次序', market: s2Market, variants: s2Variants, expect: s2Expect,
      requirement: '在截标前后交换两份同价报价的到达次序，揭标时逐项对回押金及最终获胜席位。',
      checks: ['锁价/揭价序列中 P2、P3 行位置互换', '旗标平手条件使中标者两版不变（P2）', '三笔押金逐项退回/消费，筹码守恒'] },
    { id: 'S3', title: '撤回与揭晓同刻到达', subtitle: '核实输家保留未消费筹码', market: s3Market, variants: s3Variants, expect: s3Expect,
      requirement: '设定“撤回与揭晓同刻到达”，核实“输家保留未消费筹码”。',
      checks: ['同刻撤回在冻结后到达，判逾期不改变冻结集合', 'P3 的 80 押金在揭标后全额退回，钱包恢复 100', '两种同刻先后下守恒均成立'] },
    { id: 'S4', title: '截止刻同价 · 事先声明平手条件', subtitle: '可轮转优先标志核对中标者', market: s4Market, variants: s4Variants, expect: s4Expect,
      requirement: '让两份同价报价在截止时刻到达，以事先声明的平手条件核对中标者。',
      checks: ['P1/P3 同为 90 且同在截止刻', '按声明旗标 P3 优先（与到达次序无关）', '交换到达次序后中标者仍为 P3，序列次序互换'] }
  ];

  const COMPARE_PRESETS = [
    { id: 'cmp-s2', scenarioId: 'S2', roundId: 'r1', variantA: 'A-before-then-at', variantB: 'B-swapped', title: 'S2 同价换序并排核对', singleInput: '两份 88 同价报价的到达次序' },
    { id: 'cmp-s1', scenarioId: 'S1', roundId: 'r1', variantA: 'A-withdraw-first', variantB: 'B-bid-first', title: 'S1 交错顺序并排核对', singleInput: '撤回 与 第二次报价 的到达次序' },
    { id: 'cmp-s3', scenarioId: 'S3', roundId: 'r1', variantA: 'A-withdraw-then-reveal', variantB: 'B-reveal-then-withdraw', title: 'S3 同刻撤回/揭晓先后并排核对', singleInput: '同刻到达的 撤回 与 揭晓 先后次序' },
    { id: 'cmp-s4', scenarioId: 'S4', roundId: 'r1', variantA: 'A-p1-first', variantB: 'B-p3-first', title: 'S4 截止同价换序并排核对', singleInput: '两份截止刻 90 同价报价的到达次序' },
    { id: 'cmp-sample-r2', sampleMutation: 'sample-r2-swap', roundId: 'r2', title: '真实小样 r2 同价对换并排核对', singleInput: '两轮集市真实记录中 r2 两份 140 同价报价的到达次序' }
  ];

  function getScenario(id) { return SCENARIOS.find((s) => s.id === id); }
  function getVariant(scenario, variantId) { return scenario.variants.find((v) => v.id === variantId); }

  return {
    schema: 'ab-scenarios/1',
    defaultMarket,
    SCENARIOS,
    COMPARE_PRESETS,
    swapOrder,
    getScenario,
    getVariant
  };
});

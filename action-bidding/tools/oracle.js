/*
 * 独立参照预言机：只用最直白的过程式模拟推导锁价/揭价序列、裁决与押金对账。
 * 故意不 require src/engine.js，以提供第二条独立计算路径；
 * test/engine.test.js 与 tools/check.js 用它和人工 reference 三方比对。
 */
'use strict';

function derive(market, events) {
  const players = {};
  for (const p of market.players) players[p.id] = { id: p.id, name: p.name, chips: p.chips, initial: p.chips };

  const rounds = {};
  for (const r of market.rounds) rounds[r.id] = { ...r, status: 'open', seq: 0, frozenIds: null, flagIndex: market.tie.flagIndex || 0 };

  const bids = new Map();
  const escrows = new Map();
  const results = {};
  let flagIndex = market.tie.flagIndex || 0;

  const distance = (order, idx, pid) => {
    const i = order.indexOf(pid);
    return (i - idx + order.length) % order.length;
  };

  for (const raw of events) {
    const e = { ...raw };
    const rd = rounds[e.round];
    if (!rd) throw new Error('oracle: 未知轮次 ' + e.round);
    if (Number.isInteger(e.seq) && e.seq > 0) rd.seq = Math.max(rd.seq, e.seq);
    else { rd.seq += 1; e.seq = rd.seq; }

    if (e.type === 'BID') {
      const pl = players[e.playerId];
      const price = e.price;
      if (e.replaces) {
        const old = bids.get(e.replaces);
        if (old && old.state === 'sealed') {
          old.state = 'superseded';
          escrows.set(old.bidId, { amount: old.price, status: 'returned' });
          pl.chips += old.price;
        }
      } else {
        for (const b of bids.values()) {
          if (b.roundId === e.round && b.playerId === e.playerId && b.state === 'sealed') {
            throw new Error('oracle: 同玩家同轮存在两笔活跃报价');
          }
        }
      }
      pl.chips -= price;
      const bid = { bidId: e.bidId, roundId: e.round, playerId: e.playerId, price, seq: e.seq, publicAt: e.publicAt || e.at || '', state: 'sealed', replaces: e.replaces || null };
      bids.set(e.bidId, bid);
      escrows.set(e.bidId, { amount: price, status: 'locked' });
    } else if (e.type === 'WITHDRAW') {
      const b = bids.get(e.targetBidId);
      if (rd.status === 'open' && b && b.state === 'sealed') {
        b.state = 'withdrawn';
        escrows.set(b.bidId, { amount: b.price, status: 'returned' });
        players[b.playerId].chips += b.price;
      }
    } else if (e.type === 'FREEZE') {
      rd.status = 'frozen';
      rd.flagIndex = flagIndex;
      rd.frozenIds = [...bids.values()].filter((b) => b.roundId === e.round && b.state === 'sealed').sort((a, b) => a.seq - b.seq).map((b) => b.bidId);
    } else if (e.type === 'REVEAL') {
      const frozenIds = rd.frozenIds || [];
      const candidates = frozenIds.map((id) => bids.get(id)).filter(Boolean);
      const order = market.tie.order.slice();
      let winnerId = null;
      let tieBroken = false;
      if (candidates.length) {
        const maxPrice = Math.max(...candidates.map((b) => b.price));
        const tied = candidates.filter((b) => b.price === maxPrice);
        tieBroken = tied.length > 1;
        tied.sort((a, b) => distance(order, rd.flagIndex, a.playerId) - distance(order, rd.flagIndex, b.playerId) || a.seq - b.seq);
        winnerId = tied[0].bidId;
      }
      const all = [...bids.values()].filter((b) => b.roundId === e.round).sort((a, b) => a.seq - b.seq);
      const ledger = [];
      for (const b of all) {
        let outcome; let returnedAmount = 0; let consumedAmount = 0;
        if (b.state === 'withdrawn') { outcome = 'withdrawn-returned'; returnedAmount = b.price; }
        else if (b.state === 'superseded') { outcome = 'superseded-returned'; returnedAmount = b.price; }
        else if (frozenIds.includes(b.bidId) && b.bidId === winnerId) {
          outcome = 'winner-seat'; consumedAmount = b.price;
          escrows.set(b.bidId, { amount: b.price, status: 'consumed' });
        } else if (frozenIds.includes(b.bidId)) {
          outcome = 'loser-refunded'; returnedAmount = b.price;
          escrows.set(b.bidId, { amount: b.price, status: 'returned' });
          players[b.playerId].chips += b.price;
        } else {
          outcome = 'excluded-not-frozen';
        }
        ledger.push({ bidId: b.bidId, playerId: b.playerId, price: b.price, lockedAmount: b.price, returnedAmount, consumedAmount, outcome });
      }
      const winner = bids.get(winnerId);
      results[e.round] = {
        roundId: e.round,
        winnerBidId: winnerId,
        winnerPlayerId: winner ? winner.playerId : null,
        winnerPrice: winner ? winner.price : null,
        tieBroken,
        flagHolderId: order[rd.flagIndex],
        lockOrder: all.map((b) => ({ index: b.seq, seq: b.seq, bidId: b.bidId, playerId: b.playerId, publicAt: b.publicAt, price: b.price })),
        revealOrder: all.map((b, i) => ({ revealIndex: i + 1, bidId: b.bidId, playerId: b.playerId, publicAt: e.publicAt || e.at || '', price: b.price })),
        ledger
      };
      rd.status = 'revealed';
      if (market.tie.rotateAfterRound) flagIndex = (flagIndex + 1) % order.length;
    }
  }

  const wallets = {};
  for (const [id, p] of Object.entries(players)) wallets[id] = p.chips;
  const pot = [...escrows.values()].filter((x) => x.status === 'consumed').reduce((s, x) => s + x.amount, 0);
  const totalInitial = Object.values(players).reduce((s, p) => s + p.initial, 0);
  return { wallets, pot, results, totalInitial, conservationOk: totalInitial === Object.values(wallets).reduce((s, v) => s + v, 0) + pot };
}

module.exports = { derive };

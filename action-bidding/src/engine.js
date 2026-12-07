/*
 * 行动竞价 · 两轮暗标集市 —— 纯领域引擎（无 DOM / 无运行时依赖）
 *
 * 同一份代码同时服务于：
 *   - 浏览器图形入口 index.html（全局 ABEngine）
 *   - Node 场景脚本与 node:test（module.exports）
 *
 * 核心约定：
 *   1. 事件按进入顺序处理；同一时刻的事件仅靠到达序号 seq 区分先后。
 *   2. FREEZE 先把“可见信息”冻结成不可变快照，裁决只读取该快照。
 *   3. 密封承诺 = SHA-256(market|round|bid|player|price|nonce)，揭标时逐项验密。
 *   4. 平价由事先声明的“可轮转优先标志”裁决，不依赖到达先后。
 *   5. 每一笔报价都有独立押金行：锁定 / 退回 / 消费，逐项可对回。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ABEngine = api;
})(typeof self !== 'undefined' ? self : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

  /* ---------------- SHA-256（同步实现，浏览器/Node 结果一致） ---------------- */

  const SHA_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff) {
        const c2 = str.charCodeAt(++i);
        c = 0x10000 + ((c & 0x3ff) << 10) + (c2 & 0x3ff);
        out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      } else {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  function sha256Hex(message) {
    const bytes = typeof message === 'string' ? utf8Bytes(message) : message;
    const len = bytes.length;
    const total = Math.ceil((len + 9) / 64) * 64;
    const buf = new Uint8Array(total);
    buf.set(bytes);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    const bitHi = Math.floor((len * 8) / 0x100000000);
    const bitLo = (len * 8) >>> 0;
    dv.setUint32(total - 8, bitHi >>> 0);
    dv.setUint32(total - 4, bitLo);

    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);

    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const x = W[i - 15], y = W[i - 2];
        const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + s1 + ch + SHA_K[i] + W[i]) >>> 0;
        const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (s0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    let hex = '';
    for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, '0');
    return hex;
  }

  /* ---------------- 承诺 / 验密 ---------------- */

  function commitmentPayload(input) {
    return [input.marketId, input.roundId, input.bidId, input.playerId, String(input.price), input.nonce].join('|');
  }

  function makeCommitment(input) {
    return 'ab1:' + sha256Hex(commitmentPayload(input));
  }

  function verifyBidCommitment(bid, marketId) {
    if (!bid || !bid.nonce || !bid.commitment) return false;
    return makeCommitment({
      marketId: marketId || bid.marketId,
      roundId: bid.roundId,
      bidId: bid.bidId,
      playerId: bid.playerId,
      price: bid.price,
      nonce: bid.nonce
    }) === bid.commitment;
  }

  /* 密封委托（代理授权）承诺：abg1:SHA-256(市场|轮次|委托|本人|匿名席位|上限|nonce) */
  function proxyGrantPayload(input) {
    return [input.marketId, input.roundId, input.grantId, input.playerId, input.seatId, String(input.cap), input.nonce].join('|');
  }

  function makeProxyGrantCommitment(input) {
    return 'abg1:' + sha256Hex(proxyGrantPayload(input));
  }

  function verifyProxyGrant(grant, marketId) {
    if (!grant || !grant.nonce || !grant.commitment) return false;
    return makeProxyGrantCommitment({
      marketId: marketId || grant.marketId,
      roundId: grant.roundId,
      grantId: grant.grantId,
      playerId: grant.playerId,
      seatId: grant.seatId,
      cap: grant.cap,
      nonce: grant.nonce
    }) === grant.commitment;
  }

  /* 代理封标回执：abp1:SHA-256(市场|轮次|报价|委托|代理人|本人|价格|nonce)。
     匿名席位对外只见代理人与回执；本人归属在揭标后可凭承诺原语逐项验回。 */
  function proxyReceiptPayload(input) {
    return [input.marketId, input.roundId, input.bidId, input.grantId, input.agentId, input.playerId, String(input.price), input.nonce].join('|');
  }

  function makeProxyReceipt(input) {
    return 'abp1:' + sha256Hex(proxyReceiptPayload(input));
  }

  function verifyProxyReceipt(bid, marketId) {
    if (!bid || !bid.grantId || !bid.agentId || !bid.proxyReceipt) return false;
    return makeProxyReceipt({
      marketId: marketId || bid.marketId,
      roundId: bid.roundId,
      bidId: bid.bidId,
      grantId: bid.grantId,
      agentId: bid.agentId,
      playerId: bid.playerId,
      price: bid.price,
      nonce: bid.nonce
    }) === bid.proxyReceipt;
  }

  function randomNonce() {
    const rand = (len) => {
      const arr = new Uint8Array(len);
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(arr);
      else for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
      return Array.from(arr, (x) => x.toString(16).padStart(2, '0')).join('');
    };
    return 'n-' + rand(8);
  }

  function nowLabel() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  /* ---------------- 配置归一化 ---------------- */

  function normalizeConfig(cfg) {
    if (!cfg || !cfg.id || !Array.isArray(cfg.players) || !Array.isArray(cfg.rounds)) {
      throw new Error('MarketConfig 需要 id / players / rounds');
    }
    const tie = cfg.tie || {};
    const order = Array.isArray(tie.order) && tie.order.length >= 2 ? tie.order.slice() : cfg.players.map((p) => p.id);
    return {
      schema: 'ab-market/1',
      id: cfg.id,
      name: cfg.name || cfg.id,
      currency: cfg.currency || '筹码',
      withdrawalPolicy: cfg.withdrawalPolicy || 'before-freeze-only',
      players: cfg.players.map((p) => ({ id: p.id, name: p.name || p.id, chips: Math.max(0, Math.floor(p.chips || 0)), color: p.color || null })),
      seats: (cfg.seats || []).map((s) => ({ id: s.id, label: s.label || s.id })),
      rounds: cfg.rounds.map((r) => ({
        id: r.id,
        label: r.label || r.id,
        seatId: r.seatId || (cfg.seats && cfg.seats[0] && cfg.seats[0].id) || 'SEAT',
        seatLabel: r.seatLabel || null,
        deadlineAt: r.deadlineAt || '',
        revealAt: r.revealAt || ''
      })),
      tie: {
        order,
        flagIndex: Number.isInteger(tie.flagIndex) ? tie.flagIndex % order.length : 0,
        rotateAfterRound: tie.rotateAfterRound !== false,
        rule: tie.rule || 'cyclic-distance-from-flag'
      }
    };
  }

  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

  /* ---------------- 裁决（纯函数：只吃冻结快照） ---------------- */

  function cyclicDistance(order, flagIndex, playerId) {
    const idx = order.indexOf(playerId);
    if (idx < 0) return Number.MAX_SAFE_INTEGER;
    return (idx - flagIndex + order.length) % order.length;
  }

  function adjudicateRound(args) {
    const { round, seatLabel, tie, candidates } = args;
    const seatId = round.seatId;
    /* 候选按轮次归属：正式席位直报与匿名席位代理封标同轮竞争；
       只有显式标注了其他正式席位的报价才排除（多席位集市预留）。 */
    const inSeat = candidates.filter((b) => !b.seatId || b.seatId === seatId || b.anonymousSeatId || b.grantId);
    if (inSeat.length === 0) {
      return {
        roundId: round.id, seatId, seatLabel: seatLabel || seatId,
        winnerBidId: null, winnerPlayerId: null, winnerPrice: null,
        tieBroken: false, tieDecision: null, ranking: [], note: '冻结时无有效报价'
      };
    }
    const maxPrice = Math.max.apply(null, inSeat.map((b) => b.price));
    const tied = inSeat.filter((b) => b.price === maxPrice);
    const flagHolderId = tie.order[tie.flagIndex];
    const withDist = (b) => ({ bid: b, dist: cyclicDistance(tie.order, tie.flagIndex, b.playerId) });

    let winner;
    let tieBroken = false;
    let tieDecision = null;
    if (tied.length === 1) {
      winner = tied[0];
    } else {
      tieBroken = true;
      const rankedTie = tied.map(withDist).sort((x, y) => x.dist - y.dist || x.bid.seq - y.bid.seq);
      winner = rankedTie[0].bid;
      tieDecision = {
        rule: tie.rule,
        flagHolderId,
        flagIndex: tie.flagIndex,
        order: tie.order.slice(),
        tieGroup: tied.map((b) => ({ bidId: b.bidId, playerId: b.playerId, price: b.price, distance: cyclicDistance(tie.order, tie.flagIndex, b.playerId) })),
        chosenBidId: winner.bidId,
        reason: '同价 ' + maxPrice + '，按事先声明的轮转优先旗：旗手 ' + flagHolderId + ' 起沿轮转序最近者优先'
      };
    }

    const ranking = inSeat
      .map(withDist)
      .sort((x, y) => y.bid.price - x.bid.price || x.dist - y.dist || x.bid.seq - y.bid.seq)
      .map((x, i) => ({
        rank: i + 1,
        bidId: x.bid.bidId,
        playerId: x.bid.playerId,
        price: x.bid.price,
        lockSeq: x.bid.seq,
        tieDistance: x.bid.price === maxPrice ? x.dist : null,
        isWinner: x.bid.bidId === winner.bidId
      }));

    return {
      roundId: round.id,
      seatId,
      seatLabel: seatLabel || seatId,
      winnerBidId: winner.bidId,
      winnerPlayerId: winner.playerId,
      winnerPrice: winner.price,
      tieBroken,
      tieDecision,
      ranking
    };
  }

  /* ---------------- 会话（可变状态机，GUI 与回放共用） ---------------- */

  let eventCounter = 0;

  class MarketSession {
    constructor(config, options) {
      this.config = normalizeConfig(config);
      this.options = options || {};
      const nowIso = () => (this.options.now ? this.options.now() : new Date()).toISOString();
      this.state = {
        schema: 'ab-market/1',
        marketId: this.config.id,
        name: this.config.name,
        currency: this.config.currency,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        players: {},
        seats: this.config.seats.map((s) => ({ ...s })),
        tie: { ...this.config.tie, order: this.config.tie.order.slice() },
        rounds: this.config.rounds.map((r) => ({ ...r, status: 'open', seq: 0, freeze: null, result: null })),
        events: [],
        bids: {},
        proxyGrants: {},
        proxyDrafts: {},
        escrows: [],
        pot: 0
      };
      for (const p of this.config.players) {
        this.state.players[p.id] = { id: p.id, name: p.name, color: p.color, initialChips: p.chips, chips: p.chips };
      }
      this._eventSeqGlobal = 0;
    }

    get roundMap() {
      if (!this._roundMap) this._roundMap = {};
      return this._roundMap;
    }

    round(roundId) {
      const r = this.state.rounds.find((x) => x.id === roundId);
      if (!r) throw new Error('未知轮次: ' + roundId);
      return r;
    }

    player(playerId) {
      const p = this.state.players[playerId];
      if (!p) throw new Error('未知玩家: ' + playerId);
      return p;
    }

    nextEventId() {
      eventCounter += 1;
      this._eventSeqGlobal += 1;
      return 'evt-' + Date.now().toString(36) + '-' + this._eventSeqGlobal + '-' + eventCounter;
    }

    /* 录入并立即处理一个事件（回放与交互同一入口） */
    ingest(rawEvent) {
      const ev = { ...rawEvent };
      if (!ev.eventId) ev.eventId = this.nextEventId();
      const round = ev.round ? this.round(ev.round) : null;
      if (round) {
        if (Number.isInteger(ev.seq) && ev.seq > 0) {
          round.seq = Math.max(round.seq, ev.seq);
        } else {
          round.seq += 1;
          ev.seq = round.seq;
        }
      }
      ev.loggedAt = new Date().toISOString();
      this.state.events.push(ev);
      this.state.updatedAt = ev.loggedAt;

      /* 误交防线：本机预览/草稿只属于 proxyDrafts 集合，任何预览态事件
         都不允许进入正式状态机，避免在 FREEZE 快照时被带进正式结果。 */
      if (ev.preview || ev.draftOnly) {
        ev.effect = { accepted: false, rejectedAsPreview: true, reason: '预览/草稿事件不得入正式事件流（应先转为正式密封）' };
        return ev;
      }

      switch (ev.type) {
        case 'BID': ev.effect = this.handleBid(ev); break;
        case 'WITHDRAW': ev.effect = this.handleWithdraw(ev); break;
        case 'FREEZE': ev.effect = this.handleFreeze(ev); break;
        case 'REVEAL': ev.effect = this.handleReveal(ev); break;
        case 'FLAG_ROTATE': ev.effect = this.handleFlagRotate(ev); break;
        case 'PROXY_GRANT': ev.effect = this.handleProxyGrant(ev); break;
        case 'PROXY_REVOKE': ev.effect = this.handleProxyRevoke(ev); break;
        case 'PROXY_BID': ev.effect = this.handleProxyBid(ev); break;
        default: ev.effect = { accepted: false, reason: 'unknown-event-type:' + ev.type };
      }
      return ev;
    }

    findActiveBid(roundId, playerId) {
      return Object.values(this.state.bids).find((b) => b.roundId === roundId && b.playerId === playerId && b.state === 'sealed') || null;
    }

    escrowOf(bidId) {
      return this.state.escrows.find((e) => e.bidId === bidId) || null;
    }

    releaseEscrow(bidId, reason) {
      const esc = this.escrowOf(bidId);
      const bid = this.state.bids[bidId];
      if (!esc || esc.status !== 'locked') return false;
      esc.status = 'returned';
      esc.reason = reason;
      esc.returnedAtSeq = bid ? bid._closeSeq : null;
      this.player(bid.playerId).chips += esc.amount;
      return true;
    }

    handleBid(ev) {
      if (ev.preview || ev.draftOnly) {
        return { accepted: false, rejectedAsPreview: true, reason: '预览/草稿报价不得入正式集合' };
      }
      const round = this.round(ev.round);
      const player = this.player(ev.playerId);
      const price = Number(ev.price);
      if (!Number.isInteger(price) || price <= 0) return { accepted: false, reason: '报价必须为正整数筹码' };
      if (round.status !== 'open') return { accepted: false, reason: '轮次已' + (round.status === 'frozen' ? '冻结，截止后报价不受理' : '揭标') };
      if (!ev.bidId) return { accepted: false, reason: '缺少 bidId' };
      if (this.state.bids[ev.bidId]) return { accepted: false, reason: 'bidId 已存在: ' + ev.bidId };

      /* 先解析替换目标：活跃首报的押金会在本次提交中释放，
         因此可支付能力 = 可用筹码 + 将被释放的旧押金（净增报价校验）。 */
      let oldActiveReplacement = null;
      if (ev.replaces) {
        const old = this.state.bids[ev.replaces];
        if (old && (old.roundId !== ev.round || old.playerId !== ev.playerId)) {
          return { accepted: false, reason: '替换目标不属于本轮本玩家' };
        }
        if (old && old.state === 'sealed') oldActiveReplacement = old;
      } else {
        const active = this.findActiveBid(ev.round, ev.playerId);
        if (active) return { accepted: false, reason: '该玩家本轮已有在标报价 ' + active.bidId + '，请以 replaces 提交第二次报价' };
      }
      const spendable = player.chips + (oldActiveReplacement ? oldActiveReplacement.price : 0);
      if (price > spendable) {
        return { accepted: false, reason: '筹码不足：新报价 ' + price + '，当前可用 ' + player.chips + (oldActiveReplacement ? ' + 旧押金 ' + oldActiveReplacement.price : '') };
      }

      let replacedBidId = null;
      let replaceNote = null;
      if (ev.replaces) {
        const old = this.state.bids[ev.replaces];
        if (!old) {
          replaceNote = '替换目标不存在，按新报价受理';
        } else if (old.state === 'sealed') {
          old.state = 'superseded';
          old.supersededBy = ev.bidId;
          old._closeSeq = ev.seq;
          this.releaseEscrow(old.bidId, 'superseded-by-' + ev.bidId);
          replacedBidId = old.bidId;
          replaceNote = '第二次报价替换首报，首报押金即时退回';
        } else {
          replacedBidId = old.bidId;
          replaceNote = '替换目标已处于 ' + old.state + '，无重复退款';
        }
      }

      const nonce = ev.nonce || randomNonce();
      const commitment = makeCommitment({
        marketId: this.state.marketId,
        roundId: ev.round,
        bidId: ev.bidId,
        playerId: ev.playerId,
        price,
        nonce
      });
      const bid = {
        bidId: ev.bidId,
        marketId: this.state.marketId,
        roundId: ev.round,
        playerId: ev.playerId,
        seatId: ev.seatId || round.seatId,
        price,
        nonce,
        commitment,
        seq: ev.seq,
        at: ev.at || '',
        publicAt: ev.publicAt || ev.at || '',
        state: 'sealed',
        replaces: ev.replaces || null,
        annotation: ev.annotation || null,
        createdAtSeq: ev.seq,
        revealedAt: null,
        verify: null,
        outcome: null
      };
      this.state.bids[bid.bidId] = bid;
      this.state.escrows.push({
        escrowId: 'esc-' + bid.bidId,
        bidId: bid.bidId,
        roundId: ev.round,
        playerId: ev.playerId,
        amount: price,
        status: 'locked',
        reason: 'sealed-bid-deposit',
        lockedAtSeq: ev.seq
      });
      player.chips -= price;

      return {
        accepted: true,
        bidId: bid.bidId,
        commitment,
        seq: ev.seq,
        chipsAfterLock: player.chips,
        replacedBidId,
        replaceNote
      };
    }

    handleWithdraw(ev) {
      const round = this.round(ev.round);
      const targetId = ev.targetBidId;
      const bid = this.state.bids[targetId];
      if (round.status !== 'open') {
        return {
          accepted: false,
          late: true,
          reason: round.status === 'frozen' ? '冻结后到达的撤回：不予受理，冻结集合不变' : '揭标后到达的撤回：不予受理',
          targetBidId: targetId,
          frozen: true
        };
      }
      if (!bid) return { accepted: false, reason: '撤回目标不存在: ' + targetId };
      if (bid.state !== 'sealed') {
        return { accepted: false, reason: '目标报价已 ' + bid.state + '，撤回为空操作（不重复退押金）', targetBidId: targetId, targetState: bid.state };
      }
      bid.state = 'withdrawn';
      bid.withdrawnAtSeq = ev.seq;
      bid._closeSeq = ev.seq;
      const released = this.releaseEscrow(bid.bidId, 'withdrawn-at-seq-' + ev.seq);
      return {
        accepted: true,
        targetBidId: targetId,
        returnedAmount: bid.price,
        released,
        chipsAfter: this.player(bid.playerId).chips
      };
    }

    handleFlagRotate(ev) {
      const before = this.state.tie.flagIndex;
      const n = this.state.tie.order.length;
      this.state.tie.flagIndex = Number.isInteger(ev.toIndex) ? ((ev.toIndex % n) + n) % n : (before + 1) % n;
      return { beforeIndex: before, afterIndex: this.state.tie.flagIndex, holderId: this.state.tie.order[this.state.tie.flagIndex] };
    }

    findActiveGrant(roundId, grantId) {
      const g = this.state.proxyGrants[grantId];
      return g && g.roundId === roundId && g.state === 'sealed' ? g : null;
    }

    /* 密封委托：拍卖师失联后，本人把代理上限封成匿名席位可验的承诺。
       委托只在本轮（换桌前）有效；上限必须高于本人本轮在标首报。 */
    handleProxyGrant(ev) {
      const round = this.round(ev.round);
      const player = this.player(ev.playerId);
      const cap = Number(ev.cap);
      if (round.status !== 'open') {
        return { accepted: false, late: round.status !== 'open', reason: '轮次已' + (round.status === 'frozen' ? '冻结，委托截止后不受理' : '揭标，委托不受理'), grantId: ev.grantId || null };
      }
      if (!ev.grantId) return { accepted: false, reason: '缺少 grantId' };
      if (this.state.proxyGrants[ev.grantId]) return { accepted: false, reason: 'grantId 已存在: ' + ev.grantId };
      if (!Number.isInteger(cap) || cap <= 0) return { accepted: false, reason: '代理上限必须为正整数筹码' };
      const activeBid = this.findActiveBid(ev.round, ev.playerId);
      /* 上限口径与报价一致：委托若替换在标首报，旧押金会在封标时释放 */
      const spendable = player.chips + (activeBid ? activeBid.price : 0);
      if (cap > spendable) return { accepted: false, reason: '代理上限超过本人可支付能力：上限 ' + cap + '，可用 ' + player.chips + (activeBid ? ' + 在标押金 ' + activeBid.price : '') };
      if (activeBid && cap <= activeBid.price) {
        return { accepted: false, reason: '代理上限必须高于本人在标首报 ' + activeBid.price + '（现上限 ' + cap + '）' };
      }
      const seatId = ev.seatId || round.seatId;
      const nonce = ev.nonce || randomNonce();
      const commitment = makeProxyGrantCommitment({
        marketId: this.state.marketId,
        roundId: ev.round,
        grantId: ev.grantId,
        playerId: ev.playerId,
        seatId,
        cap,
        nonce
      });
      const grant = {
        grantId: ev.grantId,
        marketId: this.state.marketId,
        roundId: ev.round,
        playerId: ev.playerId,
        seatId,
        cap,
        nonce,
        commitment,
        seq: ev.seq,
        at: ev.at || '',
        publicAt: ev.publicAt || ev.at || '',
        state: 'sealed',
        createdAtSeq: ev.seq,
        revokedAtSeq: null,
        exercisedBy: null,
        verify: null
      };
      this.state.proxyGrants[grant.grantId] = grant;
      return { accepted: true, grantId: grant.grantId, commitment, seq: ev.seq, state: 'sealed' };
    }

    /* 撤权：与撤回同规则，只在换桌（冻结）之前受理；迟到撤权为空操作，
       不得改变冻结集合，也就不能改变谁领走牌面。 */
    handleProxyRevoke(ev) {
      const round = this.round(ev.round);
      const grant = this.state.proxyGrants[ev.grantId];
      /* 逾期优先：换桌（冻结）后到达的撤权一律不受理，且不改变任何状态 */
      if (round.status !== 'open') {
        return {
          accepted: false,
          late: true,
          reason: round.status === 'frozen' ? '冻结后到达的撤权：不予受理，委托与冻结集合不变' : '揭标后到达的撤权：不予受理',
          grantId: ev.grantId || null,
          frozen: true
        };
      }
      if (!grant) return { accepted: false, reason: '撤权目标委托不存在: ' + ev.grantId };
      if (grant.state !== 'sealed') {
        return { accepted: false, reason: '委托已处于 ' + grant.state + '，撤权为空操作', grantId: grant.grantId, targetState: grant.state };
      }
      grant.state = 'revoked';
      grant.revokedAtSeq = ev.seq;
      return { accepted: true, grantId: grant.grantId, state: 'revoked', seq: ev.seq };
    }

    /* 代理封标：代理人凭未撤委托，在匿名席位替本人密封报价。
       价格不得超过委托上限；成功后委托标记 exercised，回执绑定本人归属。 */
    handleProxyBid(ev) {
      const round = this.round(ev.round);
      if (round.status !== 'open') return { accepted: false, reason: '轮次已' + (round.status === 'frozen' ? '冻结，截止后代理封标不受理' : '揭标') };
      const grant = this.state.proxyGrants[ev.grantId];
      if (!grant) return { accepted: false, reason: '代理委托不存在: ' + ev.grantId };
      if (grant.roundId !== ev.round) return { accepted: false, reason: '委托不属于本轮（换桌后旧委托不受理）' };
      if (grant.state === 'revoked') return { accepted: false, reason: '委托已在换桌前撤权，代理封标不受理' };
      if (grant.state === 'exercised') return { accepted: false, reason: '委托已被代理封标使用：' + grant.exercisedBy };
      if (grant.state !== 'sealed') return { accepted: false, reason: '委托状态 ' + grant.state + ' 不可代理封标' };
      const price = Number(ev.price);
      if (!Number.isInteger(price) || price <= 0) return { accepted: false, reason: '代理报价必须为正整数筹码' };
      if (price > grant.cap) return { accepted: false, reason: '代理报价 ' + price + ' 超过委托上限 ' + grant.cap };
      if (!ev.bidId) return { accepted: false, reason: '缺少 bidId' };
      if (this.state.bids[ev.bidId]) return { accepted: false, reason: 'bidId 已存在: ' + ev.bidId };

      const active = this.findActiveBid(ev.round, grant.playerId);
      const bidEvent = {
        ...ev,
        type: 'BID',
        playerId: grant.playerId,
        seatId: grant.seatId,
        price,
        replaces: active ? active.bidId : null
      };
      const fx = this.handleBid(bidEvent);
      if (!fx.accepted) return fx;

      const bid = this.state.bids[ev.bidId];
      bid.agentId = ev.agentId;
      bid.grantId = grant.grantId;
      bid.anonymousSeatId = grant.seatId;
      bid.proxyReceipt = makeProxyReceipt({
        marketId: this.state.marketId,
        roundId: ev.round,
        bidId: ev.bidId,
        grantId: grant.grantId,
        agentId: ev.agentId,
        playerId: grant.playerId,
        price,
        nonce: bid.nonce
      });
      grant.state = 'exercised';
      grant.exercisedBy = ev.bidId;
      fx.agentId = ev.agentId;
      fx.grantId = grant.grantId;
      fx.proxyReceipt = bid.proxyReceipt;
      fx.principalId = grant.playerId;
      return fx;
    }

    /* ---------------- 代理预览草稿（仅本机，绝不入正式事件流/冻结快照） ---------------- */

    saveProxyDraft(input) {
      const round = this.round(input.roundId);
      const grant = this.findActiveGrant(input.roundId, input.grantId);
      if (!grant) throw new Error('预览草稿需要一份未撤密封委托: ' + input.grantId);
      const price = Number(input.price);
      if (!Number.isInteger(price) || price <= 0) throw new Error('预览价格必须为正整数');
      if (price > grant.cap) throw new Error('预览价格超过委托上限 ' + grant.cap);
      const draftId = input.draftId || ('draft-' + input.roundId + '-' + input.grantId);
      this.state.proxyDrafts[draftId] = {
        draftId,
        roundId: input.roundId,
        grantId: grant.grantId,
        agentId: input.agentId || null,
        principalId: grant.playerId,
        seatId: grant.seatId,
        price,
        previewOnly: true,
        updatedAtSeq: round.seq,
        note: '本机预览：尚未密封，不入序、不冻结、不裁决'
      };
      return this.state.proxyDrafts[draftId];
    }

    discardProxyDraft(draftId) {
      if (Object.prototype.hasOwnProperty.call(this.state.proxyDrafts, draftId)) {
        delete this.state.proxyDrafts[draftId];
        return true;
      }
      return false;
    }

    /* 预览转正：把草稿作为正式 PROXY_BID 入序（同一入口，走完整校验）。 */
    promoteProxyDraft(draftId, bidId, at) {
      const draft = this.state.proxyDrafts[draftId];
      if (!draft) throw new Error('预览草稿不存在: ' + draftId);
      const ev = this.ingest({
        type: 'PROXY_BID',
        round: draft.roundId,
        grantId: draft.grantId,
        agentId: draft.agentId,
        price: draft.price,
        bidId: bidId || ('pb-' + draft.roundId + '-' + draft.grantId + '-' + Date.now().toString(36)),
        at: at || nowLabel(),
        publicAt: at || nowLabel()
      });
      if (ev.effect.accepted) this.discardProxyDraft(draftId);
      return ev;
    }

    /* 冻结：只快照可见信息，后续裁决只读快照 */
    handleFreeze(ev) {
      const round = this.round(ev.round);
      if (round.status !== 'open') return { accepted: false, reason: '轮次已冻结/揭标' };
      /* 防误交不变量：预览草稿与正式报价集合必须互不相通 */
      const leaked = Object.values(this.state.bids).filter((b) => b.roundId === ev.round && (b.previewOnly || b.state === 'preview'));
      if (leaked.length) {
        throw new Error('冻结前检出预览草稿混入正式报价集合: ' + leaked.map((b) => b.bidId).join(','));
      }
      round.status = 'frozen';
      const roundEvents = this.state.events.filter((e) => e.round === ev.round);
      const visible = Object.values(this.state.bids)
        .filter((b) => b.roundId === ev.round && b.state === 'sealed')
        .sort((a, b) => a.seq - b.seq);
      const sealedGrants = Object.values(this.state.proxyGrants)
        .filter((g) => g.roundId === ev.round && g.state === 'sealed')
        .sort((a, b) => a.seq - b.seq);
      const draftCount = Object.values(this.state.proxyDrafts).filter((d) => d.roundId === ev.round).length;
      round.freeze = {
        frozenAt: ev.at || ev.publicAt || new Date().toISOString(),
        freezeSeq: ev.seq,
        deadlineAt: round.deadlineAt,
        withdrawalPolicy: this.config.withdrawalPolicy,
        eventOrder: roundEvents.map((e) => ({
          seq: e.seq,
          eventId: e.eventId,
          type: e.type,
          roundId: e.round,
          playerId: e.playerId || (e.bidId && this.state.bids[e.bidId] ? this.state.bids[e.bidId].playerId : null) || (e.targetBidId && this.state.bids[e.targetBidId] ? this.state.bids[e.targetBidId].playerId : null),
          bidId: e.bidId || e.targetBidId || null,
          grantId: e.grantId || null,
          at: e.at || '',
          publicAt: e.publicAt || e.at || '',
          effectSummary: summarizeEffect(e)
        })),
        commitments: visible.map((b) => ({ bidId: b.bidId, playerId: b.playerId, commitment: b.commitment, seq: b.seq, publicAt: b.publicAt, priceSealed: b.price, grantId: b.grantId || null, agentId: b.agentId || null, proxyReceipt: b.proxyReceipt || null })),
        proxyGrants: sealedGrants.map((g) => ({ grantId: g.grantId, playerId: g.playerId, seatId: g.seatId, cap: g.cap, commitment: g.commitment, seq: g.seq, publicAt: g.publicAt })),
        excludedPreviewDraftCount: draftCount,
        tieFlag: clone(this.state.tie)
      };
      return {
        accepted: true,
        frozenAt: round.freeze.frozenAt,
        freezeSeq: ev.seq,
        visibleCommitmentCount: visible.length,
        sealedGrantCount: sealedGrants.length,
        excludedPreviewDraftCount: draftCount,
        orderLength: round.freeze.eventOrder.length
      };
    }

    /* 揭标：同一轮次批量揭晓全部承诺 → 验密 → 用冻结快照裁决 → 逐项对账 */
    handleReveal(ev) {
      const round = this.round(ev.round);
      if (round.status !== 'frozen') return { accepted: false, reason: '只有已冻结轮次可以揭标（当前状态 ' + round.status + '）' };
      const snap = round.freeze;
      const revealAt = ev.publicAt || ev.at || new Date().toISOString();

      const allBids = Object.values(this.state.bids)
        .filter((b) => b.roundId === ev.round)
        .sort((a, b) => a.seq - b.seq);

      const revealSequence = allBids.map((b, i) => {
        const ok = verifyBidCommitment(b, this.state.marketId);
        b.verify = ok ? 'ok' : 'fail';
        b.revealedAt = revealAt;
        const receiptOk = b.proxyReceipt ? verifyProxyReceipt(b, this.state.marketId) : null;
        return {
          revealIndex: i + 1,
          bidId: b.bidId,
          roundId: b.roundId,
          playerId: b.playerId,
          agentId: b.agentId || null,
          grantId: b.grantId || null,
          anonymousSeatId: b.anonymousSeatId || null,
          price: b.price,
          nonce: b.nonce,
          commitment: b.commitment,
          proxyReceipt: b.proxyReceipt || null,
          proxyReceiptVerify: receiptOk,
          verify: b.verify,
          lockSeq: b.seq,
          lockPublicAt: b.publicAt,
          publicAt: revealAt,
          revealMode: 'same-round-batch',
          stateBeforeAdjudication: b.state
        };
      });

      /* 委托收口：冻结快照里仍 sealed 的委托，未行权即随揭标过期；已行权的核对回执 */
      for (const g of Object.values(this.state.proxyGrants).filter((g) => g.roundId === ev.round)) {
        g.verify = verifyProxyGrant(g, this.state.marketId) ? 'ok' : 'fail';
        if (g.state === 'sealed') {
          g.state = 'expired-unexercised';
        }
      }

      const candidateBids = snap.commitments.map((c) => this.state.bids[c.bidId]).filter(Boolean);
      const seat = this.state.seats.find((s) => s.id === round.seatId);
      const adjudication = adjudicateRound({
        round,
        seatLabel: round.seatLabel || (seat && seat.label) || round.seatId,
        tie: snap.tieFlag,
        candidates: candidateBids
      });

      /* 押金逐项结算：冻结集合内的有效报价 */
      const ledger = [];
      for (const b of allBids) {
        const esc = this.escrowOf(b.bidId);
        const isCandidate = snap.commitments.some((c) => c.bidId === b.bidId);
        let outcome;
        let returnedAmount = 0;
        let consumedAmount = 0;
        if (b.state === 'withdrawn') {
          outcome = 'withdrawn-returned';
          returnedAmount = b.price;
        } else if (b.state === 'superseded') {
          outcome = 'superseded-returned';
          returnedAmount = b.price;
        } else if (isCandidate && adjudication.winnerBidId === b.bidId) {
          b.state = 'revealed-winner';
          b.outcome = 'winner';
          outcome = 'winner-seat';
          consumedAmount = b.price;
          if (esc && esc.status === 'locked') { esc.status = 'consumed'; esc.reason = 'won-seat-' + adjudication.seatId; }
          this.state.pot += b.price;
        } else if (isCandidate) {
          b.state = 'revealed-loser';
          b.outcome = 'loser';
          outcome = 'loser-refunded';
          returnedAmount = b.price;
          this.releaseEscrow(b.bidId, 'loser-refund-at-reveal');
        } else {
          outcome = 'excluded-not-frozen';
        }
        ledger.push({
          bidId: b.bidId,
          roundId: b.roundId,
          playerId: b.playerId,
          playerName: this.state.players[b.playerId].name,
          price: b.price,
          lockSeq: b.seq,
          lockPublicAt: b.publicAt,
          commitment: b.commitment,
          verify: b.verify,
          lifecycle: b.state,
          lockedAmount: b.price,
          returnedAmount,
          consumedAmount,
          netChipsEffect: consumedAmount - returnedAmount,
          outcome,
          seatId: outcome === 'winner-seat' ? adjudication.seatId : null,
          seatLabel: outcome === 'winner-seat' ? adjudication.seatLabel : null,
          replaces: b.replaces,
          grantId: b.grantId || null,
          agentId: b.agentId || null,
          anonymousSeatId: b.anonymousSeatId || null,
          proxyReceipt: b.proxyReceipt || null,
          proxyReceiptVerify: b.proxyReceipt ? verifyProxyReceipt(b, this.state.marketId) : null,
          annotation: b.annotation || null
        });
      }

      const grantLedger = Object.values(this.state.proxyGrants)
        .filter((g) => g.roundId === ev.round)
        .sort((a, b) => a.seq - b.seq)
        .map((g) => ({
          grantId: g.grantId,
          playerId: g.playerId,
          seatId: g.seatId,
          cap: g.cap,
          commitment: g.commitment,
          verify: g.verify,
          state: g.state,
          exercisedBy: g.exercisedBy || null,
          revokedAtSeq: g.revokedAtSeq || null
        }));

      round.status = 'revealed';
      round.result = {
        revealedAt: revealAt,
        revealSeq: ev.seq,
        adjudication,
        revealSequence,
        ledger,
        grantLedger,
        freezeDigest: freezeDigest(snap)
      };

      if (this.state.tie.rotateAfterRound) {
        const n = this.state.tie.order.length;
        this.state.tie.flagIndex = (this.state.tie.flagIndex + 1) % n;
        round.result.flagRotatedTo = {
          flagIndex: this.state.tie.flagIndex,
          holderId: this.state.tie.order[this.state.tie.flagIndex]
        };
      }
      return {
        accepted: true,
        revealedAt: revealAt,
        winnerBidId: adjudication.winnerBidId,
        winnerPlayerId: adjudication.winnerPlayerId,
        seatId: adjudication.seatId,
        tieBroken: adjudication.tieBroken,
        revealCount: revealSequence.length,
        ledgerCount: ledger.length
      };
    }

    /* 供 GUI 主动提交（交互入口，字段由界面组装） */
    submitBid(input) {
      return this.ingest({
        type: 'BID',
        round: input.roundId,
        playerId: input.playerId,
        seatId: input.seatId,
        price: input.price,
        bidId: input.bidId || ('bid-' + this.state.marketId + '-' + input.roundId + '-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e4)),
        nonce: input.nonce,
        replaces: input.replaces || null,
        at: input.at || nowLabel(),
        publicAt: input.publicAt || input.at || nowLabel(),
        annotation: input.annotation || null
      });
    }

    withdrawBid(input) {
      return this.ingest({
        type: 'WITHDRAW',
        round: input.roundId,
        playerId: input.playerId || null,
        targetBidId: input.targetBidId,
        at: input.at || nowLabel(),
        publicAt: input.publicAt || input.at || nowLabel(),
        reason: input.reason || null
      });
    }

    freezeRound(roundId, at) {
      return this.ingest({ type: 'FREEZE', round: roundId, at: at || nowLabel(), publicAt: at || nowLabel() });
    }

    revealRound(roundId, at) {
      return this.ingest({ type: 'REVEAL', round: roundId, at: at || nowLabel(), publicAt: at || nowLabel() });
    }

    rotateFlag(toIndex) {
      return this.ingest({ type: 'FLAG_ROTATE', toIndex: Number.isInteger(toIndex) ? toIndex : null, at: nowLabel(), publicAt: nowLabel() });
    }

    submitProxyGrant(input) {
      return this.ingest({
        type: 'PROXY_GRANT',
        round: input.roundId,
        playerId: input.playerId,
        seatId: input.seatId,
        cap: input.cap,
        grantId: input.grantId || ('gr-' + this.state.marketId + '-' + input.roundId + '-' + input.playerId + '-' + Date.now().toString(36)),
        nonce: input.nonce,
        at: input.at || nowLabel(),
        publicAt: input.publicAt || input.at || nowLabel()
      });
    }

    revokeProxyGrant(input) {
      return this.ingest({
        type: 'PROXY_REVOKE',
        round: input.roundId,
        grantId: input.grantId,
        at: input.at || nowLabel(),
        publicAt: input.publicAt || input.at || nowLabel()
      });
    }

    submitProxyBid(input) {
      return this.ingest({
        type: 'PROXY_BID',
        round: input.roundId,
        grantId: input.grantId,
        agentId: input.agentId,
        price: input.price,
        bidId: input.bidId || ('pb-' + this.state.marketId + '-' + input.roundId + '-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e4)),
        at: input.at || nowLabel(),
        publicAt: input.publicAt || input.at || nowLabel(),
        annotation: input.annotation || null
      });
    }

    /* ---------------- 视图模型：锁价 / 揭价序列 ---------------- */

    lockSequence(roundId) {
      return Object.values(this.state.bids)
        .filter((b) => b.roundId === roundId)
        .sort((a, b) => a.seq - b.seq)
        .map((b, i) => ({
          index: i + 1,
          seq: b.seq,
          bidId: b.bidId,
          roundId: b.roundId,
          playerId: b.playerId,
          playerName: this.state.players[b.playerId].name,
          seatId: b.seatId,
          price: b.price,
          commitment: b.commitment,
          publicAt: b.publicAt,
          at: b.at,
          state: b.state,
          replaces: b.replaces,
          annotation: b.annotation || null,
          maskedPrice: '•••'
        }));
    }

    revealSequence(roundId) {
      const r = this.round(roundId);
      return r.result ? r.result.revealSequence.map((x) => ({
        ...x,
        playerName: this.state.players[x.playerId].name,
        state: this.state.bids[x.bidId] ? this.state.bids[x.bidId].state : x.stateBeforeAdjudication
      })) : null;
    }

    reconciliation(roundId) {
      const r = this.round(roundId);
      return r.result ? r.result.ledger : null;
    }

    marketSummary() {
      const totalInitial = Object.values(this.state.players).reduce((s, p) => s + p.initialChips, 0);
      const totalWallets = Object.values(this.state.players).reduce((s, p) => s + p.chips, 0);
      const consumed = this.state.escrows.filter((e) => e.status === 'consumed').reduce((s, e) => s + e.amount, 0);
      const locked = this.state.escrows.filter((e) => e.status === 'locked').reduce((s, e) => s + e.amount, 0);
      const returned = this.state.escrows.filter((e) => e.status === 'returned').reduce((s, e) => s + e.amount, 0);
      const conservationOk = totalInitial === totalWallets + consumed + locked;
      const commitmentChecks = Object.values(this.state.bids).map((b) => ({ bidId: b.bidId, ok: verifyBidCommitment(b, this.state.marketId) }));
      const grantChecks = Object.values(this.state.proxyGrants).map((g) => ({ grantId: g.grantId, ok: verifyProxyGrant(g, this.state.marketId) }));
      const receiptChecks = Object.values(this.state.bids).filter((b) => b.proxyReceipt).map((b) => ({ bidId: b.bidId, ok: verifyProxyReceipt(b, this.state.marketId) }));
      return {
        totalInitial, totalWallets, consumed, locked, returned, pot: this.state.pot,
        conservationOk,
        commitmentsAllOk: commitmentChecks.every((c) => c.ok),
        commitmentChecks,
        grantChecksAllOk: grantChecks.every((c) => c.ok),
        grantChecks,
        proxyReceiptsAllOk: receiptChecks.every((c) => c.ok),
        proxyReceiptChecks: receiptChecks,
        previewDraftsHeld: Object.keys(this.state.proxyDrafts).length,
        finalSeats: this.state.rounds.filter((r) => r.result).map((r) => ({
          roundId: r.id, roundLabel: r.label, seatId: r.result.adjudication.seatId,
          seatLabel: r.result.adjudication.seatLabel,
          winnerPlayerId: r.result.adjudication.winnerPlayerId,
          winnerName: r.result.adjudication.winnerPlayerId ? this.state.players[r.result.adjudication.winnerPlayerId].name : null,
          winnerBidId: r.result.adjudication.winnerBidId,
          winnerPrice: r.result.adjudication.winnerPrice,
          tieBroken: r.result.adjudication.tieBroken
        }))
      };
    }

    /* 逐玩家复盘：本人真正摸到（密封/揭晓）的报价，区分本人直报与代理封标 */
    playerReview(playerId) {
      this.player(playerId);
      const bids = Object.values(this.state.bids)
        .filter((b) => b.playerId === playerId)
        .sort((a, b) => a.seq - b.seq)
        .map((b) => ({
          bidId: b.bidId, roundId: b.roundId, price: b.price, seq: b.seq,
          state: b.state, commitment: b.commitment, verify: b.verify,
          viaProxy: !!b.grantId, grantId: b.grantId || null, agentId: b.agentId || null,
          anonymousSeatId: b.anonymousSeatId || null,
          proxyReceipt: b.proxyReceipt || null,
          proxyReceiptVerify: b.proxyReceipt ? verifyProxyReceipt(b, this.state.marketId) : null,
          outcome: b.outcome || null
        }));
      const grants = Object.values(this.state.proxyGrants)
        .filter((g) => g.playerId === playerId)
        .sort((a, b) => a.seq - b.seq)
        .map((g) => ({ grantId: g.grantId, roundId: g.roundId, seatId: g.seatId, cap: g.cap, state: g.state, commitment: g.commitment, verify: g.verify, exercisedBy: g.exercisedBy || null }));
      const p = this.state.players[playerId];
      return { playerId, name: p.name, initialChips: p.initialChips, chips: p.chips, bids, grants };
    }

    /* 领牌人的密封回执：胜者报价的承诺与（若为代理封标）委托/回执验密链 */
    winnerReceipt(roundId) {
      const r = this.round(roundId);
      if (!r.result) return null;
      const wbId = r.result.adjudication.winnerBidId;
      if (!wbId) return null;
      const b = this.state.bids[wbId];
      const receipt = {
        roundId,
        bidId: wbId,
        winnerPlayerId: b.playerId,
        commitment: b.commitment,
        commitmentVerify: verifyBidCommitment(b, this.state.marketId),
        viaProxy: !!b.grantId
      };
      if (b.grantId) {
        const g = this.state.proxyGrants[b.grantId];
        receipt.agentId = b.agentId;
        receipt.anonymousSeatId = b.anonymousSeatId;
        receipt.grantId = b.grantId;
        receipt.proxyReceipt = b.proxyReceipt;
        receipt.proxyReceiptVerify = verifyProxyReceipt(b, this.state.marketId);
        receipt.grantCommitment = g ? g.commitment : null;
        receipt.grantVerify = g ? verifyProxyGrant(g, this.state.marketId) : false;
      }
      return receipt;
    }

    /* 证据审计：供图形界面在导入副本后指出“还缺哪项依据” */
    evidenceAudit() {
      const findings = [];
      const rounds = this.state.rounds;
      for (const r of rounds) {
        if (r.result) {
          const wr = this.winnerReceipt(r.id);
          if (!wr || !wr.commitmentVerify) findings.push({ roundId: r.id, code: 'winner-commitment', label: '领牌人密封承诺缺失或验密失败' });
          if (wr && wr.viaProxy && !wr.proxyReceiptVerify) findings.push({ roundId: r.id, code: 'proxy-receipt', label: '代理封标的密封回执验密失败' });
          if (wr && wr.viaProxy && !wr.grantVerify) findings.push({ roundId: r.id, code: 'proxy-grant', label: '密封委托承诺缺失或验密失败' });
        }
      }
      const rotationEvents = this.state.events.filter((e) => e.type === 'FLAG_ROTATE');
      const revealedRounds = rounds.filter((r) => r.result);
      for (let i = 0; i < revealedRounds.length; i++) {
        const r = revealedRounds[i];
        const autoRotated = !!r.result.flagRotatedTo;
        const eventAfter = rotationEvents.some((e) => e.round === r.id);
        if (!autoRotated && !eventAfter) {
          findings.push({ roundId: r.id, code: 'seat-swap', label: '缺少「桌位已交换」旁证：本轮揭标后无旗标轮转记录，换桌依据不完整' });
        }
      }
      for (const g of Object.values(this.state.proxyGrants)) {
        if (g.verify === 'fail') findings.push({ roundId: g.roundId, code: 'grant-tamper', label: '委托 ' + g.grantId + ' 验密失败（可能被篡改）' });
      }
      return {
        ok: findings.length === 0,
        findings,
        haveRotationEvidence: rotationEvents.length > 0 || revealedRounds.some((r) => r.result.flagRotatedTo),
        grantCount: Object.keys(this.state.proxyGrants).length,
        proxyBidCount: Object.values(this.state.bids).filter((b) => b.grantId).length,
        previewDraftCount: Object.keys(this.state.proxyDrafts).length
      };
    }

    serialize() { return JSON.stringify(this.state); }
    static hydrate(json) {
      const data = typeof json === 'string' ? JSON.parse(json) : json;
      const s = new MarketSession({ id: data.marketId, name: data.name, currency: data.currency, players: Object.values(data.players).map((p) => ({ id: p.id, name: p.name, chips: p.initialChips, color: p.color })), seats: data.seats, rounds: data.rounds.map((r) => ({ id: r.id, label: r.label, seatId: r.seatId, seatLabel: r.seatLabel, deadlineAt: r.deadlineAt, revealAt: r.revealAt })), tie: data.tie });
      s.state = data;
      if (!s.state.proxyGrants) s.state.proxyGrants = {};
      if (!s.state.proxyDrafts) s.state.proxyDrafts = {};
      s.config = normalizeConfig({ id: data.marketId, name: data.name, currency: data.currency, players: Object.values(data.players).map((p) => ({ id: p.id, name: p.name, chips: p.initialChips, color: p.color })), seats: data.seats, rounds: data.rounds.map((r) => ({ id: r.id, label: r.label, seatId: r.seatId, seatLabel: r.seatLabel, deadlineAt: r.deadlineAt, revealAt: r.revealAt })), tie: data.tie });
      return s;
    }
  }

  function summarizeEffect(e) {
    if (!e.effect) return '';
    const fx = e.effect;
    if (e.type === 'BID') return fx.accepted ? '锁价承诺已入序' + (fx.replaceNote ? '；' + fx.replaceNote : '') : '受理失败：' + fx.reason;
    if (e.type === 'WITHDRAW') return fx.accepted ? '撤回成立，退回押金 ' + fx.returnedAmount : '撤回未生效：' + fx.reason;
    if (e.type === 'FREEZE') return '冻结可见信息，有效承诺 ' + fx.visibleCommitmentCount + ' 份' + ('sealedGrantCount' in fx ? '、密封委托 ' + fx.sealedGrantCount + ' 份（预览草稿 ' + fx.excludedPreviewDraftCount + ' 份未入快照）' : '');
    if (e.type === 'REVEAL') return '同轮揭标 ' + fx.revealCount + ' 份；胜者 ' + (fx.winnerPlayerId || '—') + (fx.tieBroken ? '（旗标平手裁决）' : '');
    if (e.type === 'FLAG_ROTATE') return '优先旗移至 ' + fx.holderId;
    if (e.type === 'PROXY_GRANT') return fx.accepted ? '密封委托已入序 ' + fx.grantId + '（承诺 ' + fx.commitment.slice(0, 18) + '…）' : '委托未受理：' + fx.reason;
    if (e.type === 'PROXY_REVOKE') return fx.accepted ? '撤权成立：' + fx.grantId : '撤权未生效：' + fx.reason;
    if (e.type === 'PROXY_BID') return fx.accepted ? '代理封标入序（本人 ' + fx.principalId + '，回执 ' + fx.proxyReceipt.slice(0, 16) + '…）' : '代理封标未受理：' + fx.reason;
    return '';
  }

  function freezeDigest(snap) {
    const basis = JSON.stringify({
      at: snap.frozenAt, seq: snap.freezeSeq,
      order: snap.eventOrder.map((e) => [e.seq, e.type, e.bidId || e.playerId]),
      commits: snap.commitments.map((c) => [c.seq, c.bidId, c.commitment]),
      flag: snap.tieFlag
    });
    return 'fz:' + sha256Hex(basis).slice(0, 16);
  }

  /* ---------------- 便捷回放 ---------------- */

  function runRecord(marketConfig, events, options) {
    const session = new MarketSession(marketConfig, options);
    const ingested = events.map((e) => session.ingest(clone(e)));
    const summary = session.marketSummary();
    const rounds = session.state.rounds.map((r) => ({
      id: r.id, label: r.label, status: r.status,
      lockSequence: session.lockSequence(r.id),
      revealSequence: session.revealSequence(r.id),
      ledger: session.reconciliation(r.id),
      result: r.result ? {
        adjudication: r.result.adjudication,
        revealedAt: r.result.revealedAt,
        freezeDigest: r.result.freezeDigest,
        flagRotatedTo: r.result.flagRotatedTo || null
      } : null
    }));
    return { session, state: session.state, events: ingested, summary, rounds };
  }

  /* 序列差异（供并排核对）：按 bidId 对齐，返回顺序变化 */
  function diffLockOrders(seqA, seqB) {
    const orderA = seqA.map((x) => x.bidId);
    const orderB = seqB.map((x) => x.bidId);
    const posA = new Map(orderA.map((id, i) => [id, i]));
    const posB = new Map(orderB.map((id, i) => [id, i]));
    const rows = [];
    const len = Math.max(orderA.length, orderB.length);
    for (let i = 0; i < len; i++) {
      const a = seqA[i] || null;
      const b = seqB[i] || null;
      const moved = a && b && a.bidId === b.bidId && a.seq !== b.seq;
      const swapped = a && b && a.bidId !== b.bidId && orderA.includes(b.bidId) && orderB.includes(a.bidId);
      rows.push({
        index: i + 1,
        a: a ? { bidId: a.bidId, playerId: a.playerId, playerName: a.playerName, price: a.price, publicAt: a.publicAt, seq: a.seq, commitment: a.commitment } : null,
        b: b ? { bidId: b.bidId, playerId: b.playerId, playerName: b.playerName, price: b.price, publicAt: b.publicAt, seq: b.seq, commitment: b.commitment } : null,
        sameBid: a && b && a.bidId === b.bidId,
        orderChanged: moved || (a && b && posA.get(a.bidId) !== posB.get(a.bidId)),
        swapped
      });
    }
    const reorder = orderA.some((id, i) => orderB[i] !== id);
    return { rows, orderA, orderB, reorder, onlyInA: orderA.filter((id) => !posB.has(id)), onlyInB: orderB.filter((id) => !posA.has(id)) };
  }

  /* 从一份副本中抽走「桌位已交换」旁证（不动原会话）：
     删除 FLAG_ROTATE 事件与各轮揭标结果里的旗标轮转记录，并同步冻结旗快照。 */
  function stripSeatSwapEvidence(state) {
    const copy = clone(state);
    copy.events = copy.events.filter((e) => e.type !== 'FLAG_ROTATE');
    for (const r of copy.rounds) {
      if (r.freeze) delete r.freeze.tieFlag;
      if (r.result) {
        delete r.result.flagRotatedTo;
        if (r.result.freezeDigest) r.result.freezeDigest = r.result.freezeDigest + ':seat-swap-evidence-removed';
      }
    }
    copy.evidenceStripped = ['FLAG_ROTATE 事件', '各轮 freeze.tieFlag 旗标快照', 'result.flagRotatedTo 轮转记录'];
    return copy;
  }

  return {
    sha256Hex,
    commitmentPayload,
    makeCommitment,
    verifyBidCommitment,
    proxyGrantPayload,
    makeProxyGrantCommitment,
    verifyProxyGrant,
    proxyReceiptPayload,
    makeProxyReceipt,
    verifyProxyReceipt,
    randomNonce,
    normalizeConfig,
    adjudicateRound,
    cyclicDistance,
    MarketSession,
    runRecord,
    diffLockOrders,
    stripSeatSwapEvidence,
    clone
  };
});

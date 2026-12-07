/*
 * 行动竞价 · 两轮暗标集市 —— 图形界面控制器
 * 依赖全局 ABEngine / AB_SCENARIOS / AB_PRACTICE / AB_SAMPLE（均为经典脚本，file:// 可用）。
 * 同时把一组方法挂到 window.ABApp，供 jsdom 冒烟测试与自动化驱动。
 */
(function () {
  'use strict';
  const E = window.ABEngine;
  const CAT = window.AB_SCENARIOS;
  const PRACTICE = window.AB_PRACTICE;
  const SAMPLE = window.AB_SAMPLE;
  const INCIDENT = window.AB_PROXY_INCIDENT;
  const STORE_KEY = 'ab-action-bidding-v1';
  const UI_KEY = 'ab-action-bidding-ui-v1';
  const CHIP_VALUES = [10, 20, 50, 100];

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function clockLabel() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function statusText(s) { return s === 'open' ? '进行中' : s === 'frozen' ? '已冻结' : s === 'revealed' ? '已揭标' : s; }
  function outcomeTag(outcome) {
    const map = {
      'winner-seat': ['中标获胜席位', 'oc-winner-seat'],
      'loser-refunded': ['落标·押金退回', 'oc-loser-refunded'],
      'withdrawn-returned': ['撤回·押金退回', 'oc-withdrawn-returned'],
      'superseded-returned': ['二报替换·押金退回', 'oc-superseded-returned'],
      'excluded-not-frozen': ['未入冻结集合', 'oc-excluded-not-frozen']
    };
    const [label, cls] = map[outcome] || [outcome || '—', 'oc-excluded-not-frozen'];
    return `<span class="outcome-tag ${cls}">${esc(label)}</span>`;
  }
  const lifecycleText = { sealed: '锁价在档', 'revealed-winner': '已揭·中标', 'revealed-loser': '已揭·落标', withdrawn: '已撤回', superseded: '已被替换' };

  /* 小样人工标注索引（按 bidId） */
  const SAMPLE_ANN_LOCK = {};
  const SAMPLE_ANN_REVEAL = {};
  for (const rid of ['r1', 'r2']) {
    (SAMPLE.manualLockOrder[rid] || []).forEach((a) => { SAMPLE_ANN_LOCK[a.bidId] = a.annotation; });
    (SAMPLE.manualRevealOrder[rid] || []).forEach((a) => { SAMPLE_ANN_REVEAL[a.bidId] = a; });
  }

  const state = {
    booted: false,
    activeView: 'market',
    activeRoundId: 'r1',
    builderPlayerId: 'P1',
    tray: [],
    chipUid: 0,
    intentShown: false,
    hostView: false,
    selectedBidId: null,
    comparePresetId: 'cmp-s2',
    compare: null,
    toastTimer: null,
    strippedSession: null,
    strippedAudit: null
  };

  let session = null;

  /* ---------------- 存档 ---------------- */
  function save() {
    const badge = $('#storage-badge');
    try {
      localStorage.setItem(STORE_KEY, session.serialize());
      localStorage.setItem(UI_KEY, JSON.stringify({
        activeView: state.activeView,
        activeRoundId: state.activeRoundId,
        builderPlayerId: state.builderPlayerId,
        selectedBidId: state.selectedBidId
      }));
      const t = clockLabel();
      if (badge) badge.textContent = `本地集市已内存存档 · ${t} · ${session.state.marketId}`;
    } catch (err) {
      if (badge) badge.textContent = '本地存档不可用（隐私模式？）：' + err.message;
    }
  }
  function restoreOrBoot() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        session = E.MarketSession.hydrate(raw);
        state.activeRoundId = session.state.rounds[0].id;
        state.builderPlayerId = Object.keys(session.state.players)[0];
        try {
          const ui = JSON.parse(localStorage.getItem(UI_KEY) || 'null');
          if (ui) {
            if (ui.activeView) state.activeView = ui.activeView;
            if (ui.activeRoundId && session.round(ui.activeRoundId)) state.activeRoundId = ui.activeRoundId;
            if (ui.builderPlayerId && session.state.players[ui.builderPlayerId]) state.builderPlayerId = ui.builderPlayerId;
            if (ui.selectedBidId && session.state.bids[ui.selectedBidId]) state.selectedBidId = ui.selectedBidId;
          }
        } catch (_) { /* UI 视图缓存损坏不影响集市状态 */ }
        return;
      }
    } catch (err) {
      console.warn('恢复本地集市失败，改用默认集市：', err);
    }
    session = new E.MarketSession(CAT.defaultMarket);
    state.activeRoundId = CAT.defaultMarket.rounds[0].id;
    state.builderPlayerId = CAT.defaultMarket.players[0].id;
  }

  function playerName(pid) {
    const p = session.state.players[pid];
    return p ? p.name : pid || '—';
  }
  function playerColor(pid) {
    const p = session.state.players[pid];
    return (p && p.color) || '#8a8fb0';
  }
  function activeRound() { return session.round(state.activeRoundId); }

  /* ---------------- Toast ---------------- */
  function toast(msg, kind) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'toast show ' + (kind || 'info');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { el.className = 'toast hidden'; }, 3600);
  }

  /* ---------------- 视图切换 ---------------- */
  function showView(name) {
    state.activeView = name;
    $$('#main-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'compare' && !state.compare) runCompare(state.comparePresetId);
    if (name === 'practice') renderPractice();
    if (name === 'sample') renderSample();
    if (name === 'proxy') renderProxy();
    save();
    window.scrollTo({ top: 0 });
  }

  /* ---------------- 规则条 ---------------- */
  function renderRuleStrip() {
    const strip = $('#rule-strip');
    const tie = session.state.tie;
    const pips = tie.order.map((pid, i) =>
      `<span class="flag-pip ${i === tie.flagIndex ? 'holder' : ''}">${esc(playerName(pid))}${i === tie.flagIndex ? ' · 旗' : ''}</span>`
    ).join('<span class="flag-arrow">→</span>');
    const roundCards = session.state.rounds.map((r) => {
      const seat = session.state.seats.find((s) => s.id === r.seatId);
      return `<div class="rule-card">
        <div class="rc-title">${esc(r.label)} <span class="round-status-pip st-${r.status}">${statusText(r.status)}</span></div>
        <div class="rc-meta">席位：<b>${esc(r.seatLabel || (seat && seat.label) || r.seatId)}</b><br>
        截止冻结点：<code>${esc(r.deadlineAt)}</code> ｜ 同轮揭标：<code>${esc(r.revealAt)}</code></div>
      </div>`;
    }).join('');
    strip.innerHTML = roundCards + `<div class="rule-card">
      <div class="rc-title">可轮转优先旗（事先声明的平手条件）</div>
      <div class="rc-meta"><span class="flag-order">${pips}</span><br>
      同价时持旗人优先；旗手不在并列组时，沿轮转序取距离最近者。每轮揭标后旗标自动轮转${tie.rotateAfterRound ? '' : '（本集市不轮转）'}。撤回仅受理于冻结之前。</div>
    </div>`;
  }

  /* ---------------- 玩家与筹码 ---------------- */
  function renderPlayers() {
    $('#player-cards').innerHTML = Object.values(session.state.players).map((p) => {
      const locked = session.state.escrows.filter((e) => e.playerId === p.id && e.status === 'locked').reduce((s, e) => s + e.amount, 0);
      return `<div class="player-card ${p.id === state.builderPlayerId ? 'selected' : ''}" data-player="${esc(p.id)}" role="button" tabindex="0">
        <div class="pc-name"><span class="color-dot" style="background:${esc(p.color || '#888')}"></span>${esc(p.name)} <span class="hint">${esc(p.id)}</span></div>
        <div class="pc-chips">${p.chips} <span class="hint">可用筹码</span></div>
        <div class="pc-sub">初始 ${p.initialChips}${locked ? ` ｜ <span class="pc-locked">在押 ${locked}</span>` : ''}</div>
      </div>`;
    }).join('');
  }

  function renderChipRack() {
    $('#chip-rack').innerHTML = CHIP_VALUES.map((v) =>
      `<button type="button" class="chip" data-value="${v}" draggable="true" aria-label="筹码 ${v}"><span>${v}</span></button>`
    ).join('');
  }

  function renderBuilder() {
    $('#builder-players').innerHTML = Object.values(session.state.players).map((p) =>
      `<button type="button" class="seg-btn ${p.id === state.builderPlayerId ? 'active' : ''}" data-builder-player="${esc(p.id)}">${esc(p.name)}</button>`
    ).join('');

    $('#builder-rounds').innerHTML = session.state.rounds.map((r) =>
      `<button type="button" class="seg-btn ${r.id === state.activeRoundId ? 'active' : ''}" data-builder-round="${esc(r.id)}">${esc(r.label)}·${statusText(r.status)}</button>`
    ).join('');

    $('#timeline-rounds').innerHTML = session.state.rounds.map((r) =>
      `<button type="button" class="round-tab ${r.id === state.activeRoundId ? 'active' : ''}" data-timeline-round="${esc(r.id)}">${esc(r.label)}<span class="round-status-pip st-${r.status}">${statusText(r.status)}</span></button>`
    ).join('');

    const tray = $('#tray-chips');
    tray.innerHTML = state.tray.map((c) =>
      `<span class="tray-chip" data-value="${c.value}" data-chip-uid="${c.uid}" title="点击移除"><span>${c.value}</span><span class="remove-x">×</span></span>`
    ).join('');
    $('#drop-hint').style.display = state.tray.length ? 'none' : '';
    const amount = state.tray.reduce((s, c) => s + c.value, 0);
    $('#bid-amount').textContent = amount;
    $('#bid-currency').textContent = session.state.currency;

    const round = activeRound();
    const active = session.findActiveBid(state.activeRoundId, state.builderPlayerId);
    const hint = $('#replace-hint');
    if (active && round.status === 'open') {
      hint.classList.remove('hidden');
      hint.innerHTML = `该玩家本轮已有在标报价 <b>${esc(active.bidId)}</b>（${active.price}）。本次密封将作为<b>第二次报价</b>提交并声明替换；首报押金会即时退回，按净增金额校验筹码。`;
    } else if (round.status !== 'open') {
      hint.classList.remove('hidden');
      hint.textContent = `当前轮次已${statusText(round.status)}，报价入口关闭；可切换到其他进行中的轮次。`;
    } else {
      hint.classList.add('hidden');
      hint.textContent = '';
    }

    const intent = $('#intent-card');
    if (state.intentShown && amount > 0) {
      const p = session.state.players[state.builderPlayerId];
      const seat = session.state.seats.find((s) => s.id === round.seatId);
      const breakdown = state.tray.map((c) => c.value).join(' + ');
      intent.classList.remove('hidden');
      intent.innerHTML = `<b>意图预览（仅本机可见，尚未上链/入序）</b><br>
        玩家：${esc(p.name)}（${esc(p.id)}）｜ 轮次：${esc(round.label)} ｜ 席位：${esc(round.seatLabel || (seat && seat.label) || round.seatId)}<br>
        筹码组合：${esc(breakdown)} ＝ <b>${amount}</b> ${esc(session.state.currency)}<br>
        ${active ? `将替换在标报价 ${esc(active.bidId)}（${active.price}）。` : '密封后生成 SHA-256 承诺，揭标前外界只见承诺与到达序号。'}`;
    } else {
      intent.classList.add('hidden');
    }

    const sealBtn = $('#btn-seal');
    sealBtn.disabled = round.status !== 'open' || amount <= 0;
  }

  function addChip(value) {
    const v = Number(value);
    if (!CHIP_VALUES.includes(v)) return;
    if (state.tray.length >= 80) return toast('筹码条目过多，请先清空', 'err');
    state.tray.push({ uid: ++state.chipUid, value: v });
    renderBuilder();
  }
  function removeChip(uid) {
    state.tray = state.tray.filter((c) => String(c.uid) !== String(uid));
    renderBuilder();
  }

  /* ---------------- 时间线 ---------------- */
  function eventPlayerId(ev) {
    if (ev.playerId) return ev.playerId;
    const bidId = ev.bidId || ev.targetBidId;
    const b = bidId && session.state.bids[bidId];
    return b ? b.playerId : null;
  }
  function eventTitle(ev) {
    const pid = eventPlayerId(ev);
    const ptag = pid ? `<span class="player-tag"><span class="color-dot" style="background:${esc(playerColor(pid))}"></span>${esc(playerName(pid))}</span>` : '';
    if (ev.type === 'BID') {
      const b = session.state.bids[ev.bidId];
      return `${ptag}<span class="tl-kind kind-badge-BID">锁价 BID</span><span>${esc(b ? b.price : ev.price)} ${esc(session.state.currency)}${ev.replaces ? ` · 第二次报价替换 <code>${esc(ev.replaces)}</code>` : ''}</span>`;
    }
    if (ev.type === 'WITHDRAW') {
      const b = session.state.bids[ev.targetBidId];
      return `${ptag}<span class="tl-kind kind-badge-WITHDRAW">撤回 WITHDRAW</span><span>撤回报价 <code>${esc(ev.targetBidId)}</code>${b ? `（${b.price}）` : ''}</span>`;
    }
    if (ev.type === 'FREEZE') return `<span class="tl-kind kind-badge-FREEZE">冻结 FREEZE</span><span>冻结本轮可见信息与平手旗状态</span>`;
    if (ev.type === 'REVEAL') return `<span class="tl-kind kind-badge-REVEAL">揭标 REVEAL</span><span>同一轮次批量揭晓承诺并裁决</span>`;
    if (ev.type === 'FLAG_ROTATE') return `<span class="tl-kind kind-badge-FLAG_ROTATE">转旗 FLAG</span><span>优先标志轮转</span>`;
    if (ev.type === 'PROXY_GRANT') return `<span class="tl-kind kind-badge-PROXY_GRANT">密封委托 GRANT</span><span>匿名席 <code>${esc(ev.seatId || '')}</code> 代理上限 ${ev.cap ? esc(ev.cap) : ''}</span>`;
    if (ev.type === 'PROXY_REVOKE') return `<span class="tl-kind kind-badge-PROXY_REVOKE">撤权 REVOKE</span><span>撤销委托 <code>${esc(ev.grantId)}</code></span>`;
    if (ev.type === 'PROXY_BID') return `<span class="tl-kind kind-badge-PROXY_BID">代理封标 PROXY</span><span>代理人 ${esc(ev.agentId || '')} 凭 <code>${esc(ev.grantId)}</code> 封 ${esc(ev.price)} ${esc(session.state.currency)}</span>`;
    return `<span class="tl-kind">${esc(ev.type)}</span>`;
  }
  function effectText(ev) {
    const fx = ev.effect;
    if (!fx) return '';
    if (ev.type === 'BID') return fx.accepted ? `承诺 ${esc((fx.commitment || '').slice(0, 20))}… 已入序 #${ev.seq}${fx.replaceNote ? '；' + esc(fx.replaceNote) : ''}；锁价后可用 ${fx.chipsAfterLock}` : `<span style="color:var(--red)">未受理：${esc(fx.reason)}</span>`;
    if (ev.type === 'WITHDRAW') {
      if (fx.accepted) return `撤回成立，退回押金 ${fx.returnedAmount}；当前可用 ${fx.chipsAfter}`;
      return `<span style="color:var(--red)">撤回未生效：${esc(fx.reason)}</span>`;
    }
    if (ev.type === 'FREEZE') return `快照含有效承诺 ${fx.visibleCommitmentCount} 份、次序 ${fx.orderLength} 条；冻结点 ${esc(fx.frozenAt)}`;
    if (ev.type === 'REVEAL') return `揭晓 ${fx.revealCount} 笔、对账 ${fx.ledgerCount} 行；胜者 ${esc(fx.winnerPlayerId || '—')}${fx.tieBroken ? '（轮转旗平手裁决）' : ''}`;
    if (ev.type === 'FLAG_ROTATE') return `优先旗移至 ${esc(fx.holderId)}`;
    if (ev.type === 'PROXY_GRANT') return fx.accepted ? `密封委托 ${esc(fx.grantId)} 已入序：${esc((fx.commitment || '').slice(0, 18))}…` : `<span style="color:var(--red)">委托未受理：${esc(fx.reason)}</span>`;
    if (ev.type === 'PROXY_REVOKE') return fx.accepted ? `撤权成立：${esc(fx.grantId)}（冻结前受理）` : `<span style="color:${fx.late ? 'var(--red)' : 'var(--ink-soft)'}">撤权未生效：${esc(fx.reason)}</span>`;
    if (ev.type === 'PROXY_BID') return fx.accepted ? `代理封标入序，本人 ${esc(fx.principalId)}，回执 ${esc((fx.proxyReceipt || '').slice(0, 16))}…` : `<span style="color:${fx.rejectedAsPreview ? 'var(--red)' : 'var(--ink-soft)'}">${fx.rejectedAsPreview ? '误交拦截：' : ''}${esc(fx.reason)}</span>`;
    return '';
  }

  function renderTimeline() {
    const rid = state.activeRoundId;
    const events = session.state.events.filter((e) => e.round === rid).slice().sort((a, b) => a.seq - b.seq);
    const box = $('#timeline');
    if (!events.length) {
      box.innerHTML = `<div class="tl-empty">本轮还没有到达事件。<br>在左侧选择玩家、拖入筹码并「密封锁价」，<br>或到「规定情景演练」载入含交错/同价的完整事件流。</div>`;
      return;
    }
    box.innerHTML = events.map((ev) => {
      const bid = ev.bidId || ev.targetBidId || '';
      const sel = bid && bid === state.selectedBidId ? ' selected' : '';
      const instant = ev.sameInstant ? '<span class="same-instant">同刻到达</span>' : '';
      return `<div class="tl-row kind-${ev.type}${sel}" data-bid="${esc(bid)}" data-event-seq="${ev.seq}">
        <div class="tl-seq">#${ev.seq}</div>
        <div class="tl-body">
          <div class="tl-title-line">${eventTitle(ev)}${instant}</div>
          <div class="tl-effect">${effectText(ev)}</div>
          ${ev.note ? `<div class="tl-effect">备注：${esc(ev.note)}</div>` : ''}
        </div>
        <div class="tl-time">${esc(ev.at || ev.publicAt || '')}</div>
      </div>`;
    }).join('');
  }

  function renderPhaseBar() {
    const r = activeRound();
    const freezeBtn = $('#btn-freeze');
    const revealBtn = $('#btn-reveal');
    freezeBtn.disabled = r.status !== 'open';
    revealBtn.disabled = r.status !== 'frozen';
    freezeBtn.textContent = r.status === 'open' ? '① 冻结可见信息' : r.status === 'frozen' ? '① 已冻结' : '① 已冻结';
    revealBtn.textContent = r.status === 'frozen' ? '② 同轮揭标裁决' : r.status === 'revealed' ? '② 已揭标' : '② 同轮揭标裁决';
    const hint = $('#phase-hint');
    if (r.status === 'open') {
      hint.textContent = `当前操作轮次：${r.label}（截止 ${r.deadlineAt}）。同刻事件只按序号区分先后；到达截止点后先冻结，再揭标。`;
    } else if (r.status === 'frozen') {
      const f = r.freeze;
      hint.innerHTML = `已在 <b>${esc(f.frozenAt)}</b> 冻结（序号边界 #${f.freezeSeq}）：可见承诺 <b>${f.commitments.length}</b> 份、次序 <b>${f.eventOrder.length}</b> 条、旗标持旗 <b>${esc(f.tieFlag.order[f.tieFlag.flagIndex])}</b>。此后到达的撤回/报价不进入裁决。`;
    } else {
      const res = r.result;
      const adj = res.adjudication;
      hint.innerHTML = `已于 <b>${esc(res.revealedAt)}</b> 揭标，冻结指纹 <code>${esc(res.freezeDigest)}</code>；胜者 <b>${esc(playerName(adj.winnerPlayerId))}</b>（${adj.winnerPrice}）${adj.tieBroken ? '，经轮转旗平手裁决' : ''}。${res.flagRotatedTo ? `旗标已轮转至 <b>${esc(res.flagRotatedTo.holderId)}</b>。` : ''}`;
    }
    $('#verdict-round-tag').textContent = r.label;
  }

  /* ---------------- 双序列 ---------------- */
  function annotationFor(bidId, lock) {
    const own = session.state.bids[bidId] && session.state.bids[bidId].annotation;
    if (own && (own.note || own.tag)) return (own.tag ? '【' + own.tag + '】' : '') + (own.note || '');
    return lock ? SAMPLE_ANN_LOCK[bidId] : (SAMPLE_ANN_REVEAL[bidId] ? SAMPLE_ANN_REVEAL[bidId].outcome : null);
  }

  function renderSequences() {
    const rid = state.activeRoundId;
    const r = activeRound();
    const lock = session.lockSequence(rid);
    const lockBox = $('#lock-sequence');
    lockBox.innerHTML = lock.length ? lock.map((x) => {
      const revealed = r.status === 'revealed';
      const showPrice = revealed || state.hostView;
      const ann = annotationFor(x.bidId, true);
      const tags = [`<span class="mini-tag">${esc(lifecycleText[x.state] || x.state)}</span>`];
      if (x.replaces) tags.push(`<span class="mini-tag">替换 ${esc(x.replaces)}</span>`);
      if (SAMPLE_ANN_LOCK[x.bidId]) tags.push(`<span class="mini-tag manual">人工标注</span>`);
      return `<div class="seq-row lock-seq-row ${x.bidId === state.selectedBidId ? 'selected' : ''}" data-bid="${esc(x.bidId)}">
        <div class="seq-index">${x.index}</div>
        <div>
          <div class="seq-top">
            <span class="player-tag"><span class="color-dot" style="background:${esc(x.playerName ? playerColor(x.playerId) : '#888')}"></span>${esc(x.playerName)} <span class="hint">${esc(x.playerId)}</span></span>
            ${showPrice ? `<span class="seq-price">${x.price} ${esc(session.state.currency)}</span>` : '<span class="seq-price masked">•••• 已密封</span>'}
            ${tags.join('')}
          </div>
          <div class="seq-meta">到达序号 #${x.seq} ｜ 公开时点 ${esc(x.publicAt || '—')} ｜ 承诺 ${esc(x.commitment.slice(0, 24))}…</div>
          ${ann ? `<div class="annotation-note">${esc(ann)}</div>` : ''}
        </div>
      </div>`;
    }).join('') : `<div class="seq-empty">锁价序列为空。<br>密封一笔报价后，这里按到达序展示玩家、公开时点与密封承诺。</div>`;

    const reveal = session.revealSequence(rid);
    const revealBox = $('#reveal-sequence');
    if (!reveal) {
      revealBox.innerHTML = `<div class="seq-empty">尚未揭标。<br>点击「② 同轮揭标裁决」后，<br>全部密封承诺按同一轮次批量揭晓并逐项验密。</div>`;
      return;
    }
    const ledgerMap = new Map((session.reconciliation(rid) || []).map((l) => [l.bidId, l]));
    revealBox.innerHTML = reveal.map((x) => {
      const led = ledgerMap.get(x.bidId);
      const ann = SAMPLE_ANN_REVEAL[x.bidId];
      return `<div class="seq-row reveal-seq-row ${x.bidId === state.selectedBidId ? 'selected' : ''}" data-bid="${esc(x.bidId)}">
        <div class="seq-index">${x.revealIndex}</div>
        <div>
          <div class="seq-top">
            <span class="player-tag"><span class="color-dot" style="background:${esc(playerColor(x.playerId))}"></span>${esc(x.playerName || playerName(x.playerId))} <span class="hint">${esc(x.playerId)}</span></span>
            <span class="seq-price">${x.price} ${esc(session.state.currency)}</span>
            <span class="mini-tag ${x.verify === 'ok' ? 'verify-ok' : 'verify-fail'}">${x.verify === 'ok' ? '验密通过' : '验密失败'}</span>
            ${led ? outcomeTag(led.outcome) : ''}
            ${ann && ann.tieBroken ? '<span class="mini-tag manual">旗裁平价</span>' : ''}
          </div>
          <div class="seq-meta">揭价公开时点 ${esc(x.publicAt)}（同轮批量）｜ 锁价序 #${x.lockSeq} ｜ nonce ${esc(x.nonce)} ｜ 承诺 ${esc(x.commitment.slice(0, 20))}…</div>
          ${ann ? `<div class="annotation-note">人工标注 #${ann.revealIndex}：${esc(ann.playerName)} @${ann.price}，${esc(ann.outcome)}</div>` : ''}
        </div>
      </div>`;
    }).join('');
  }

  /* ---------------- 裁决面板 ---------------- */
  function renderVerdict() {
    const rid = state.activeRoundId;
    const r = activeRound();
    const box = $('#verdict');
    if (!r.result) {
      const tie = session.state.tie;
      box.innerHTML = `<div class="verdict-empty">
        本轮尚未裁决。流程：密封报价 → <b>冻结可见信息</b> → <b>同轮揭标</b>。<br>
        裁决只读取冻结快照；平手按事先声明的轮转优先旗处理（当前持旗：<b>${esc(playerName(tie.order[tie.flagIndex]))}</b>，轮转序 ${tie.order.map(playerName).join(' → ')}）。
      </div>`;
      return;
    }
    const adj = r.result.adjudication;
    const winner = adj.winnerPlayerId ? session.state.players[adj.winnerPlayerId] : null;
    let tieHtml = '';
    if (adj.tieBroken && adj.tieDecision) {
      const td = adj.tieDecision;
      tieHtml = `<div class="tie-box"><b>平手裁决（事先声明条件）</b>：${esc(td.reason)}<br>
        <table><thead><tr><th>并列报价</th><th>玩家</th><th>同价</th><th>距旗手 ${esc(playerName(td.flagHolderId))} 的轮转距离</th></tr></thead>
        <tbody>${td.tieGroup.map((g) => `<tr><td><code>${esc(g.bidId)}</code></td><td>${esc(playerName(g.playerId))}</td><td>${g.price}</td><td><b>${g.distance}</b>${g.bidId === adj.winnerBidId ? ' ＜ 选定' : ''}</td></tr>`).join('')}</tbody></table></div>`;
    }
    const rankHtml = `<table class="rank-list"><thead><tr><th>名次</th><th>报价</th><th>玩家</th><th>价格</th><th>旗距</th><th>结果</th></tr></thead>
      <tbody>${adj.ranking.map((x) => `<tr class="${x.isWinner ? 'winner-row' : ''}">
        <td><span class="rank-badge ${x.rank === 1 ? 'r1' : ''}">${x.rank}</span></td>
        <td><code>${esc(x.bidId)}</code></td><td>${esc(playerName(x.playerId))}</td><td class="money">${x.price}</td>
        <td>${adj.tieBroken ? (x.tieDistance == null ? '—' : x.tieDistance) : '—'}</td><td>${x.isWinner ? '<b>获胜席位</b>' : '落标退回'}</td></tr>`).join('')}</tbody></table>`;

    const summary = session.marketSummary();
    const seatsHtml = `<div class="final-seats"><div class="subseq-title">两轮最终获胜席位（全场）</div>
      ${summary.finalSeats.map((s) => `<div class="final-seat-line"><span class="rank-badge r1">席</span>
        <span><b>${esc(s.seatLabel)}</b>（${esc(s.roundLabel)}）→ <b>${esc(s.winnerName || '—')}</b> <code>${esc(s.winnerBidId || '')}</code> @${s.winnerPrice || '—'}${s.tieBroken ? ' · 旗裁' : ''}</span></div>`).join('')}
    </div>`;

    box.innerHTML = `
      <div class="verdict-winner">
        <div class="vw-label">WINNER · 最终获胜席位</div>
        <div class="vw-main">
          <span class="vw-player">${esc(winner ? winner.name : '—')}</span>
          <span class="vw-price">${adj.winnerPrice} ${esc(session.state.currency)}</span>
          <span class="vw-seat">取得：${esc(adj.seatLabel)}</span>
        </div>
      </div>
      ${tieHtml}${rankHtml}${seatsHtml}
      <div class="flag-note">冻结指纹 ${esc(r.result.freezeDigest)} ｜ 揭标时点 ${esc(r.result.revealedAt)}${r.result.flagRotatedTo ? ` ｜ 下一轮旗手：${esc(r.result.flagRotatedTo.holderId)}` : ''}</div>`;
  }

  /* ---------------- 押金对账 ---------------- */
  function renderLedger() {
    const rid = state.activeRoundId;
    const ledger = session.reconciliation(rid);
    const body = $('#ledger-body');
    if (!ledger) {
      body.innerHTML = `<tr><td colspan="6" class="seq-empty" style="border:none">揭标后在此逐项对回押金：锁定金额、退回金额、消费金额与最终席位。</td></tr>`;
    } else {
      body.innerHTML = ledger.map((l) => `<tr class="${l.outcome === 'winner-seat' ? 'winner-row' : ''} ${l.bidId === state.selectedBidId ? 'row-selected' : ''}" data-bid="${esc(l.bidId)}">
        <td><code>${esc(l.bidId)}</code><br><span class="hint">#${l.lockSeq} · ${esc(l.lockPublicAt || '')}</span></td>
        <td><span class="player-tag"><span class="color-dot" style="background:${esc(playerColor(l.playerId))}"></span>${esc(l.playerName)}</span></td>
        <td class="money">${l.lockedAmount}</td>
        <td class="money ret">${l.returnedAmount || '—'}</td>
        <td class="money con">${l.consumedAmount || '—'}</td>
        <td>${outcomeTag(l.outcome)}${l.seatLabel ? `<br><span class="hint">${esc(l.seatLabel)}</span>` : ''}</td>
      </tr>`).join('');
    }
    const s = session.marketSummary();
    const cons = $('#conservation');
    cons.className = 'conservation ' + (s.conservationOk ? 'ok' : 'bad');
    cons.innerHTML = s.conservationOk
      ? `筹码守恒核对通过：初始 <code>${s.totalInitial}</code> ＝ 期末可用钱包 <code>${s.totalWallets}</code> ＋ 中标消费池 <code>${s.consumed}</code> ＋ 在押 <code>${s.locked}</code>（已退回累计 ${s.returned}）。承诺验密：${s.commitmentsAllOk ? '全部通过' : '存在失败'}。`
      : `筹码守恒不平：初始 ${s.totalInitial}，钱包 ${s.totalWallets}，消费 ${s.consumed}，在押 ${s.locked}，请检查事件流。`;
  }

  function renderMarket() {
    renderRuleStrip();
    renderPlayers();
    renderChipRack();
    renderBuilder();
    renderTimeline();
    renderPhaseBar();
    renderSequences();
    renderVerdict();
    renderLedger();
    const badge = $('#storage-badge');
    if (badge && !badge.textContent.includes('已内存存档')) badge.textContent = `本地集市已就绪 · ${session.state.marketId}`;
  }

  /* ---------------- 选择联动高亮 ---------------- */
  function selectBid(bidId) {
    state.selectedBidId = state.selectedBidId === bidId ? null : bidId;
    $$('[data-bid]').forEach((el) => {
      if (!el.dataset.bid) return;
      el.classList.toggle('selected', el.dataset.bid === state.selectedBidId);
    });
  }

  /* ---------------- 对比实验室 ---------------- */
  function renderCompareOptions() {
    $('#compare-preset').innerHTML = CAT.COMPARE_PRESETS.map((p) =>
      `<option value="${p.id}" ${p.id === state.comparePresetId ? 'selected' : ''}>${esc(p.title)}（唯一改动：${esc(p.singleInput)}）</option>`
    ).join('');
  }

  function runCompare(presetId) {
    state.comparePresetId = presetId || state.comparePresetId;
    const preset = CAT.COMPARE_PRESETS.find((p) => p.id === state.comparePresetId) || CAT.COMPARE_PRESETS[0];
    let sideA; let sideB;
    if (preset.scenarioId) {
      const sc = CAT.getScenario(preset.scenarioId);
      const va = CAT.getVariant(sc, preset.variantA);
      const vb = CAT.getVariant(sc, preset.variantB);
      sideA = { title: 'A · ' + va.label, note: va.changeNote, run: E.runRecord(sc.market, va.events), rid: preset.roundId || 'r1' };
      sideB = { title: 'B · ' + vb.label, note: vb.changeNote, run: E.runRecord(sc.market, vb.events), rid: preset.roundId || 'r1' };
    } else {
      const mut = SAMPLE.mutations[preset.sampleMutation];
      const swapped = CAT.swapOrder(SAMPLE.events, mut.keys[0], mut.keys[1]);
      sideA = { title: 'A · 真实记录基线（人工标注版）', note: '原始到达次序', run: E.runRecord(SAMPLE.market, SAMPLE.events), rid: preset.roundId || 'r2' };
      sideB = { title: 'B · ' + mut.title, note: '单输入变异：' + preset.singleInput, run: E.runRecord(SAMPLE.market, swapped), rid: preset.roundId || 'r2' };
    }
    state.compare = { preset, sideA, sideB };
    $('#compare-note').innerHTML = `实验：<b>${esc(preset.title)}</b>。<br>唯一改动输入：<b>${esc(preset.singleInput)}</b>；市场配置、玩家筹码、报价价格、承诺 nonce、冻结/揭标时刻均保持不变。`;
    renderCompareResult();
  }

  function compareSideHtml(side, cls) {
    const r = side.run;
    const round = r.rounds.find((x) => x.id === side.rid) || r.rounds[0];
    const adj = round.result.adjudication;
    const winnerName = adj.winnerPlayerId ? (r.session.state.players[adj.winnerPlayerId] && r.session.state.players[adj.winnerPlayerId].name) : '—';
    const pos = new Map(round.lockSequence.map((x, i) => [x.bidId, i]));
    const otherPos = new Map();
    const otherLock = cls === 'col-a' ? state.compare.sideB.run.rounds.find((x) => x.id === side.rid).lockSequence : state.compare.sideA.run.rounds.find((x) => x.id === side.rid).lockSequence;
    otherLock.forEach((x, i) => otherPos.set(x.bidId, i));
    const lockRows = round.lockSequence.map((x) => {
      const swapped = otherPos.has(x.bidId) && otherPos.get(x.bidId) !== pos.get(x.bidId);
      return `<tr class="${swapped ? 'row-swap' : ''}">
        <td>${x.index}</td><td>${esc(x.playerName)}</td><td>${esc(x.publicAt)}</td><td>#${x.seq}</td><td class="money">${x.price}</td><td><code>${esc(x.commitment.slice(0, 12))}</code></td></tr>`;
    }).join('');
    const revealRows = (round.revealSequence || []).map((x) => `<tr>
      <td>${x.revealIndex}</td><td>${esc(x.playerName || x.playerId)}</td><td>${esc(x.publicAt)}</td><td class="money">${x.price}</td>
      <td><span class="mini-tag ${x.verify === 'ok' ? 'verify-ok' : 'verify-fail'}">${x.verify === 'ok' ? 'ok' : 'fail'}</span></td></tr>`).join('');
    const ledgerRows = (round.ledger || []).map((l) => `<tr>
      <td><code>${esc(l.bidId)}</code></td><td>${esc(l.playerName)}</td><td class="money">${l.price}</td>
      <td class="money ret">${l.returnedAmount || '—'}</td><td class="money con">${l.consumedAmount || '—'}</td><td>${outcomeTag(l.outcome)}</td></tr>`).join('');
    const chips = [
      `<span class="co-chip win">胜者 ${esc(winnerName)} ${esc(adj.winnerBidId || '')} @${adj.winnerPrice || '—'}${adj.tieBroken ? ' · 旗裁' : ''}</span>`,
      `<span class="co-chip">席位 ${esc(adj.seatLabel)}</span>`,
      `<span class="co-chip ${r.summary.conservationOk ? 'win' : 'bad'}">守恒 ${r.summary.conservationOk ? '通过' : '不平'}</span>`,
      `<span class="co-chip ${r.summary.commitmentsAllOk ? 'win' : 'bad'}">验密 ${r.summary.commitmentsAllOk ? '全部通过' : '失败'}</span>`,
      `<span class="co-chip">筹码池 ${r.summary.pot}</span>`
    ].join('');
    return `<div class="compare-col ${cls}">
      <div class="compare-col-head"><span>${esc(side.title)}</span><span class="compare-variant-note">${esc(side.note)}</span></div>
      <div class="compare-body">
        <div class="compare-outcome">${chips}</div>
        <div><div class="subseq-title">锁价序列 LOCK（玩家 · 公开时点 · 序号 · 价格）</div>
          <div class="table-wrap"><table class="mini-seq"><thead><tr><th>位</th><th>玩家</th><th>公开时点</th><th>seq</th><th>价格</th><th>承诺</th></tr></thead><tbody>${lockRows}</tbody></table></div></div>
        <div><div class="subseq-title">揭价序列 REVEAL（同轮批量 · 验密）</div>
          <div class="table-wrap"><table class="mini-seq"><thead><tr><th>位</th><th>玩家</th><th>公开时点</th><th>价格</th><th>验密</th></tr></thead><tbody>${revealRows}</tbody></table></div></div>
        <div><div class="subseq-title">押金逐项对账</div>
          <div class="table-wrap"><table class="mini-seq"><thead><tr><th>报价</th><th>玩家</th><th>押金</th><th>退回</th><th>消费</th><th>结局</th></tr></thead><tbody>${ledgerRows}</tbody></table></div></div>
      </div>
    </div>`;
  }

  function renderCompareResult() {
    const { preset, sideA, sideB } = state.compare;
    const rid = preset.roundId || 'r1';
    const d = E.diffLockOrders(
      sideA.run.rounds.find((x) => x.id === rid).lockSequence,
      sideB.run.rounds.find((x) => x.id === rid).lockSequence
    );
    const wA = sideA.run.rounds.find((x) => x.id === rid).result.adjudication;
    const wB = sideB.run.rounds.find((x) => x.id === rid).result.adjudication;
    const sameWinner = wA.winnerBidId === wB.winnerBidId && wA.winnerPlayerId === wB.winnerPlayerId;
    const walletA = JSON.stringify(sideA.run.session.state.players ? Object.fromEntries(Object.entries(sideA.run.session.state.players).map(([id, p]) => [id, p.chips])) : {});
    const walletB = JSON.stringify(Object.fromEntries(Object.entries(sideB.run.session.state.players).map(([id, p]) => [id, p.chips])));
    const sameMoney = walletA === walletB;

    const diffRows = d.rows.map((row) => {
      const cell = (x) => x ? `<td>${esc(x.playerName)} <code>${esc(x.bidId)}</code> @${x.price} ｜ ${esc(x.publicAt)} ｜ #${x.seq}</td>` : '<td>—</td>';
      return `<tr class="${row.orderChanged ? 'changed' : ''}">
        <td>${row.index}</td>${cell(row.a)}
        <td>${row.orderChanged ? '<span class="diff-flag">次序变化</span>' : '相同'}</td>${cell(row.b)}
      </tr>`;
    }).join('');

    $('#compare-result').innerHTML = `
      <div class="compare-grid">${compareSideHtml(sideA, 'col-a')}${compareSideHtml(sideB, 'col-b')}</div>
      <div class="compare-diff">
        <h2 style="margin-bottom:10px">锁价序列逐位并排核对（A ｜ 差异 ｜ B）</h2>
        <div class="table-wrap"><table class="diff-table">
          <thead><tr><th>位次</th><th>A 锁价行</th><th>核对</th><th>B 锁价行</th></tr></thead>
          <tbody>${diffRows}</tbody>
        </table></div>
      </div>
      <div class="compare-verdict-banner ${sameWinner && sameMoney ? 'cvb-ok' : 'cvb-warn'}">
        ${sameWinner ? `中标者两版一致：<b>${esc(playerNameFromRun(sideA.run, wA.winnerPlayerId))}</b>（${esc(wA.winnerBidId)} @${wA.winnerPrice}）${wA.tieBroken ? '——由事先声明的轮转优先旗条件裁决，不随到达次序改变' : '——由最高报价决定'}` : '两版中标者不同，需检查输入变异！'}；
        期末筹码对账${sameMoney ? '完全一致（押金逐项退回/消费不变）' : '不一致'}；
        序列重排检测：${d.reorder ? '已检出（锁价/揭价序列按预期交换行位）' : '未检出'}。
      </div>`;
  }
  function playerNameFromRun(run, pid) {
    const p = run.session.state.players[pid];
    return p ? p.name : pid;
  }

  /* ---------------- 练习参照视图 ---------------- */
  function practiceChecks() {
    const r = E.runRecord(PRACTICE.market, PRACTICE.events);
    const ref = PRACTICE.reference;
    const r1 = r.rounds[0];
    const checks = [];
    checks.push(['锁价序列与人工参照一致', JSON.stringify(r1.lockSequence.map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price])) === JSON.stringify(ref.lockSequence.map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price]))]);
    checks.push(['揭价序列与人工参照一致', JSON.stringify(r1.revealSequence.map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify])) === JSON.stringify(ref.revealSequence.map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify]))]);
    checks.push(['旗标裁决 P2 胜 P3', r1.result.adjudication.winnerBidId === ref.adjudication.winnerBidId]);
    checks.push(['押金逐项对账一致', JSON.stringify(r1.ledger.map((x) => [x.bidId, x.returnedAmount, x.consumedAmount, x.outcome])) === JSON.stringify(ref.ledger.map((x) => [x.bidId, x.returnedAmount, x.consumedAmount, x.outcome]))]);
    const wallets = Object.fromEntries(Object.entries(r.session.state.players).map(([id, p]) => [id, p.chips]));
    checks.push(['期末钱包一致（输家保留筹码）', JSON.stringify(wallets) === JSON.stringify(ref.finalWallets)]);
    checks.push(['筹码守恒且承诺全验密', r.summary.conservationOk && r.summary.commitmentsAllOk]);
    return checks;
  }

  function renderPractice() {
    const ref = PRACTICE.reference;
    const checks = practiceChecks();
    const allOk = checks.every((c) => c[1]);
    const eventsHtml = `<table class="ref-table"><thead><tr><th>seq</th><th>时刻</th><th>类型</th><th>玩家</th><th>内容</th></tr></thead><tbody>
      ${PRACTICE.events.map((e) => `<tr><td>#${e.seq}</td><td>${esc(e.at)}</td><td>${esc(e.type)}</td><td>${e.playerId ? esc(e.playerId) : '—'}</td>
        <td>${e.type === 'BID' ? `${esc(e.bidId)} @${e.price}（nonce ${esc(e.nonce)}）` : e.type === 'FREEZE' ? '冻结快照' : '同轮揭标'}</td></tr>`).join('')}
    </tbody></table>`;
    const lockRef = `<table class="ref-table"><thead><tr><th>位</th><th>seq</th><th>报价</th><th>玩家</th><th>锁价公开时点</th><th>参照价</th></tr></thead><tbody>
      ${ref.lockSequence.map((x) => `<tr><td>${x.index}</td><td>#${x.seq}</td><td><code>${esc(x.bidId)}</code></td><td>${esc(x.playerName)}（${esc(x.playerId)}）</td><td>${esc(x.publicAt)}</td><td class="money">${x.price}</td></tr>`).join('')}</tbody></table>`;
    const revealRef = `<table class="ref-table"><thead><tr><th>批内序</th><th>报价</th><th>玩家</th><th>揭价公开时点</th><th>参照价</th><th>验密</th></tr></thead><tbody>
      ${ref.revealSequence.map((x) => `<tr><td>${x.revealIndex}</td><td><code>${esc(x.bidId)}</code></td><td>${esc(x.playerName)}</td><td>${esc(x.publicAt)}</td><td class="money">${x.price}</td><td><span class="mini-tag verify-ok">${x.verify}</span></td></tr>`).join('')}</tbody></table>`;
    $('#practice-content').innerHTML = `
      <div class="verify-banner ${allOk ? 'ok' : 'bad'}">引擎回放与纸面参照核对：${checks.filter((c) => c[1]).length}/${checks.length} 项一致${allOk ? '（参照值可作为锁价/揭价序列基准）' : '（存在不一致，请检查）'}</div>
      <div class="ref-block"><h3>① 练习场景事件流（独立推导的输入）</h3>${eventsHtml}</div>
      <div class="ref-block"><h3>② 人工独立推导步骤</h3><ol class="derivation">${ref.derivation.map((d) => `<li>${esc(d)}</li>`).join('')}</ol></div>
      <div class="ref-block"><h3>③ 参照值：锁价序列</h3>${lockRef}</div>
      <div class="ref-block"><h3>④ 参照值：揭价序列</h3>${revealRef}</div>
      <div class="ref-block"><h3>⑤ 引擎实时核对结果</h3>
        ${checks.map(([label, ok]) => `<div class="check-line"><span class="check-icon ${ok ? 'ok' : 'fail'}">${ok ? '✓' : '×'}</span>${esc(label)}</div>`).join('')}
      </div>`;
  }

  /* ---------------- 真实小样视图 ---------------- */
  function sampleChecks() {
    const r = E.runRecord(SAMPLE.market, SAMPLE.events);
    const checks = [];
    for (const rid of ['r1', 'r2']) {
      const round = r.rounds.find((x) => x.id === rid);
      const ml = SAMPLE.manualLockOrder[rid];
      const mr = SAMPLE.manualRevealOrder[rid];
      checks.push([`${rid} 锁价序列 == 人工标注（玩家/时点/价格/序号）`, JSON.stringify(round.lockSequence.map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price])) === JSON.stringify(ml.map((x) => [x.seq, x.bidId, x.playerId, x.publicAt, x.price]))]);
      checks.push([`${rid} 揭价序列 == 人工标注（含验密）`, JSON.stringify(round.revealSequence.map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify])) === JSON.stringify(mr.map((x) => [x.revealIndex, x.bidId, x.playerId, x.publicAt, x.price, x.verify]))]);
    }
    const wallets = Object.fromEntries(Object.entries(r.session.state.players).map(([id, p]) => [id, p.chips]));
    checks.push(['两轮最终席位与人工标注一致', JSON.stringify(r.summary.finalSeats.map((x) => [x.roundId, x.winnerBidId, x.winnerPlayerId, x.winnerPrice, x.tieBroken])) === JSON.stringify(SAMPLE.expected.finalSeats.map((x) => [x.roundId, x.winnerBidId, x.winnerPlayerId, x.winnerPrice, x.tieBroken]))]);
    checks.push(['期末钱包/筹码池/守恒一致', JSON.stringify(wallets) === JSON.stringify(SAMPLE.expected.finalWallets) && r.summary.pot === SAMPLE.expected.pot && r.summary.conservationOk]);
    return checks;
  }

  function renderSample() {
    const checks = sampleChecks();
    const allOk = checks.every((c) => c[1]);
    const prov = SAMPLE.provenance;
    const roundsHtml = ['r1', 'r2'].map((rid) => {
      const ml = SAMPLE.manualLockOrder[rid];
      const mr = SAMPLE.manualRevealOrder[rid];
      return `<div class="annot-round">
        <h3>${rid === 'r1' ? '第一轮' : '第二轮'} · 人工标注锁价序列</h3>
        <div class="table-wrap"><table class="annot-table"><thead><tr><th>seq</th><th>报价</th><th>玩家</th><th>公开时点</th><th>价格</th><th>人工标注</th></tr></thead><tbody>
          ${ml.map((a) => `<tr><td>#${a.seq}</td><td><code>${esc(a.bidId)}</code></td><td>${esc(a.playerName)}（${esc(a.playerId)}）</td><td>${esc(a.publicAt)}</td><td class="money">${a.price}</td><td class="ann-note">${esc(a.annotation)}</td></tr>`).join('')}
        </tbody></table></div>
        <h3>${rid === 'r1' ? '第一轮' : '第二轮'} · 人工标注揭价序列</h3>
        <div class="table-wrap"><table class="annot-table"><thead><tr><th>批内序</th><th>报价</th><th>玩家</th><th>公开时点</th><th>价格</th><th>验密</th><th>结局</th></tr></thead><tbody>
          ${mr.map((a) => `<tr><td>${a.revealIndex}</td><td><code>${esc(a.bidId)}</code></td><td>${esc(a.playerName)}</td><td>${esc(a.publicAt)}</td><td class="money">${a.price}</td><td><span class="mini-tag verify-ok">${esc(a.verify)}</span></td><td>${outcomeTag(a.outcome)}${a.seatLabel ? '<br><span class="hint">' + esc(a.seatLabel) + '</span>' : ''}</td></tr>`).join('')}
        </tbody></table></div>
      </div>`;
    }).join('');
    $('#sample-content').innerHTML = `
      <div class="verify-banner ${allOk ? 'ok' : 'bad'}">人工标注核对：${checks.filter((c) => c[1]).length}/${checks.length} 组序列/结果与引擎真实回放完全一致。</div>
      <div class="provenance">
        <div class="prov-item"><b>数据来源</b>${esc(prov.source)}</div>
        <div class="prov-item"><b>集市存档键</b><code>${esc(prov.storageKey)}</code></div>
        <div class="prov-item"><b>记录时间</b>${esc(prov.recordedAt)}</div>
        <div class="prov-item"><b>标注人 / 方法</b>${esc(prov.annotator)}<br>${esc(prov.method)}</div>
      </div>
      <p class="muted">平手声明：${esc(SAMPLE.market.tie.declaredNote)}</p>
      ${roundsHtml}
      <div class="ref-block"><h3>核对结果</h3>${checks.map(([label, ok]) => `<div class="check-line"><span class="check-icon ${ok ? 'ok' : 'fail'}">${ok ? '✓' : '×'}</span>${esc(label)}</div>`).join('')}</div>`;
  }

  /* ---------------- 情景卡 ---------------- */
  function renderScenarios() {
    $('#scenario-grid').innerHTML = CAT.SCENARIOS.map((sc) => `
      <div class="scenario-card">
        <h3><span class="sc-code">${sc.id}</span>${esc(sc.title)}</h3>
        <div class="sc-sub">${esc(sc.subtitle)}</div>
        <div class="sc-req">${esc(sc.requirement)}</div>
        <ul class="sc-checks">${sc.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>
        <div class="sc-actions">
          ${sc.variants.map((v) => `<button type="button" class="btn" data-sc-load="${sc.id}" data-variant="${v.id}">载入 ${esc(v.id)} 到工作台</button>`).join('')}
          <button type="button" class="btn btn-primary" data-sc-compare="${sc.id}">并排核对 A/B</button>
        </div>
      </div>`).join('');
  }

  /* ---------------- 载入动作 ---------------- */
  function loadSession(nextSession) {
    session = nextSession;
    state.selectedBidId = null;
    state.tray = [];
    state.intentShown = false;
    state.strippedSession = null;
    state.activeRoundId = session.state.rounds[0].id;
    if (!session.state.players[state.builderPlayerId]) state.builderPlayerId = Object.keys(session.state.players)[0];
    save();
    renderMarket();
    showView('market');
  }
  function loadScenario(scenarioId, variantId) {
    const sc = CAT.getScenario(scenarioId);
    if (!sc) return toast('未知情景', 'err');
    const v = variantId ? CAT.getVariant(sc, variantId) : sc.variants[0];
    if (!v) return toast('未知版本', 'err');
    const r = E.runRecord(sc.market, v.events);
    loadSession(r.session);
    toast(`已载入 ${sc.id} · ${v.label}：可查看时间线、双序列与对账`, 'ok');
  }
  function loadPractice() {
    const r = E.runRecord(PRACTICE.market, PRACTICE.events);
    loadSession(r.session);
    toast('练习参照场景已载入（已完整揭标）', 'ok');
  }
  function loadSample() {
    const r = E.runRecord(SAMPLE.market, SAMPLE.events);
    loadSession(r.session);
    toast('两轮真实小样已回放；人工标注序列与引擎结果一致', 'ok');
  }

  /* ---------------- 代理封标席 ---------------- */

  function auditBanner(audit) {
    if (audit.ok) {
      return `<div class="verify-banner ok">证据审计通过：领牌人密封承诺/代理回执/委托承诺均可验，「桌位已交换」旁证齐全（委托 ${audit.grantCount} 份、代理封标 ${audit.proxyBidCount} 笔、预览草稿隔离 ${audit.previewDraftCount} 份）。</div>`;
    }
    return `<div class="verify-banner bad">证据审计发现 ${audit.findings.length} 项缺失依据：<ul class="audit-findings">${audit.findings.map((f) => `<li><b>[${esc(f.code)}]</b> ${esc(f.label)}（轮次 ${esc(f.roundId || '—')}）</li>`).join('')}</ul></div>`;
  }

  function renderProxyAudit(viewSession) {
    const audit = viewSession.evidenceAudit();
    const banner = $('#proxy-audit-banner');
    if (banner) banner.innerHTML = auditBanner(audit);
    return audit;
  }

  function renderProxy() {
    const content = $('#proxy-content');
    if (!content) return;
    const audit = renderProxyAudit(state.strippedSession || session);

    /* 误交复演时间线（取自事件档案，标注每次状态变化） */
    const incidentRows = INCIDENT.events.map((e) => {
      const kind = e.type === 'PROXY_BID' && e.preview ? 'kind-PROXY_BID preview-leak' : 'kind-' + e.type;
      return `<tr class="${kind}">
        <td>#${e.seq}</td><td>${esc(e.round)}</td><td>${esc(e.type)}${e.preview ? ' <span class="mini-tag" style="background:#b91c1c;color:#fff">预览误交</span>' : ''}</td>
        <td>${esc(e.grantId || e.bidId || e.targetBidId || '—')}</td>
        <td>${esc(e.at || '')}</td><td>${esc(e.note || (e.annotation && e.annotation.note) || '')}</td>
      </tr>`;
    }).join('');

    /* 当前会话内的委托台账 */
    const grantRows = Object.values(session.state.proxyGrants).sort((a, b) => a.seq - b.seq).map((g) => `
      <tr><td><code>${esc(g.grantId)}</code></td><td>${esc(playerName(g.playerId))}</td><td>${esc(g.seatId)}</td>
      <td class="money">${g.cap}</td><td><code>${esc(g.commitment.slice(0, 20))}…</code></td>
      <td><span class="mini-tag">${esc(g.state)}</span></td><td>${esc(g.exercisedBy || '—')}</td></tr>`).join('')
      || '<tr><td colspan="7" class="seq-empty">当前集市还没有密封委托。点上方「复演误交事件档案」载入完整两轮换桌集市。</td></tr>';

    /* 逐玩家复盘：每位玩家真正摸到的牌（直报/代理封标分开） */
    const playerBlocks = Object.values(session.state.players).map((p) => {
      const rv = session.playerReview(p.id);
      const bidRows = rv.bids.map((b) => `
        <tr class="${b.viaProxy ? 'proxy-row' : ''}">
          <td>${esc(b.roundId)}</td><td><code>${esc(b.bidId)}</code></td><td class="money">${b.price}</td>
          <td>${b.viaProxy ? `代理封标（代理人 ${esc(b.agentId)} · 匿名席 ${esc(b.anonymousSeatId)}）` : '本人直报'}</td>
          <td><span class="mini-tag ${b.verify === 'ok' ? 'verify-ok' : (b.verify ? 'verify-fail' : '')}">${esc(b.verify || '未揭')}</span></td>
          <td>${b.proxyReceipt ? `<code>${esc(b.proxyReceipt.slice(0, 18))}…</code><br><span class="mini-tag ${b.proxyReceiptVerify ? 'verify-ok' : 'verify-fail'}">回执${b.proxyReceiptVerify ? '可验' : '失败'}</span>` : '—'}</td>
          <td>${esc(b.outcome || b.state)}</td>
        </tr>`).join('') || '<tr><td colspan="7" class="seq-empty">该玩家暂无报价</td></tr>';
      const grantText = rv.grants.map((g) => `<span class="mini-tag">${esc(g.grantId)} @${g.cap} · ${esc(g.state)}</span>`).join(' ') || '无委托';
      return `<div class="proxy-player-block">
        <h4>${esc(rv.name)} <span class="hint">${esc(rv.playerId)}</span> ｜ 初始 ${rv.initialChips} → 可用 ${rv.chips} ｜ 委托：${grantText}</h4>
        <div class="table-wrap"><table class="mini-seq"><thead><tr><th>轮</th><th>报价</th><th>价</th><th>来源</th><th>承诺验密</th><th>密封回执</th><th>状态/结局</th></tr></thead><tbody>${bidRows}</tbody></table></div>
      </div>`;
    }).join('');

    /* 领牌人的密封回执（逐已揭轮次） */
    const receiptBlocks = session.state.rounds.filter((r) => r.result).map((r) => {
      const rc = session.winnerReceipt(r.id);
      if (!rc) return '';
      return `<div class="receipt-card">
        <h4>${esc(r.label)} · 领牌人 ${esc(playerName(rc.winnerPlayerId))}（${esc(rc.winnerPlayerId)}）<code>${esc(rc.bidId)}</code></h4>
        <div class="receipt-lines">
          <div>报价承诺 <code>${esc(rc.commitment)}</code> <span class="mini-tag ${rc.commitmentVerify ? 'verify-ok' : 'verify-fail'}">${rc.commitmentVerify ? '验密通过' : '失败'}</span></div>
          ${rc.viaProxy ? `
            <div>密封委托 <code>${esc(rc.grantId)}</code> 承诺 <code>${esc(rc.grantCommitment || '')}</code> <span class="mini-tag ${rc.grantVerify ? 'verify-ok' : 'verify-fail'}">${rc.grantVerify ? '验密通过' : '失败'}</span></div>
            <div>代理回执 <code>${esc(rc.proxyReceipt)}</code> <span class="mini-tag ${rc.proxyReceiptVerify ? 'verify-ok' : 'verify-fail'}">${rc.proxyReceiptVerify ? '归属可验' : '失败'}</span></div>
            <div class="hint">匿名席位 ${esc(rc.anonymousSeatId)} ｜ 代理人 ${esc(rc.agentId)} ｜ 归属本人 ${esc(rc.winnerPlayerId)}</div>` : '<div class="hint">本人直报，无代理回执</div>'}
        </div>
      </div>`;
    }).join('') || '<p class="muted">尚无已揭标轮次；揭标后在此实际查到领牌人的密封回执。</p>';

    const stripNote = state.strippedSession
      ? `<div class="strip-note">当前展示的是<b>抽走旁证的副本</b>（原集市未改动）：已移除 ${esc((state.strippedSession.state.evidenceStripped || []).join('、'))}。请在上方审计横幅辨认缺失依据。</div>`
      : '';

    content.innerHTML = `
      ${stripNote}
      <div class="ref-block">
        <h3>① 误交复演事件流（哪次状态变化把预览送进正式结果）</h3>
        <p class="muted">定责：修复前 <b>FREEZE</b> 的 handleFreeze 只按轮次/密封态过滤，会把误入正式集合的预览快照进 freeze.commitments，REVEAL 只读快照便让预览价进入正式结果；修复后 ingest 入口拒收 preview/draftOnly，预览仅存 proxyDrafts，冻结显式排除并计数。</p>
        <div class="table-wrap"><table class="mini-seq"><thead><tr><th>seq</th><th>轮</th><th>类型</th><th>对象</th><th>时刻</th><th>说明</th></tr></thead><tbody>${incidentRows}</tbody></table></div>
      </div>
      <div class="ref-block">
        <h3>② 当前集市 · 密封委托台账（匿名席位收据）</h3>
        <div class="table-wrap"><table class="mini-seq"><thead><tr><th>委托</th><th>本人</th><th>匿名席位</th><th>上限</th><th>密封承诺</th><th>状态</th><th>行权报价</th></tr></thead><tbody>${grantRows}</tbody></table></div>
      </div>
      <div class="ref-block">
        <h3>③ 逐玩家复盘（每位玩家真正摸到的牌；事先未打开的委托保持密封）</h3>
        ${playerBlocks}
      </div>
      <div class="ref-block">
        <h3>④ 领牌人的密封回执（实际可查的归属验证）</h3>
        ${receiptBlocks}
      </div>
      <div class="ref-block">
        <h3>⑤ 证据审计结果</h3>
        ${auditBanner(audit)}
        <ul class="audit-findings">${audit.findings.length ? audit.findings.map((f) => `<li>[${esc(f.code)}] ${esc(f.label)}</li>`).join('') : '<li>全部依据齐全，无缺失项。</li>'}</ul>
      </div>`;
  }

  function loadProxyIncident() {
    const r = E.runRecord(INCIDENT.market, INCIDENT.events.map((e) => ({ ...e })));
    state.strippedSession = null;
    loadSession(r.session);
    state.activeView = 'proxy';
    showView('proxy');
    const leak = r.events.find((e) => e.key === 'r1-misdelivery');
    toast(`误交复演已载入：预览事件受理=${leak.effect.accepted}（应为 false），正式结果不含预览价`, 'ok');
  }

  function stripEvidenceAndOpen() {
    const stripped = E.stripSeatSwapEvidence(session.state);
    state.strippedSession = E.MarketSession.hydrate(stripped);
    state.strippedAudit = state.strippedSession.evidenceAudit();
    state.activeView = 'proxy';
    renderProxy();
    toast('已在副本中抽走「桌位已交换」旁证：审计横幅标出缺失依据，原集市未改动', 'err');
  }

  /* ---------------- 导入导出 / 重置 ---------------- */
  function exportArchive() {
    const payload = { app: 'action-bidding', schema: 'ab-archive/1', exportedAt: new Date().toISOString(), marketId: session.state.marketId, state: JSON.parse(session.serialize()) };
    try {
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ab-market-${session.state.marketId}-${Date.now()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      toast('已导出集市存档 JSON（含本轮次序与全部序列）', 'ok');
    } catch (err) { toast('导出失败：' + err.message, 'err'); }
  }
  function importArchiveText(text) {
    try {
      const data = JSON.parse(text);
      const st = data.state || data;
      session = E.MarketSession.hydrate(st);
      state.activeRoundId = session.state.rounds[0].id;
      state.builderPlayerId = Object.keys(session.state.players)[0];
      state.tray = []; state.selectedBidId = null;
      state.strippedSession = null;
      save(); renderMarket(); showView('market');
      const audit = session.evidenceAudit();
      toast('存档导入成功：' + session.state.marketId + (audit.ok ? '；证据审计通过' : '；证据审计发现 ' + audit.findings.length + ' 项缺失，请见代理封标席'), audit.ok ? 'ok' : 'err');
      return true;
    } catch (err) { toast('导入失败：' + err.message, 'err'); return false; }
  }
  function resetMarket() {
    if (typeof window.confirm === 'function' && !window.confirm('确定重置为空白两轮暗标集市？当前本地存档会被覆盖（建议先导出）。')) return;
    session = new E.MarketSession(CAT.defaultMarket);
    state.tray = []; state.intentShown = false; state.selectedBidId = null;
    state.activeRoundId = CAT.defaultMarket.rounds[0].id;
    state.builderPlayerId = CAT.defaultMarket.players[0].id;
    save(); renderMarket();
    toast('已重置为空白两轮暗标集市，可直接拖筹码开始', 'ok');
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    $('#main-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.tab');
      if (btn) showView(btn.dataset.view);
    });

    $('#btn-export').addEventListener('click', exportArchive);
    $('#btn-import').addEventListener('click', () => $('#import-file').click());
    $('#import-file').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => importArchiveText(String(reader.result));
      reader.readAsText(file);
      e.target.value = '';
    });
    $('#btn-reset').addEventListener('click', resetMarket);

    document.addEventListener('click', (e) => {
      const quick = e.target.closest('[data-quick]');
      if (quick) {
        const q = quick.dataset.quick;
        if (q === 'load-default-scenario') loadScenario('S1');
        else if (q === 'goto-compare-s2') { showView('compare'); state.comparePresetId = 'cmp-s2'; $('#compare-preset').value = 'cmp-s2'; runCompare('cmp-s2'); }
        else if (q === 'load-sample') loadSample();
        return;
      }
      const scLoad = e.target.closest('[data-sc-load]');
      if (scLoad) { loadScenario(scLoad.dataset.scLoad, scLoad.dataset.variant); return; }
      const scCmp = e.target.closest('[data-sc-compare]');
      if (scCmp) {
        const map = { S1: 'cmp-s1', S2: 'cmp-s2', S3: 'cmp-s3', S4: 'cmp-s4' };
        const pid = map[scCmp.dataset.scCompare] || 'cmp-s2';
        showView('compare');
        $('#compare-preset').value = pid;
        runCompare(pid);
        return;
      }
      const playerCard = e.target.closest('.player-card[data-player]');
      if (playerCard) { state.builderPlayerId = playerCard.dataset.player; renderPlayers(); renderBuilder(); return; }
      const bp = e.target.closest('[data-builder-player]');
      if (bp) { state.builderPlayerId = bp.dataset.builderPlayer; renderPlayers(); renderBuilder(); return; }
      const br = e.target.closest('[data-builder-round]');
      if (br) { state.activeRoundId = br.dataset.builderRound; renderBuilder(); renderTimeline(); renderPhaseBar(); renderSequences(); renderVerdict(); renderLedger(); return; }
      const tr = e.target.closest('[data-timeline-round]');
      if (tr) { state.activeRoundId = tr.dataset.timelineRound; renderBuilder(); renderTimeline(); renderPhaseBar(); renderSequences(); renderVerdict(); renderLedger(); return; }
      const chipBtn = e.target.closest('#chip-rack .chip');
      if (chipBtn) { addChip(chipBtn.dataset.value); return; }
      const trayX = e.target.closest('.tray-chip');
      if (trayX) { removeChip(trayX.dataset.chipUid); return; }
      const row = e.target.closest('[data-bid]');
      if (row && row.dataset.bid && (row.closest('#timeline') || row.closest('#lock-sequence') || row.closest('#reveal-sequence') || row.closest('#ledger-body'))) {
        selectBid(row.dataset.bid);
      }
    });

    /* 筹码拖拽 */
    document.addEventListener('dragstart', (e) => {
      const chip = e.target.closest && e.target.closest('#chip-rack .chip');
      if (chip) {
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', chip.dataset.value);
        e.dataTransfer.setData('application/x-ab-chip', chip.dataset.value);
      }
    });
    const tray = $('#chip-tray');
    tray.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; tray.classList.add('drag-over'); });
    tray.addEventListener('dragleave', () => tray.classList.remove('drag-over'));
    tray.addEventListener('drop', (e) => {
      e.preventDefault();
      tray.classList.remove('drag-over');
      const v = e.dataTransfer.getData('application/x-ab-chip') || e.dataTransfer.getData('text/plain');
      if (v) addChip(v);
    });
    tray.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addChip(10); } });

    $('#btn-clear-chips').addEventListener('click', () => { state.tray = []; state.intentShown = false; renderBuilder(); });
    $('#btn-intent').addEventListener('click', () => {
      if (state.tray.reduce((s, c) => s + c.value, 0) <= 0) return toast('请先拖入或点击筹码', 'err');
      state.intentShown = !state.intentShown;
      renderBuilder();
    });
    $('#btn-seal').addEventListener('click', sealBid);
    $('#btn-withdraw-selected').addEventListener('click', withdrawSelected);
    $('#btn-freeze').addEventListener('click', () => freezeRound(state.activeRoundId));
    $('#btn-reveal').addEventListener('click', () => revealRound(state.activeRoundId));
    $('#host-view').addEventListener('change', (e) => { state.hostView = e.target.checked; renderSequences(); });

    $('#compare-preset').addEventListener('change', (e) => runCompare(e.target.value));
    $('#btn-run-compare').addEventListener('click', () => runCompare($('#compare-preset').value));
    $('#btn-load-practice').addEventListener('click', loadPractice);
    $('#btn-run-practice-check').addEventListener('click', renderPractice);
    $('#btn-load-sample').addEventListener('click', loadSample);
    $('#btn-sample-compare').addEventListener('click', () => { showView('compare'); $('#compare-preset').value = 'cmp-sample-r2'; runCompare('cmp-sample-r2'); });
    $('#btn-load-proxy-incident').addEventListener('click', loadProxyIncident);
    $('#btn-proxy-audit').addEventListener('click', () => renderProxy());
    $('#btn-strip-evidence').addEventListener('click', stripEvidenceAndOpen);

    /* 序列跨车道悬停同步 */
    document.addEventListener('mouseover', (e) => {
      const row = e.target.closest && e.target.closest('.seq-row[data-bid]');
      if (!row) return;
      $$('.seq-row[data-bid]').forEach((el) => el.classList.toggle('counter-highlight', el.dataset.bid === row.dataset.bid && el !== row));
    });
    document.addEventListener('mouseout', (e) => {
      const row = e.target.closest && e.target.closest('.seq-row[data-bid]');
      if (row) $$('.seq-row.counter-highlight').forEach((el) => el.classList.remove('counter-highlight'));
    });
  }

  function sealBid() {
    const amount = state.tray.reduce((s, c) => s + c.value, 0);
    const rid = state.activeRoundId;
    const pid = state.builderPlayerId;
    const round = session.round(rid);
    if (round.status !== 'open') return toast(`当前轮次已${statusText(round.status)}，不能锁价`, 'err');
    if (amount <= 0) return toast('请先拖入筹码或点击筹码架组成报价', 'err');
    const active = session.findActiveBid(rid, pid);
    const bidId = `ui-${rid}-${pid}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
    const t = clockLabel();
    const ev = session.submitBid({ roundId: rid, playerId: pid, price: amount, bidId, replaces: active ? active.bidId : null, at: t, publicAt: t });
    if (!ev.effect.accepted) return toast('密封失败：' + ev.effect.reason, 'err');
    state.tray = [];
    state.intentShown = false;
    state.selectedBidId = bidId;
    save();
    renderMarket();
    toast(`已密封锁价 ${amount} ${session.state.currency}：承诺 ${ev.effect.commitment.slice(0, 16)}… ｜ 入序 #${ev.seq}${ev.effect.replaceNote ? ' ｜ ' + ev.effect.replaceNote : ''}`, 'ok');
  }

  function withdrawSelected() {
    const bidId = state.selectedBidId;
    if (!bidId) return toast('请先在时间线或序列中点选一笔报价', 'err');
    const bid = session.state.bids[bidId];
    if (!bid) return toast('所选报价不存在', 'err');
    const t = clockLabel();
    const ev = session.withdrawBid({ roundId: bid.roundId, targetBidId: bidId, at: t, publicAt: t });
    if (ev.effect.accepted) toast(`撤回成立：${playerName(bid.playerId)} 的 ${bid.price} 押金已退回`, 'ok');
    else toast('撤回未生效：' + ev.effect.reason, ev.effect.late ? 'err' : 'info');
    save();
    renderMarket();
  }

  function freezeRound(rid) {
    const r = session.round(rid);
    if (r.status !== 'open') return toast('该轮次当前状态为 ' + statusText(r.status), 'err');
    const ev = session.freezeRound(rid, clockLabel());
    if (!ev.effect.accepted) return toast('冻结失败：' + ev.effect.reason, 'err');
    save();
    renderMarket();
    toast(`已冻结${r.label}：${ev.effect.visibleCommitmentCount} 份可见承诺进入快照，裁决将只读快照`, 'ok');
  }

  function revealRound(rid) {
    const r = session.round(rid);
    if (r.status !== 'frozen') return toast('只有已冻结轮次可以揭标（当前：' + statusText(r.status) + '）', 'err');
    const ev = session.revealRound(rid, clockLabel());
    if (!ev.effect.accepted) return toast('揭标失败：' + ev.effect.reason, 'err');
    save();
    renderMarket();
    const adj = r.result.adjudication;
    const allOk = r.result.revealSequence.every((x) => x.verify === 'ok');
    toast(`揭标完成：${playerName(adj.winnerPlayerId)} 中标「${adj.seatLabel}」@${adj.winnerPrice}${adj.tieBroken ? '（轮转旗裁决）' : ''}；承诺验密${allOk ? '全部通过' : '存在失败'}`, allOk ? 'ok' : 'err');
  }

  function boot() {
    if (state.booted) return;
    state.booted = true;
    restoreOrBoot();
    renderCompareOptions();
    renderScenarios();
    bind();
    renderMarket();
    renderPractice();
    renderSample();
    renderProxy();
    window.ABApp = {
      boot, state,
      getSession: () => session,
      getStrippedSession: () => state.strippedSession,
      showView,
      addChip, removeChip,
      setBuilderPlayer: (pid) => { state.builderPlayerId = pid; renderPlayers(); renderBuilder(); },
      setActiveRound: (rid) => { state.activeRoundId = rid; renderMarket(); },
      toggleIntent: () => { state.intentShown = !state.intentShown; renderBuilder(); },
      sealBid, withdrawSelected, freezeRound, revealRound,
      runCompare,
      loadScenario, loadPractice, loadSample,
      loadProxyIncident, stripEvidenceAndOpen, renderProxy,
      importArchiveText, exportArchive, resetMarket,
      practiceChecks, sampleChecks
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

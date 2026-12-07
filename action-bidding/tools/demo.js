/*
 * 行动竞价小样 · 命令行演示：
 *   node tools/demo.js
 * 依次打印练习参照、S1–S4 两种到达顺序的锁价/揭价序列与押金对账、
 * 两轮真实小样的人工标注核对与 r2 单输入变异并排 diff。
 * 严格断言见 tools/check.js 与 test/。
 */
'use strict';
const path = require('path');
const E = require(path.join(__dirname, '..', 'src', 'engine.js'));
const practice = require(path.join(__dirname, '..', 'data', 'practice-scenario.js'));
const catalog = require(path.join(__dirname, '..', 'data', 'scenarios.js'));
const sample = require(path.join(__dirname, '..', 'data', 'market-sample.js'));

const line = (s) => console.log(s);
const hr = () => line('─'.repeat(92));

function printSequence(title, seq, priceVisible) {
  line('  ' + title);
  if (!seq || !seq.length) { line('    （空）'); return; }
  for (const x of seq) {
    const who = `${x.playerName || x.playerId}(${x.playerId})`;
    const t = x.publicAt || '—';
    const price = priceVisible && x.price != null ? `@${x.price}` : '';
    const extra = x.verify ? ` 验密:${x.verify}` : '';
    const idx = x.index || x.revealIndex;
    line(`    ${String(idx).padStart(2)}. #${String(x.seq || x.lockSeq || '').padStart(2)} ${who.padEnd(14)} 公开时点 ${t} ${price}${extra}  ${x.bidId}`);
  }
}

function printLedger(ledger) {
  line('  押金逐项对回：');
  line('    报价'.padEnd(16) + '玩家'.padEnd(10) + '押金'.padStart(5) + '退回'.padStart(6) + '消费'.padStart(6) + '  结局/席位');
  for (const l of ledger) {
    line(`    ${l.bidId.padEnd(16)}${l.playerName.padEnd(10)}${String(l.lockedAmount).padStart(5)}${String(l.returnedAmount || 0).padStart(6)}${String(l.consumedAmount || 0).padStart(6)}  ${l.outcome}${l.seatLabel ? ' / ' + l.seatLabel : ''}`);
  }
}

function showRun(title, market, events, rid) {
  const r = E.runRecord(market, events);
  const round = r.rounds.find((x) => x.id === rid) || r.rounds[0];
  line('\n■ ' + title);
  line('  市场：' + market.name + ' ｜ 轮次：' + round.label + ' ｜ 平手序：' + market.tie.order.join('→') + '（旗 index=' + market.tie.flagIndex + '）');
  printSequence('锁价序列 LOCK：', round.lockSequence, true);
  printSequence('揭价序列 REVEAL：', round.revealSequence || [], true);
  if (round.result) {
    const a = round.result.adjudication;
    line(`  裁决：胜者 ${a.winnerPlayerId} / ${a.winnerBidId} @${a.winnerPrice} → ${a.seatLabel}${a.tieBroken ? '（平手，轮转旗裁决；' + a.tieDecision.reason + '）' : ''}`);
    printLedger(round.ledger);
  }
  const wallets = Object.fromEntries(Object.entries(r.session.state.players).map(([id, p]) => [id, p.name + ':' + p.chips]));
  line('  期末钱包：' + JSON.stringify(wallets) + ` ｜ 筹码池 ${r.summary.pot} ｜ 守恒 ${r.summary.conservationOk ? 'OK' : 'FAIL'} ｜ 承诺验密 ${r.summary.commitmentsAllOk ? '全通过' : '有失败'}`);
  return r;
}

line('============================================================');
line(' 行动竞价 · 两轮暗标集市 —— 小样演示（引擎 ' + E.sha256Hex('ab').slice(0, 12) + '… 承诺原语）');
line('============================================================');

/* 练习参照 */
hr();
line('【练习场景】人工独立推导参照值：' + practice.reference.id);
for (const d of practice.reference.derivation) line('  ' + d);
const pr = showRun('练习场景回放（应与参照逐条一致）', practice.market, practice.events, 'r1');

/* S1–S4 两顺序 */
for (const sc of catalog.SCENARIOS) {
  hr();
  line(`【${sc.id}】${sc.title} —— ${sc.requirement}`);
  const runs = sc.variants.map((v) => showRun(`${sc.id} ${v.label}`, sc.market, v.events, 'r1'));
  if (runs.length === 2) {
    const d = E.diffLockOrders(runs[0].rounds[0].lockSequence, runs[1].rounds[0].lockSequence);
    line(`  >> 两顺序锁价序重排：${d.reorder ? '是（序列行位交换，见上）' : '否（交错事件的 seq/生命周期变化，bid 锁价序不变）'}`);
    const wSame = runs[0].summary.pot === runs[1].summary.pot;
    line(`  >> 两种到达顺序筹码池一致：${wSame ? '是' : '否'}（${runs[0].summary.pot} vs ${runs[1].summary.pot}）；胜者均为 ${runs[0].rounds[0].result.adjudication.winnerBidId} / ${runs[1].rounds[0].result.adjudication.winnerBidId}`);
  }
}

/* 真实小样 */
hr();
line('【真实数据小样】' + sample.id + '：' + sample.market.name);
line('  来源：' + sample.provenance.source + '；标注：' + sample.provenance.annotator);
const sr = E.runRecord(sample.market, sample.events);
for (const rid of ['r1', 'r2']) {
  const round = sr.rounds.find((x) => x.id === rid);
  printSequence(`${rid} 人工标注锁价序列（核对引擎）：`, round.lockSequence, true);
  printSequence(`${rid} 人工标注揭价序列（核对引擎）：`, round.revealSequence, true);
  printLedger(round.ledger);
}
line('  两轮最终席位：');
for (const s of sr.summary.finalSeats) line(`    - ${s.seatLabel}：${s.winnerName}(${s.winnerPlayerId}) ${s.winnerBidId} @${s.winnerPrice}${s.tieBroken ? '（轮转旗平手裁决）' : ''}`);
line(`  期末钱包 ${JSON.stringify(Object.fromEntries(Object.entries(sr.session.state.players).map(([id, p]) => [id, p.chips])))} ｜ 筹码池 ${sr.summary.pot} ｜ 守恒 ${sr.summary.conservationOk ? 'OK' : 'FAIL'}`);

/* 小样单输入变异并排 */
hr();
line('【单输入变异并排】交换真实小样 r2 两份 140 同价报价的到达次序');
const mut = sample.mutations['sample-r2-swap'];
const swappedEvents = catalog.swapOrder(sample.events, mut.keys[0], mut.keys[1]);
const mr = E.runRecord(sample.market, swappedEvents);
const d = E.diffLockOrders(sr.rounds[1].lockSequence, mr.rounds[1].lockSequence);
line('  A 基线 r2 锁价序：' + d.orderA.join(' → '));
line('  B 变异 r2 锁价序：' + d.orderB.join(' → '));
line('  变异后胜者：' + mr.rounds[1].result.adjudication.winnerBidId + '（旗标 P2→轮转距离裁决不变）');
hr();
line('演示完成。严格三方核对请运行：node tools/check.js ；测试：npm test');

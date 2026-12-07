'use strict';
/*
 * 代理封标 · 可单独重跑用例
 *   node --test test/proxy-sealed.test.js
 *
 * 覆盖：
 *   1. 误交复演：预览被拒于 ingest，FREEZE 不收录，正式结果不含预览价；
 *      并显式复现“修复前是哪次状态变化把预览送进正式结果”。
 *   2. 委托只到换桌前、上限高于在标首报、超上限/撤权后代理封标被拒。
 *   3. 迟到撤权不改变冻结集合与领牌人；及时撤权生效。
 *   4. 匿名席位归属：本人承诺 + 密封委托 + 代理回执三链可验，领牌人回执可查。
 *   5. 预览草稿独立于正式集合：冻结排除、转正后才入序。
 *   6. 证据审计与「抽走桌位已交换旁证」副本；逐玩家复盘；序列化水合。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const E = require(path.join(__dirname, '..', 'src', 'engine.js'));
const incident = require(path.join(__dirname, '..', 'data', 'proxy-incident.js'));

function replay() {
  return E.runRecord(incident.market, incident.events.map((e) => ({ ...e })));
}
function eventByKey(run, key) {
  return run.events.find((e) => e.key === key);
}

test('误交复演：预览在 ingest 即被拒收，且不产生任何正式报价', () => {
  const r = replay();
  const leak = eventByKey(r, 'r1-misdelivery');
  assert.equal(leak.effect.accepted, false);
  assert.equal(leak.effect.rejectedAsPreview, true);
  assert.ok(!r.state.bids['r1-preview-leak'], '误交预览不得进入 state.bids');
  assert.deepEqual(
    Object.keys(r.state.bids).sort(),
    ['r1-p1-b1', 'r1-p1-pb', 'r1-p2-direct', 'r2-p3-direct', 'r2-p3-pb']
  );
});

test('定责：修复前 FREEZE 这次状态变化会把预览快照进正式集合', () => {
  /* 复现修复前的过滤逻辑：只看 roundId + state==="sealed"，不识别 previewOnly */
  const buggyVisible = (bids, roundId) => Object.values(bids)
    .filter((b) => b.roundId === roundId && b.state === 'sealed')
    .map((b) => b.bidId);
  const fakeBids = {
    'r1-p2-direct': { bidId: 'r1-p2-direct', roundId: 'r1', state: 'sealed' },
    'r1-p1-pb': { bidId: 'r1-p1-pb', roundId: 'r1', state: 'sealed' },
    'r1-preview-leak': { bidId: 'r1-preview-leak', roundId: 'r1', state: 'sealed', previewOnly: true }
  };
  assert.deepEqual(buggyVisible(fakeBids, 'r1'), incident.expected.incident.buggyWouldFreeze);
  /* 预览价 130 高于正式最高价 120：旧逻辑下 REVEAL 会据此误选 */
  const buggyMax = Math.max(...buggyVisible(fakeBids, 'r1').map((id) => ({ 'r1-preview-leak': 130 }[id] || 120)));
  assert.equal(buggyMax, 130);

  /* 修复后：同样的预览若被强行塞进正式集合，FREEZE 直接抛错阻断 */
  const probe = new E.MarketSession(incident.market);
  probe.ingest({ type: 'BID', round: 'r1', playerId: 'P2', price: 50, bidId: 'probe-b1', nonce: 'nb1', at: '19:40:00' });
  probe.state.bids['forced-preview'] = {
    bidId: 'forced-preview', roundId: 'r1', state: 'sealed', previewOnly: true, price: 130
  };
  assert.throws(() => probe.freezeRound('r1'), /预览草稿混入正式报价集合/);
  delete probe.state.bids['forced-preview'];
});

test('冻结快照只含正式密封报价，并记录被排除的预览草稿数', () => {
  const r = replay();
  const r1 = r.session.round('r1');
  assert.deepEqual(r1.freeze.commitments.map((c) => c.bidId), incident.expected.r1.frozenBidIds);
  assert.equal(r1.freeze.commitments.some((c) => c.bidId === 'r1-preview-leak'), false);
});

test('r1：代理封标中标，迟到撤权不改变领牌人，回执三链可验', () => {
  const r = replay();
  const r1 = r.session.round('r1');
  const adj = r1.result.adjudication;
  assert.equal(adj.winnerBidId, 'r1-p1-pb');
  assert.equal(adj.winnerPlayerId, 'P1');
  assert.equal(adj.winnerPrice, 120);

  const late = eventByKey(r, 'r1-late-revoke');
  assert.equal(late.effect.accepted, false);
  assert.equal(late.effect.late, true);
  assert.match(late.effect.reason, /冻结后到达的撤权/);
  assert.equal(r.state.proxyGrants['g-r1-p1'].state, 'exercised');

  const receipt = r.session.winnerReceipt('r1');
  assert.equal(receipt.viaProxy, true);
  assert.equal(receipt.agentId, 'P4');
  assert.equal(receipt.commitmentVerify, true);
  assert.equal(receipt.grantVerify, true);
  assert.equal(receipt.proxyReceiptVerify, true);
  assert.ok(receipt.proxyReceipt.startsWith('abp1:'));
  assert.ok(receipt.grantCommitment.startsWith('abg1:'));

  const grantRow = r1.result.grantLedger.find((g) => g.grantId === 'g-r1-p1');
  assert.equal(grantRow.state, 'exercised');
  assert.equal(grantRow.verify, 'ok');
});

test('r2：换桌后旧委托不延续；及时撤权生效，撤权后代理封标被拒', () => {
  const r = replay();
  const r2 = r.session.round('r2');
  assert.equal(r2.result.adjudication.winnerBidId, 'r2-p3-pb');
  assert.equal(r2.result.adjudication.winnerPlayerId, 'P3');

  const revokeOk = eventByKey(r, 'r2-revoke-ok');
  assert.equal(revokeOk.effect.accepted, true);
  assert.equal(r.state.proxyGrants['g-r2-p2'].state, 'revoked');

  const blocked = eventByKey(r, 'r2-pb-after-revoke');
  assert.equal(blocked.effect.accepted, false);
  assert.match(blocked.effect.reason, /已在换桌前撤权/);
  assert.ok(!r.state.bids['r2-p2-pb-blocked']);

  /* 被撤委托未行权，揭标后保持 revoked，不会变成 exercised */
  const grantRow = r2.result.grantLedger.find((g) => g.grantId === 'g-r2-p2');
  assert.equal(grantRow.state, 'revoked');
  /* g-r2-p3 已行权 */
  assert.equal(r.state.proxyGrants['g-r2-p3'].state, 'exercised');
});

test('全场钱包、筹码池与守恒；承诺/委托/回执全部验密通过', () => {
  const r = replay();
  const wallets = Object.fromEntries(Object.entries(r.session.state.players).map(([id, p]) => [id, p.chips]));
  assert.deepEqual(wallets, incident.expected.finalWallets);
  assert.equal(r.summary.pot, incident.expected.pot);
  assert.ok(r.summary.conservationOk);
  assert.ok(r.summary.commitmentsAllOk);
  assert.ok(r.summary.grantChecksAllOk);
  assert.ok(r.summary.proxyReceiptsAllOk);
});

test('委托规则：上限须高于在标首报；代理报价不得超上限；跨轮委托失效', () => {
  const m = incident.market;
  const s = new E.MarketSession(m);
  s.submitBid({ roundId: 'r1', playerId: 'P2', price: 80, bidId: 'cap-b1' });
  const lowCap = s.submitProxyGrant({ roundId: 'r1', playerId: 'P2', grantId: 'g-low', seatId: 'ANON-A', cap: 80, nonce: 'n-low' });
  assert.equal(lowCap.effect.accepted, false);
  assert.match(lowCap.effect.reason, /高于本人在标首报/);

  const okGrant = s.submitProxyGrant({ roundId: 'r1', playerId: 'P2', grantId: 'g-ok', seatId: 'ANON-A', cap: 120, nonce: 'n-ok' });
  assert.equal(okGrant.effect.accepted, true);
  const overCap = s.submitProxyBid({ roundId: 'r1', grantId: 'g-ok', agentId: 'P4', price: 121, bidId: 'pb-over' });
  assert.equal(overCap.effect.accepted, false);
  assert.match(overCap.effect.reason, /超过委托上限/);

  /* 冻结/揭标后委托与代理封标均不受理 */
  s.freezeRound('r1', '20:00:00');
  const lateGrant = s.submitProxyGrant({ roundId: 'r1', playerId: 'P3', grantId: 'g-late', seatId: 'ANON-A', cap: 100 });
  assert.equal(lateGrant.effect.accepted, false);
  s.revealRound('r1', '20:05:00');

  /* r1 的委托不能在 r2（换桌后）使用 */
  const s2 = new E.MarketSession(m);
  s2.submitProxyGrant({ roundId: 'r1', playerId: 'P1', grantId: 'g-r1only', seatId: 'ANON-A', cap: 100, nonce: 'n-x' });
  const crossRound = s2.submitProxyBid({ roundId: 'r2', grantId: 'g-r1only', agentId: 'P4', price: 90, bidId: 'pb-cross' });
  assert.equal(crossRound.effect.accepted, false);
  assert.match(crossRound.effect.reason, /不属于本轮/);
});

test('预览草稿独立于正式集合：冻结排除，转正后才入序并可中标', () => {
  const m = incident.market;
  const s = new E.MarketSession(m);
  s.submitBid({ roundId: 'r1', playerId: 'P2', price: 60, bidId: 'd-p2' });
  s.submitProxyGrant({ roundId: 'r1', playerId: 'P1', grantId: 'g-draft', seatId: 'ANON-A', cap: 150, nonce: 'n-g' });
  const draft = s.saveProxyDraft({ roundId: 'r1', grantId: 'g-draft', agentId: 'P4', price: 100, draftId: 'd1' });
  assert.equal(draft.previewOnly, true);
  assert.equal(Object.keys(s.state.proxyDrafts).length, 1);

  const freeze = s.freezeRound('r1', '20:00:00');
  assert.equal(freeze.effect.excludedPreviewDraftCount, 1);
  assert.deepEqual(s.round('r1').freeze.commitments.map((c) => c.bidId), ['d-p2']);

  /* 冻结后预览不可转正 */
  const latePromote = s.promoteProxyDraft('d1', 'pb-late');
  assert.equal(latePromote.effect.accepted, false);

  /* 另开一轮：新委托下的草稿转正为正式代理封标，进入冻结集合并中标 */
  s.submitProxyGrant({ roundId: 'r2', playerId: 'P1', grantId: 'g-draft-2', seatId: 'ANON-A', cap: 150, nonce: 'n-g2' });
  const draft2 = s.saveProxyDraft({ roundId: 'r2', grantId: 'g-draft-2', agentId: 'P4', price: 100, draftId: 'd2' });
  assert.equal(draft2.grantId, 'g-draft-2');
  const promoted = s.promoteProxyDraft('d2', 'pb-real');
  assert.equal(promoted.effect.accepted, true);
  assert.ok(!s.state.proxyDrafts['d2'], '转正草稿已移出预览区');
  assert.ok(s.state.proxyDrafts['d1'], 'r1 未转正草稿仍保留在预览区（未入正式集合）');
  s.freezeRound('r2', '20:30:00');
  s.revealRound('r2', '20:35:00');
  assert.equal(s.round('r2').result.adjudication.winnerBidId, 'pb-real');
});

test('任何带 preview/draftOnly 标记的事件都无法进入正式状态机', () => {
  const s = new E.MarketSession(incident.market);
  const previewBid = s.ingest({ type: 'BID', round: 'r1', playerId: 'P1', price: 50, bidId: 'pv-bid', preview: true });
  assert.equal(previewBid.effect.accepted, false);
  assert.equal(previewBid.effect.rejectedAsPreview, true);
  assert.ok(!s.state.bids['pv-bid']);
  const draftGrant = s.ingest({ type: 'PROXY_GRANT', round: 'r1', playerId: 'P1', grantId: 'pv-g', cap: 90, draftOnly: true });
  assert.equal(draftGrant.effect.rejectedAsPreview, true);
  assert.ok(!s.state.proxyGrants['pv-g']);
});

test('逐玩家复盘：区分直报与代理封标，归属与验密链完整', () => {
  const r = replay();
  const p1 = r.session.playerReview('P1');
  assert.deepEqual(p1.bids.map((b) => b.bidId), ['r1-p1-b1', 'r1-p1-pb']);
  const pb = p1.bids.find((b) => b.bidId === 'r1-p1-pb');
  assert.equal(pb.viaProxy, true);
  assert.equal(pb.agentId, 'P4');
  assert.equal(pb.proxyReceiptVerify, true);
  assert.equal(p1.grants[0].grantId, 'g-r1-p1');
});

test('证据审计：抽走「桌位已交换」旁证后，审计明确指出缺失依据', () => {
  const r = replay();
  assert.equal(r.session.evidenceAudit().ok, true);
  const stripped = E.stripSeatSwapEvidence(r.state);
  const strippedSession = E.MarketSession.hydrate(stripped);
  const audit = strippedSession.evidenceAudit();
  assert.equal(audit.ok, false);
  assert.ok(audit.findings.some((f) => f.code === 'seat-swap'));
  assert.equal(audit.findings.some((f) => f.code === 'winner-commitment'), false, '领牌承诺等其余依据仍然完整');
  /* 原会话未被改动 */
  assert.equal(r.session.evidenceAudit().ok, true);
});

test('序列化/水合保留委托、草稿与代理回执', () => {
  const s = new E.MarketSession(incident.market);
  s.submitProxyGrant({ roundId: 'r1', playerId: 'P1', grantId: 'g-persist', seatId: 'ANON-A', cap: 120, nonce: 'n-p' });
  s.submitProxyBid({ roundId: 'r1', grantId: 'g-persist', agentId: 'P4', price: 110, bidId: 'pb-persist' });
  s.submitProxyGrant({ roundId: 'r2', playerId: 'P2', grantId: 'g-persist-2', seatId: 'ANON-B', cap: 90, nonce: 'n-p2' });
  s.saveProxyDraft({ roundId: 'r2', grantId: 'g-persist-2', agentId: 'P4', price: 70, draftId: 'd-persist' });
  const restored = E.MarketSession.hydrate(s.serialize());
  assert.equal(restored.state.proxyGrants['g-persist'].state, 'exercised');
  assert.equal(restored.state.bids['pb-persist'].proxyReceipt, s.state.bids['pb-persist'].proxyReceipt);
  assert.equal(E.verifyProxyReceipt(restored.state.bids['pb-persist'], incident.market.id), true);
  assert.ok(restored.state.proxyDrafts['d-persist']);
  /* 旧版无代理字段的存档水合不报错 */
  const legacy = { ...JSON.parse(s.serialize()), proxyGrants: undefined, proxyDrafts: undefined };
  delete legacy.proxyGrants; delete legacy.proxyDrafts;
  const legacySession = E.MarketSession.hydrate(legacy);
  assert.deepEqual(legacySession.state.proxyGrants, {});
  assert.deepEqual(legacySession.state.proxyDrafts, {});
});

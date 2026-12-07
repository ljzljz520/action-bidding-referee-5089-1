'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let JSDOM = null;
try { ({ JSDOM } = require('jsdom')); } catch (_) { JSDOM = null; }

const root = path.join(__dirname, '..');

function loadDom() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const dom = new JSDOM(html, {
    url: 'http://localhost/action-bidding/index.html',
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const { window } = dom;
  /* 冒烟测试不需要真实计时器；避免 toast 定时器拖住测试进程 */
  window.setTimeout = () => 0;
  window.clearTimeout = () => {};
  /* jsdom 未实现滚动，stub 掉以免虚拟控制台噪声 */
  window.scrollTo = () => {};
  for (const rel of ['src/engine.js', 'data/practice-scenario.js', 'data/scenarios.js', 'data/market-sample.js', 'data/proxy-incident.js', 'src/app.js']) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    window.eval(code);
  }
  return dom;
}

/* app.js 在 DOMContentLoaded 中 boot；jsdom 的该事件异步派发，轮询等待控制器挂载 */
async function waitFor(predicate, timeoutMs = 8000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('等待图形控制器挂载超时');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('图形入口 index.html 引用的本地资源全部存在且无外链脚本', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('http'));
  assert.ok(refs.length >= 5);
  for (const ref of refs) {
    assert.ok(fs.existsSync(path.join(root, ref)), '缺少资源文件: ' + ref);
  }
  assert.ok(!/<script[^>]+src="https?:/i.test(html), '图形入口不应依赖外部 CDN');
});

test('jsdom 冒烟：打开集市 → 点击筹码 → 密封 → 冻结 → 揭标 → 序列与对账', async (t) => {
  if (!JSDOM) return t.skip('jsdom 未安装（npm install 后可运行）');
  const dom = loadDom();
  const { window } = dom;
  const document = window.document;
  await waitFor(() => window.ABApp && window.ABEngine);

  assert.ok(window.ABApp, 'ABApp 控制器已挂载');
  assert.ok(window.ABEngine, 'ABEngine 已挂载');
  assert.equal(document.querySelectorAll('#player-cards .player-card').length, 4, '默认两轮集市有 4 名玩家');
  assert.equal(document.querySelectorAll('#chip-rack .chip').length, 4, '筹码架有 4 种面额');
  assert.equal(document.querySelectorAll('#main-tabs .tab').length, 7, '7 个图形视图入口');

  /* 真实点击筹码架（事件委托 + 拖拽同源数据） */
  document.querySelector('#chip-rack .chip[data-value="100"]').click();
  document.querySelector('#chip-rack .chip[data-value="50"]').click();
  assert.equal(document.querySelector('#bid-amount').textContent, '150', '点击筹码累加报价 150');

  /* 揭示意图卡片 */
  window.ABApp.toggleIntent();
  assert.ok(document.querySelector('#intent-card').textContent.includes('意图预览'), '意图预览可见');
  window.ABApp.toggleIntent();

  /* 密封锁价 */
  document.querySelector('#btn-seal').click();
  let session = window.ABApp.getSession();
  assert.equal(Object.keys(session.state.bids).length, 1, '生成一笔密封报价');
  const bid = Object.values(session.state.bids)[0];
  assert.equal(bid.price, 150);
  assert.ok(bid.commitment.startsWith('ab1:'), '锁价生成承诺');
  assert.equal(document.querySelectorAll('#lock-sequence .seq-row').length, 1, '锁价序列出现一行');
  assert.ok(document.querySelector('#lock-sequence').textContent.includes('•••• 已密封'), '揭标前锁价原值遮蔽');

  /* 冻结 → 揭标 */
  document.querySelector('#btn-freeze').click();
  assert.equal(session.round('r1').status, 'frozen');
  document.querySelector('#btn-reveal').click();
  assert.equal(session.round('r1').status, 'revealed');
  const result = session.round('r1').result;
  assert.equal(result.adjudication.winnerBidId, bid.bidId, '唯一报价中标');
  assert.ok(result.revealSequence.every((x) => x.verify === 'ok'), '揭标验密通过');
  assert.ok(document.querySelector('#reveal-sequence').textContent.includes('验密通过'));
  assert.ok(document.querySelector('#verdict').textContent.includes('WINNER'));
  assert.ok(document.querySelector('#conservation').textContent.includes('守恒核对通过'));
  assert.equal(session.player('P1').chips, 500 - 150, '中标价款消费，钱包扣减 150');

  /* 对比实验室 S2 */
  window.ABApp.runCompare('cmp-s2');
  assert.equal(document.querySelectorAll('#compare-result .compare-col').length, 2, '并排渲染 A/B 两栏');
  assert.ok(document.querySelector('#compare-result .compare-verdict-banner').textContent.includes('中标者两版一致'));
  assert.ok(document.querySelectorAll('.diff-table tr.changed').length >= 2, '逐位 diff 标出序列变化行');

  /* 练习参照视图自动核对 */
  window.ABApp.showView('practice');
  assert.ok(document.querySelector('#practice-content').textContent.includes('6/6 项一致'), '练习参照 6 项核对全过');
  assert.ok(document.querySelectorAll('.derivation li').length >= 6, '展示人工推导步骤');

  /* 真实小样视图 */
  window.ABApp.showView('sample');
  assert.ok(document.querySelector('#sample-content').textContent.includes('6/6'), '小样人工标注 6 组核对全过');
  assert.ok(document.querySelector('#sample-content').textContent.includes('人工标注 L5') ||
            document.querySelector('#sample-content').textContent.includes('人工标注'), '展示人工标注文本');

  /* 情景载入（S3 同刻）并写入本地存档 */
  window.ABApp.loadScenario('S3', 'A-withdraw-then-reveal');
  session = window.ABApp.getSession();
  assert.equal(session.state.marketId, 'S3-WITHDRAW-REVEAL-SAME-INSTANT');
  assert.ok(session.round('r1').result.adjudication.winnerPlayerId === 'P2');
  assert.equal(session.player('P3').chips, 100, 'S3 输家 P3 保留 100 筹码');
  const stored = window.localStorage.getItem('ab-action-bidding-v1');
  assert.ok(stored && stored.includes('S3-WITHDRAW-REVEAL-SAME-INSTANT'), '本轮次序已存入 localStorage');

  /* 存档文本导入回路 */
  const ok = window.ABApp.importArchiveText(session.serialize());
  assert.equal(ok, true, '存档 JSON 可重新水合');

  /* 情景页渲染 4 张卡片与 8 个载入按钮（每情景两版本） */
  window.ABApp.showView('scenarios');
  assert.equal(document.querySelectorAll('#scenario-grid .scenario-card').length, 4);
  assert.equal(document.querySelectorAll('[data-sc-load]').length, 8);

  /* 代理封标席：误交复演 → 预览被拦截、领牌回执可验、抽走旁证后审计报缺失 */
  window.ABApp.loadProxyIncident();
  session = window.ABApp.getSession();
  assert.equal(session.state.marketId, 'P-SCENARIO-01');
  const leak = session.state.events.find((e) => e.key === 'r1-misdelivery');
  assert.equal(leak.effect.accepted, false);
  assert.equal(leak.effect.rejectedAsPreview, true);
  assert.ok(!session.state.bids['r1-preview-leak'], '误交预览未进入正式报价集合');
  assert.equal(session.round('r1').result.adjudication.winnerBidId, 'r1-p1-pb');
  window.ABApp.showView('proxy');
  const proxyText = document.querySelector('#proxy-content').textContent;
  assert.ok(proxyText.includes('领牌人的密封回执'));
  assert.ok(proxyText.includes('abp1:'), '展示代理密封回执');
  assert.ok(proxyText.includes('归属可验'), '回执归属验证通过');
  assert.ok(document.querySelector('#proxy-audit-banner').textContent.includes('证据审计通过'));

  window.ABApp.stripEvidenceAndOpen();
  const stripped = window.ABApp.getStrippedSession();
  const audit = stripped.evidenceAudit();
  assert.equal(audit.ok, false);
  assert.ok(audit.findings.some((f) => f.code === 'seat-swap'), '审计指出缺少桌位交换旁证');
  const badBanner = document.querySelector('#proxy-audit-banner').textContent;
  assert.ok(badBanner.includes('seat-swap') && badBanner.includes('缺失依据'));
  assert.equal(window.ABApp.getSession().evidenceAudit().ok, true, '原会话证据未被破坏');

  /* 关掉编辑视窗再开成品：UI 视图状态与集市一起恢复，回到促成结果的材料处 */
  window.ABApp.showView('market');
  window.ABApp.setActiveRound('r2');
  const anyBid = Object.keys(window.ABApp.getSession().state.bids)[0];
  window.ABApp.state.selectedBidId = anyBid;
  window.ABApp.showView('proxy');
  const uiCacheRaw = window.localStorage.getItem('ab-action-bidding-ui-v1');
  const stateCacheRaw = window.localStorage.getItem('ab-action-bidding-v1');
  const uiCache = JSON.parse(uiCacheRaw);
  assert.equal(uiCache.activeView, 'proxy');
  assert.equal(uiCache.activeRoundId, 'r2');
  assert.equal(uiCache.selectedBidId, anyBid);

  /* 新浏览器实例拿到同一份本地存档（模拟关闭后重开） */
  const dom2 = loadDom();
  await waitFor(() => dom2.window.ABApp);
  dom2.window.localStorage.setItem('ab-action-bidding-v1', stateCacheRaw);
  dom2.window.localStorage.setItem('ab-action-bidding-ui-v1', uiCacheRaw);
  dom2.window.ABApp.state.booted = false;
  dom2.window.ABApp.boot();
  const app2 = dom2.window.ABApp;
  assert.equal(app2.state.activeView, 'proxy', '重开后回到代理封标席');
  assert.equal(app2.state.activeRoundId, 'r2', '重开后回到原轮次');
  assert.equal(app2.state.selectedBidId, anyBid, '重开后仍选中促成结果的那笔报价');
  assert.equal(app2.getSession().state.marketId, 'P-SCENARIO-01', '重开后集市材料一致');
  dom2.window.close();

  dom.window.close();
});

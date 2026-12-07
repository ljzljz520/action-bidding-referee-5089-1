/*
 * 真实 Chromium 端到端核对（可选工具）：
 *   npm run browser
 * 前置：npm install 后执行过 `npx playwright install chromium`
 * 容器/精简系统若缺系统库，可把解压出的库目录通过 AB_BROWSER_LIB_PATH 注入：
 *   AB_BROWSER_LIB_PATH=/path/to/libs npm run browser
 * 脚本会自行在 8123 端口启动静态服务器（若端口已有同源服务则复用），
 * 覆盖 HTTP 与 file:// 双入口、真实点击、合成 HTML5 拖放、完整 golden path、
 * 对比实验室、练习/小样视图、S3 载入与 localStorage；截图输出到
 * $AB_SHOT_DIR 或系统临时目录 ab-action-bidding-shots。
 */
'use strict';
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');

let chromium;
try { ({ chromium } = require('playwright')); }
catch (_) {
  console.error('未安装 playwright：先运行 npm install -D playwright，再 npx playwright install chromium');
  process.exit(3);
}

const root = path.join(__dirname, '..');
const PORT = Number(process.env.AB_PORT || 8123);
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const FILE_URL = 'file://' + path.join(root, 'index.html');
const SHOT_DIR = process.env.AB_SHOT_DIR || path.join(os.tmpdir(), 'ab-action-bidding-shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const libPath = process.env.AB_BROWSER_LIB_PATH || '';
const launchOpts = {
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  env: { ...process.env, ...(libPath ? { LD_LIBRARY_PATH: libPath + (process.env.LD_LIBRARY_PATH ? ':' + process.env.LD_LIBRARY_PATH : '') } : {}) }
};

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ::  ' + extra : ''}`);
}

function waitForHttp(url, timeoutMs = 8000) {
  const start = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode === 200); });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) resolve(false);
        else setTimeout(tick, 150);
      });
      req.setTimeout(1500, () => { req.destroy(); });
    };
    tick();
  });
}

async function withPage(browser, url, label, run) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e && e.stack || e)));
  await page.goto(url, { waitUntil: 'load' });
  /* 截图稳定性：关闭视图淡入动画（不影响任何逻辑断言） */
  await page.addStyleTag({ content: '.view{animation:none!important}' });
  await page.waitForFunction(() => !!(window.ABApp && window.ABEngine), null, { timeout: 15000 });
  await run(page, { consoleErrors, pageErrors });
  await page.close();
  return { consoleErrors, pageErrors };
}

(async () => {
  let server = null;
  const up = await waitForHttp(BASE);
  if (!up) {
    server = spawn('python3', ['-I', '-m', 'http.server', String(PORT), '--directory', root], { stdio: 'ignore' });
    if (!(await waitForHttp(BASE, 10000))) {
      console.error('静态服务器启动失败：请检查 python3 与端口 ' + PORT);
      process.exit(4);
    }
  }

  let browser;
  try {
    browser = await chromium.launch(launchOpts);
  } catch (err) {
    console.error('Chromium 启动失败（通常是缺系统库）。Debian 可执行：npx playwright install-deps chromium');
    console.error(String(err).split('\n').slice(0, 6).join('\n'));
    if (server) server.kill();
    process.exit(5);
  }

  /* ---------- HTTP 入口 + 完整 golden path ---------- */
  const httpReport = await withPage(browser, BASE, 'http', async (page) => {
    check('HTTP 入口挂载 ABApp/ABEngine', await page.evaluate(() => !!(window.ABApp && window.ABEngine)));
    check('初始 4 张玩家卡', await page.locator('#player-cards .player-card').count() === 4);
    check('筹码架 4 种面额', await page.locator('#chip-rack .chip').count() === 4);
    check('7 个图形视图页签', await page.locator('#main-tabs .tab').count() === 7);
    await page.screenshot({ path: path.join(SHOT_DIR, '01-market-initial.png'), fullPage: true });

    const dragAmount = await page.evaluate(() => {
      try {
        const chip = document.querySelector('#chip-rack .chip[data-value="20"]');
        const tray = document.querySelector('#chip-tray');
        const dt = new DataTransfer();
        chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
        tray.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
        tray.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        return document.querySelector('#bid-amount').textContent;
      } catch (err) { return 'ERR:' + err.message; }
    });
    check('HTML5 拖入 20 筹码（真实拖放事件链）', dragAmount === '20', 'amount=' + dragAmount);

    await page.locator('#chip-rack .chip[data-value="100"]').click();
    await page.locator('#chip-rack .chip[data-value="50"]').click();
    const amount = (await page.textContent('#bid-amount')).trim();
    check('点击筹码累加 20+100+50=170', amount === '170', 'amount=' + amount);

    await page.click('#btn-intent');
    const intentText = await page.textContent('#intent-card');
    check('揭示意图卡片显示组合与金额', intentText.includes('意图预览') && intentText.includes('170'));
    await page.screenshot({ path: path.join(SHOT_DIR, '02-intent.png'), fullPage: true });
    await page.click('#btn-intent');

    await page.click('#btn-seal');
    await page.waitForSelector('#lock-sequence .seq-row', { timeout: 5000 });
    const bidInfo = await page.evaluate(() => {
      const s = window.ABApp.getSession();
      const b = Object.values(s.state.bids)[0];
      return { count: Object.keys(s.state.bids).length, bidId: b.bidId, price: b.price, commitment: b.commitment, masked: document.querySelector('#lock-sequence').textContent.includes('•••• 已密封') };
    });
    check('密封生成 1 笔 @170 ab1 承诺且锁价原值遮蔽', bidInfo.count === 1 && bidInfo.price === 170 && bidInfo.commitment.startsWith('ab1:') && bidInfo.masked);

    await page.click('#btn-freeze');
    await page.waitForFunction(() => window.ABApp.getSession().round('r1').status === 'frozen', null, { timeout: 5000 });
    await page.click('#btn-reveal');
    await page.waitForFunction(() => window.ABApp.getSession().round('r1').status === 'revealed', null, { timeout: 5000 });
    const golden = await page.evaluate((expectedBid) => {
      const s = window.ABApp.getSession();
      const r = s.round('r1');
      return {
        winnerMatches: r.result.adjudication.winnerBidId === expectedBid,
        verifyAll: r.result.revealSequence.every((x) => x.verify === 'ok'),
        p1: s.player('P1').chips,
        verdict: document.querySelector('#verdict').textContent.includes('WINNER'),
        cons: document.querySelector('#conservation').textContent.includes('守恒核对通过'),
        revealOk: document.querySelector('#reveal-sequence').textContent.includes('验密通过')
      };
    }, bidInfo.bidId);
    check('唯一报价中标且验密全过', golden.winnerMatches && golden.verifyAll);
    check('揭标裁决/守恒/验密界面文本', golden.verdict && golden.cons && golden.revealOk);
    check('P1 消费 170 后钱包 330', golden.p1 === 330, 'P1=' + golden.p1);
    await page.screenshot({ path: path.join(SHOT_DIR, '03-revealed.png'), fullPage: true });

    await page.click('#main-tabs .tab[data-view="compare"]');
    await page.waitForFunction(() => document.querySelectorAll('#compare-result .compare-col').length === 2, null, { timeout: 8000 });
    const cmp2 = await page.evaluate(() => ({
      cols: document.querySelectorAll('#compare-result .compare-col').length,
      banner: document.querySelector('#compare-result .compare-verdict-banner').textContent.includes('中标者两版一致'),
      changed: document.querySelectorAll('.diff-table tr.changed').length
    }));
    check('对比实验室 cmp-s2 双栏 + 一致横幅 + ≥2 差异行', cmp2.cols === 2 && cmp2.banner && cmp2.changed >= 2, JSON.stringify(cmp2));
    await page.screenshot({ path: path.join(SHOT_DIR, '04-compare-s2.png'), fullPage: true });

    await page.selectOption('#compare-preset', 'cmp-s3');
    await page.click('#btn-run-compare');
    await page.waitForFunction(() => {
      const b = document.querySelector('#compare-result .compare-verdict-banner');
      return b && b.textContent.includes('中标者两版一致');
    }, null, { timeout: 5000 });
    const cmp3 = await page.evaluate(() => {
      window.ABApp.runCompare('cmp-s3');
      return { preset: window.ABApp.state.comparePresetId, cols: document.querySelectorAll('#compare-result .compare-col').length };
    });
    check('cmp-s3（撤回/揭晓同刻）可运行并排核对', cmp3.preset === 'cmp-s3' && cmp3.cols === 2);

    await page.click('#main-tabs .tab[data-view="practice"]');
    await page.waitForFunction(() => document.querySelector('#practice-content').textContent.includes('6/6 项一致'), null, { timeout: 5000 });
    const practice = await page.evaluate(() => ({
      banner: document.querySelector('#practice-content .verify-banner').textContent,
      steps: document.querySelectorAll('.derivation li').length
    }));
    check('练习参照 6/6 且 ≥6 步推导展示', practice.banner.includes('6/6') && practice.steps >= 6, 'steps=' + practice.steps);
    await page.screenshot({ path: path.join(SHOT_DIR, '05-practice.png'), fullPage: true });

    await page.click('#main-tabs .tab[data-view="sample"]');
    await page.waitForFunction(() => document.querySelector('#sample-content').textContent.includes('6/6'), null, { timeout: 5000 });
    const sample = await page.evaluate(() => ({
      has6: document.querySelector('#sample-content').textContent.includes('6/6'),
      noUndefined: !document.querySelector('#sample-content').textContent.includes('undefined'),
      source: document.querySelector('.provenance').textContent.includes('本地存档导出'),
      ann: document.querySelectorAll('.annot-table').length
    }));
    check('小样 6/6、来源字段无 undefined、4 张标注表', sample.has6 && sample.noUndefined && sample.source && sample.ann === 4, JSON.stringify(sample));
    await page.screenshot({ path: path.join(SHOT_DIR, '06-sample.png'), fullPage: true });

    await page.click('#main-tabs .tab[data-view="scenarios"]');
    await page.waitForSelector('#scenario-grid .scenario-card', { timeout: 5000 });
    const scCount = await page.locator('#scenario-grid .scenario-card').count();
    const loadBtns = await page.locator('[data-sc-load]').count();
    check('情景页 4 卡 + 8 个 A/B 载入按钮', scCount === 4 && loadBtns === 8, `cards=${scCount} buttons=${loadBtns}`);
    await page.click('[data-sc-load="S3"][data-variant="A-withdraw-then-reveal"]');
    await page.waitForFunction(() => window.ABApp.getSession().state.marketId === 'S3-WITHDRAW-REVEAL-SAME-INSTANT', null, { timeout: 5000 });
    const s3 = await page.evaluate(() => {
      const s = window.ABApp.getSession();
      const stored = localStorage.getItem('ab-action-bidding-v1') || '';
      return { p3: s.player('P3').chips, winner: s.round('r1').result.adjudication.winnerPlayerId, stored: stored.includes('S3-WITHDRAW-REVEAL-SAME-INSTANT') };
    });
    check('载入 S3 A：P2 中标、P3 保留 100、次序已存 localStorage', s3.winner === 'P2' && s3.p3 === 100 && s3.stored, JSON.stringify(s3));
    await page.screenshot({ path: path.join(SHOT_DIR, '07-s3-loaded.png'), fullPage: true });

    /* 代理封标席：误交复演 + 抽走换桌旁证后的缺失依据警示 */
    await page.evaluate(() => window.ABApp.loadProxyIncident());
    await page.click('#main-tabs .tab[data-view="proxy"]');
    await page.waitForFunction(() => document.querySelector('#proxy-audit-banner').textContent.includes('证据审计通过'), null, { timeout: 5000 });
    const proxy = await page.evaluate(() => {
      const s = window.ABApp.getSession();
      const leak = s.state.events.find((e) => e.key === 'r1-misdelivery');
      return {
        leakRejected: leak.effect.accepted === false && leak.effect.rejectedAsPreview === true,
        noLeakBid: !s.state.bids['r1-preview-leak'],
        winner: s.round('r1').result.adjudication.winnerBidId,
        receiptShown: document.querySelector('#proxy-content').textContent.includes('归属可验')
      };
    });
    check('误交预览被拦截且代理封标中标、回执归属可验', proxy.leakRejected && proxy.noLeakBid && proxy.winner === 'r1-p1-pb' && proxy.receiptShown, JSON.stringify(proxy));
    await page.screenshot({ path: path.join(SHOT_DIR, '08-proxy-incident.png'), fullPage: true });

    await page.click('#btn-strip-evidence');
    await page.waitForFunction(() => document.querySelector('#proxy-audit-banner').textContent.includes('seat-swap'), null, { timeout: 5000 });
    const stripped = await page.evaluate(() => {
      const audit = window.ABApp.getStrippedSession().evidenceAudit();
      return { missing: audit.findings.some((f) => f.code === 'seat-swap'), originalIntact: window.ABApp.getSession().evidenceAudit().ok };
    });
    check('副本抽走换桌旁证后 GUI 标出缺失依据，原会话完好', stripped.missing && stripped.originalIntact, JSON.stringify(stripped));
    await page.screenshot({ path: path.join(SHOT_DIR, '09-stripped-evidence.png'), fullPage: true });
  });

  check('HTTP 浏览器控制台无 error 消息', httpReport.consoleErrors.length === 0, httpReport.consoleErrors.slice(0, 3).join(' | '));
  check('HTTP 无未捕获页面异常', httpReport.pageErrors.length === 0, httpReport.pageErrors.slice(0, 2).join(' | '));

  /* ---------- file:// 双击入口 ---------- */
  const fileReport = await withPage(browser, FILE_URL, 'file', async (page) => {
    const fileOk = await page.evaluate(() => ({
      cards: document.querySelectorAll('#player-cards .player-card').length,
      tabs: document.querySelectorAll('#main-tabs .tab').length,
      scripts: [...document.scripts].map((s) => s.src).filter(Boolean).length
    }));
    check('file:// 双击入口直接启动（无服务器/无外链）', fileOk.cards === 4 && fileOk.tabs === 7 && fileOk.scripts === 6, JSON.stringify(fileOk));
    await page.screenshot({ path: path.join(SHOT_DIR, '08-file-protocol.png'), fullPage: true });
  });
  check('file:// 入口无页面异常', fileReport.pageErrors.length === 0, fileReport.pageErrors.slice(0, 2).join(' | '));

  await browser.close();
  if (server) server.kill();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n浏览器核对：${results.length - failed.length}/${results.length} 通过；截图目录 ${SHOT_DIR}`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error('浏览器脚本异常：', err);
  process.exit(2);
});

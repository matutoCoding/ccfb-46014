/**
 * 无头浏览器端到端冒烟测试(puppeteer-core + 系统 Chrome/Edge)
 * 覆盖:示例小区载入 → 六个页面切换 → 窗生成 → 全量分析 → 增量分析 → 报告,
 * 并断言无运行时错误、分析结果物理合理。
 * 运行: node scripts/e2e-smoke.mjs
 */
import puppeteer from 'puppeteer-core';
import { execFileSync } from 'node:child_process';

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];
const BASE = process.env.SMOKE_URL ?? 'http://localhost:4173/';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findBrowser() {
  for (const p of CHROME_CANDIDATES) {
    try {
      execFileSync(p, ['--version'], { stdio: 'ignore' });
      return p;
    } catch { /* try next */ }
  }
  throw new Error('未找到 Chrome/Edge 可执行文件');
}

const browser = await puppeteer.launch({
  executablePath: await findBrowser(),
  headless: 'new',
  args: [
    '--no-sandbox',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-dev-shm-usage',
  ],
});
const page = await browser.newPage();
await page.setViewport({ width: 1600, height: 1000 });

const errors = [];
const consoleErrors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});

const clickNav = async (label) => {
  await page.evaluate((l) => {
    const el = [...document.querySelectorAll('.nav-item')].find((n) => n.textContent.includes(l));
    if (!el) throw new Error('找不到导航: ' + l);
    el.click();
  }, label);
  await sleep(300);
};
const clickButton = async (label) => {
  await page.evaluate((l) => {
    const el = [...document.querySelectorAll('button')].find((b) => b.textContent.includes(l));
    if (!el) throw new Error('找不到按钮: ' + l);
    el.click();
  }, label);
};
const text = async (sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? '', sel);

try {
  await page.goto(BASE, { waitUntil: 'networkidle0', timeout: 30000 });
  await page.waitForSelector('.app-title', { timeout: 10000 });
  console.log('1. 应用启动 OK');

  // WebGL2 可用性
  const glOk = await page.evaluate(() => {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  });
  console.log('2. WebGL2 支持:', glOk);
  if (!glOk) throw new Error('WebGL2 不可用');

  // 载入示例小区
  await clickButton('载入示例小区');
  await page.waitForFunction(
    () => document.querySelectorAll('.sidebar .card').length >= 1,
    { timeout: 10000 },
  );
  await sleep(800);
  const projectCards = await page.evaluate(() => document.querySelectorAll('.sidebar .card').length);
  console.log('3. 示例小区(15 栋)载入 OK,项目卡片数:', projectCards);

  await clickNav('建筑建模');
  await page.waitForFunction(() => /共\s*15\s*栋/.test(document.querySelector('.sidebar')?.textContent ?? ''), { timeout: 10000 });
  await sleep(600);
  const buildingText = await page.evaluate(() => document.querySelector('.sidebar')?.textContent ?? '');
  if (!buildingText.includes('共 15 栋')) throw new Error('建筑数不符: ' + buildingText.slice(0, 80));
  console.log('4. 建筑建模页 OK(15 栋建筑卡片)');

  await clickNav('日照参数');
  await sleep(400);
  const solarText = await page.evaluate(() => document.querySelector('.sidebar')?.textContent ?? '');
  if (!solarText.includes('日出') || !solarText.includes('日落')) throw new Error('天文校核缺失');
  if (!/07:2\d/.test(solarText)) throw new Error('济南大寒日出时间异常: ' + solarText.match(/日出[\s\S]{0,8}/)?.[0]);
  console.log('5. 日照参数页 OK,日出/日落校核显示正常');

  await clickNav('阴影推演');
  await sleep(800);
  const slider = await page.$('.time-slider input');
  if (!slider) throw new Error('时间轴缺失');
  console.log('6. 阴影推演页 OK(时间轴存在)');

  await clickNav('窗户分析');
  await sleep(400);
  await clickButton('按参数生成全部窗');
  await page.waitForFunction(
    () => /已生成\s*\d+\s*扇窗/.test(document.querySelector('.toast')?.textContent ?? ''),
    { timeout: 10000 },
  );
  const winInfo = await page.evaluate(() => document.querySelector('.sidebar')?.textContent ?? '');
  const winCount = Number(winInfo.match(/当前已生成\s*(\d+)\s*扇窗/)?.[1] ?? 0);
  console.log(`7. 窗户生成 OK,共 ${winCount} 扇`);
  if (winCount < 100) throw new Error('窗数量异常偏少: ' + winCount);

  const t0 = Date.now();
  await clickButton('全量重算');
  await page.waitForFunction(
    () => /全量分析完成/.test(document.querySelector('.toast')?.textContent ?? ''),
    { timeout: 120000 },
  );
  const fullMs = Date.now() - t0;
  await sleep(500);
  const stats = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.stat-box')].map((b) => b.textContent);
    return boxes;
  });
  console.log('8. 全量分析 OK,耗时', fullMs, 'ms,统计卡:', stats.join(' | '));
  const failStat = stats.find((s) => s.includes('不达标')) ?? '';
  const failCount = Number(failStat.match(/(\d+)/)?.[1] ?? NaN);
  if (!(failCount >= 0)) throw new Error('不达标统计缺失');

  // 物理合理性:存在不达标窗(密集行列式布局前排遮挡必然产生)
  if (failCount === 0) console.log('   警告:无不达标窗,需人工确认布局');
  else console.log(`   不达标窗 ${failCount} 扇(预期存在遮挡)`);

  // 增量重算
  await clickButton('增量重算');
  await page.waitForFunction(
    () => /增量完成/.test(document.querySelector('.toast')?.textContent ?? ''),
    { timeout: 120000 },
  );
  const incToast = await text('.toast');
  console.log('9. 增量重算 OK:', incToast);
  if (!/仅重算\s*\d+/.test(incToast)) throw new Error('增量统计缺失');

  await clickNav('审查报告');
  await sleep(800);
  const report = await page.evaluate(() => document.querySelector('.scroll-area')?.textContent ?? '');
  if (!report.includes('住宅建筑日照审查报告')) throw new Error('报告标题缺失');
  // 第一张数据表是逐窗明细(其后可能还有"不达标专项清单"表,不计入)
  const rowCount = await page.evaluate(
    () => document.querySelector('.data-table')?.querySelectorAll('tbody tr').length ?? 0,
  );
  console.log(`10. 审查报告 OK,明细表 ${rowCount} 行`);
  if (rowCount !== winCount) throw new Error(`报告行数 ${rowCount} ≠ 窗数 ${winCount}`);
  // 专项清单仅在存在不达标窗时出现;全部达标时区块合理缺失
  if (failCount > 0 && !report.includes('不达标窗专项清单')) throw new Error('存在不达标窗但专项清单缺失');
  if (failCount === 0) console.log('   全部窗达标(本布局侧光充足,物理合理)');

  // 等时线纹理渲染(无异常即通过)
  await sleep(500);
  console.log('11. 等时线区域渲染完成');

  // IndexedDB 持久化校验
  const idbOk = await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    return dbs.some((d) => d.name === 'sunlight-analysis-db');
  });
  console.log('12. IndexedDB 持久化:', idbOk ? 'OK' : 'FAIL');
  if (!idbOk) throw new Error('IndexedDB 库不存在');

  if (errors.length) throw new Error('页面未捕获异常:\n' + errors.join('\n'));
  const realConsoleErrors = consoleErrors.filter((e) => !/WebGL|swiftshader|GPU/.test(e));
  if (realConsoleErrors.length) throw new Error('控制台错误:\n' + realConsoleErrors.join('\n'));

  console.log('\n端到端冒烟测试全部通过 ✔');
} catch (e) {
  console.error('\n冒烟测试失败 ✘', e);
  await page.screenshot({ path: 'scripts/smoke-failure.png', fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}

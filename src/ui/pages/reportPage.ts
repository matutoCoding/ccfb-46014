/** 审查报告页：逐户日照时长、达标统计、场地等时线、打印与 JSON 导出 */
import { h } from '../dom';
import { toast } from '../dom';
import { store } from '../../state/store';
import { runAnalysis } from '../../analysis/engine';
import { minutesToHHMM } from '../../util/misc';
import type { GridPoint } from '../../model/types';

const ISO_COLORS = ['#1e3a8a', '#2563eb', '#38bdf8', '#34d399', '#a3e635', '#fde047', '#fb923c', '#dc2626'];

export function renderReportPage(): HTMLElement {
  const s = store.getState();
  if (!s.project) return h('div', { class: 'empty' }, h('div', { class: 'big' }, '📋'), '请先打开项目');

  const root = h('div', {});
  const r = s.latestResult;

  const actions = h('div', { class: 'card' },
    h('h2', {}, '审查报告'),
    h('div', { class: 'row' },
      h('button', { onclick: () => computeWithGrid(false) }, '生成审查报告'),
      h('button', { class: 'ghost', onclick: () => computeWithGrid(true) }, '含场地等时线网格（较慢）'),
      h('button', { class: 'ghost', onclick: exportJson }, '导出 JSON'),
      h('button', { class: 'ghost', onclick: () => window.print() }, '打印 / 另存 PDF'),
    ),
  );
  root.append(actions);

  if (!r) {
    root.append(h('div', { class: 'empty' }, '尚未运行分析，请先在「窗户分析」页计算或点击上方按钮生成报告'));
    return root;
  }
  const result = r;

  const all = r.buildings.flatMap((b) => b.windows);
  const failing = all.filter((w) => !w.compliant);
  const rate = all.length ? ((all.length - failing.length) / all.length) * 100 : 0;

  root.append(
    h('div', { class: 'stat-cards' },
      stat(all.length, '总户数(窗)'),
      stat(all.length - failing.length, '达标户数', 'ok'),
      stat(failing.length, '不达标户数', failing.length ? 'bad' : 'ok'),
      stat(parseFloat(rate.toFixed(1)), '达标率(%)', rate >= 95 ? 'ok' : 'bad'),
    ),
  );

  // 报告头信息
  root.append(h('div', { class: 'card' },
    h('h2', {}, '报告概要'),
    h('table', {}, h('tbody', {},
      infoRow('项目名称', s.project.name),
      infoRow('地理坐标', `${s.project.latitude.toFixed(4)}°N, ${s.project.longitude.toFixed(4)}°E（UTC${s.project.utcOffset >= 0 ? '+' : ''}${s.project.utcOffset}）`),
      infoRow('分析日期', `${r.date.year} 年 ${r.date.month} 月 ${r.date.day} 日（${presetName(r.settings.preset)}）`),
      infoRow('时间窗口', `${minutesToHHMM(r.settings.startHour * 60)} – ${minutesToHHMM(r.settings.endHour * 60)}，采样 ${r.settings.intervalMinutes} 分钟`),
      infoRow('判定标准', `大寒日满窗日照 ≥ ${r.settings.thresholdMinutes} 分钟`),
      infoRow('计算耗时', `${Math.round(r.durationMs)} ms`),
      r.incremental ? infoRow('增量重算', `重算 ${r.incremental.recomputedWindows} 扇，跳过 ${r.incremental.skippedWindows} 扇`) : infoRow('计算模式', '全量'),
    )),
  ));

  // 逐户表（按建筑分组）
  const nameOf = new Map(s.buildings.map((b) => [b.id, b.name]));
  for (const br of r.buildings) {
    root.append(h('div', { class: 'card' },
      h('h2', {}, `${nameOf.get(br.buildingId) ?? br.buildingId}（${br.compliantCount}/${br.windowCount} 达标）`),
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', {}, '房号'), h('th', { class: 'num' }, '楼层'), h('th', {}, '朝向'),
          h('th', { class: 'num' }, '满窗时长'), h('th', { class: 'num' }, '分钟'), h('th', {}, '结论'), h('th', {}, '日照时段'),
        )),
        h('tbody', {}, ...br.windows.map((w) =>
          h('tr', {},
            h('td', {}, w.roomLabel),
            h('td', { class: 'num' }, `${w.floor}`),
            h('td', {}, h('span', { class: 'tag info' }, w.orientation)),
            h('td', { class: `num ${w.compliant ? 'ok-text' : 'bad-text'}` }, minutesToHHMM(w.totalMinutes)),
            h('td', { class: `num ${w.compliant ? 'ok-text' : 'bad-text'}` }, String(Math.round(w.totalMinutes))),
            h('td', {}, w.compliant ? h('span', { class: 'tag ok' }, '达标') : h('span', { class: 'tag bad' }, '不达标')),
            h('td', { class: 'muted' }, w.intervals.map((i) => `${minutesToHHMM(i.startMinute)}-${minutesToHHMM(i.endMinute)}`).join('，') || '无日照'),
          ),
        )),
      ),
    ));
  }

  // 等时线
  if (r.siteGrid) root.append(isolineCard(r.siteGrid.points, r.siteGrid.cellSize));

  return root;

  async function computeWithGrid(withGrid: boolean) {
    const st = store.getState();
    if (st.windows.length === 0) return toast('请先在窗户分析页布窗');
    const xs = st.buildings.flatMap((b) => b.footprint.map((p) => p.x));
    const ys = st.buildings.flatMap((b) => b.footprint.map((p) => p.y));
    const pad = 15;
    const result = runAnalysis({
      latitude: st.project!.latitude, longitude: st.project!.longitude, utcOffset: st.project!.utcOffset,
      buildings: st.buildings, windows: st.windows, settings: st.settings,
      ...(withGrid ? {
        siteGrid: {
          minX: Math.min(...xs) - pad, maxX: Math.max(...xs) + pad,
          minY: Math.min(...ys) - pad, maxY: Math.max(...ys) + pad,
          cellSize: 4,
        },
      } : {}),
    });
    await store.saveResult(result);
    toast(withGrid ? '已生成含等时线的审查报告' : '审查报告已生成');
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(store.getState().latestResult, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `日照审查报告-${result.date.year}${result.date.month}${result.date.day}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}

function isolineCard(points: GridPoint[], cell: number): HTMLElement {
  const canvas = h('canvas', { width: '720', height: '420', style: 'background:#f8fafc;border:1px solid var(--line);border-radius:8px' }) as HTMLCanvasElement;
  const minX = Math.min(...points.map((p) => p.x));
  const maxX = Math.max(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const maxY = Math.max(...points.map((p) => p.y));
  const sx = (canvas.width - 40) / (maxX - minX || 1);
  const sy = (canvas.height - 40) / (maxY - minY || 1);
  const sc = Math.min(sx, sy);
  const ctx = canvas.getContext('2d')!;

  const colorFor = (mins: number) => {
    // 0 红（全天无日照）→ 蓝绿（充足），8 档
    const idx = Math.min(ISO_COLORS.length - 1, Math.floor(mins / 60));
    return ISO_COLORS[ISO_COLORS.length - 1 - idx];
  };
  for (const p of points) {
    const x = 20 + (p.x - minX) * sc;
    const y = canvas.height - 20 - (p.y - minY) * sc;
    ctx.fillStyle = colorFor(p.minutes);
    ctx.globalAlpha = 0.85;
    ctx.fillRect(x - (sc * cell) / 2, y - (sc * cell) / 2, Math.ceil(sc * cell), Math.ceil(sc * cell));
  }
  ctx.globalAlpha = 1;

  const zero = points.filter((p) => p.minutes <= 0).length;
  const legend = h('div', { class: 'legend', style: 'margin-top:10px' },
    ...['0h', '1h', '2h', '3h', '4h', '5h', '6h', '7h+'].map((t, i) =>
      h('span', { style: `background:${ISO_COLORS[ISO_COLORS.length - 1 - i]}` }, t)),
  );
  return h('div', { class: 'card' },
    h('h2', {}, `场地日照等时线（红色为全天照不到的空地，共 ${zero} 个网格点）`),
    canvas, legend,
  );
}

function stat(v: number, label: string, cls = '') {
  return h('div', { class: `stat ${cls}` }, h('div', { class: 'v' }, String(v)), h('div', { class: 'l' }, label));
}
function infoRow(k: string, v: string) {
  return h('tr', {}, h('td', { style: 'width:200px;color:var(--ink-soft)' }, k), h('td', {}, v));
}
function presetName(p: string) {
  return p === 'majorCold' ? '大寒日' : p === 'winterSolstice' ? '冬至日' : '自定义日期';
}

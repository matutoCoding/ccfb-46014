/** 窗户分析页：自动布窗、运行/增量分析、不达标窗标红、逐窗时长与连续时段 */
import { h } from '../dom';
import { toast } from '../dom';
import { store } from '../../state/store';
import { runAnalysis } from '../../analysis/engine';
import { generateWindowsOnWall } from '../../geometry/window';
import { minutesToHHMM } from '../../util/misc';
import type { Building, WindowSpec } from '../../model/types';

export function renderWindowPage(): HTMLElement {
  const s = store.getState();
  if (!s.project) return h('div', { class: 'empty' }, h('div', { class: 'big' }, '🪟'), '请先打开项目');

  const root = h('div', {});

  // ---- 布窗与分析控制 ----
  const perFloor = h('input', { value: '3' }) as HTMLInputElement;
  perFloor.type = 'number';
  perFloor.min = '1';
  const ctrl = h('div', { class: 'card' },
    h('h2', {}, '窗户布置与满窗日照分析'),
    h('div', { class: 'row' },
      h('div', { class: 'field', style: 'max-width:220px' }, h('label', {}, '每面墙每层窗数'), perFloor),
      h('button', { onclick: () => autoPlaceWindows(parseInt(perFloor.value, 10) || 3) }, '为所有住宅自动布窗（南北墙）'),
      h('button', {
        class: 'ghost',
        onclick: () => runFull(false),
      }, '全量分析'),
      h('button', {
        class: 'ghost',
        onclick: () => runFull(true),
      }, '模拟改楼高后增量重算'),
      h('span', { class: 'muted', id: 'w-status' }, `当前 ${s.windows.length} 扇窗`),
    ),
  );
  root.append(ctrl);

  // ---- 统计卡片 ----
  const statsHost = h('div', { id: 'w-stats' });
  root.append(statsHost);

  // ---- 结果表 ----
  const tableHost = h('div', { class: 'card' }, h('h2', {}, '逐窗满窗日照时长（不达标标红）'), h('div', { id: 'w-table' }, h('div', { class: 'muted' }, '尚未运行分析')));
  root.append(tableHost);

  if (s.latestResult) renderResult();

  function autoPlaceWindows(n: number) {
    const st = store.getState();
    const all: WindowSpec[] = [];
    for (const b of st.buildings) {
      if (b.usage !== 'residential') continue;
      const fp = b.footprint;
      const minY = Math.min(...fp.map((p) => p.y));
      const maxY = Math.max(...fp.map((p) => p.y));
      const minX = Math.min(...fp.map((p) => p.x));
      const maxX = Math.max(...fp.map((p) => p.x));
      const common = {
        projectId: st.project!.id,
        floors: b.floors, floorHeight: b.floorHeight,
        windowsPerFloor: n, windowWidth: 1.8, windowHeight: 1.5, sillAboveFloor: 0.9,
      };
      all.push(...generateWindowsOnWall({
        ...common, buildingId: b.id,
        wallStart: { x: minX, y: minY }, wallEnd: { x: maxX, y: minY },
        roomPrefix: `${b.name}-南`, idPrefix: `${b.id}-S`,
      }));
      all.push(...generateWindowsOnWall({
        ...common, buildingId: b.id,
        wallStart: { x: maxX, y: maxY }, wallEnd: { x: minX, y: maxY },
        roomPrefix: `${b.name}-北`, idPrefix: `${b.id}-N`,
      }));
    }
    store.replaceWindows(all).then(() => {
      document.getElementById('w-status')!.textContent = `当前 ${all.length} 扇窗`;
      toast(`已为住宅布置 ${all.length} 扇窗`);
    });
  }

  async function runFull(incremental: boolean) {
    const st = store.getState();
    if (st.windows.length === 0) return toast('请先布置窗户');
    const status = document.getElementById('w-status')!;
    status.textContent = '分析中…';

    // 增量演示：临时把第一栋住宅加高 4 层
    let buildings = st.buildings;
    let changedId: string | undefined;
    let previous = st.latestResult ?? undefined;
    if (incremental) {
      const target = st.buildings.find((b) => b.usage === 'residential');
      if (!target) return toast('没有可修改的住宅楼');
      changedId = target.id;
      buildings = st.buildings.map((b) => (b.id === target.id ? { ...b, floors: b.floors + 4 } : b));
      if (!previous) {
        // 先跑一次全量作为增量基线
        previous = runAnalysis({
          latitude: st.project!.latitude, longitude: st.project!.longitude, utcOffset: st.project!.utcOffset,
          buildings: st.buildings, windows: st.windows, settings: st.settings,
        });
      }
      toast(`将「${target.name}」加高 4 层，仅重算受影响窗…`);
    }

    await new Promise((r) => setTimeout(r, 30)); // 让 UI 刷新
    const t0 = performance.now();
    const result = runAnalysis(
      {
        latitude: st.project!.latitude, longitude: st.project!.longitude, utcOffset: st.project!.utcOffset,
        buildings, windows: st.windows, settings: st.settings,
      },
      changedId ? { changedBuildingId: changedId, previousResult: previous } : {},
    );
    await store.saveResult(result);
    status.textContent = `分析完成，耗时 ${(performance.now() - t0).toFixed(0)} ms` +
      (result.incremental ? `（增量：重算 ${result.incremental.recomputedWindows} / 跳过 ${result.incremental.skippedWindows}）` : '');
    renderResult();
  }

  function renderResult() {
    const st = store.getState();
    const r = st.latestResult;
    if (!r) return;
    const all = r.buildings.flatMap((b) => b.windows);
    const failing = all.filter((w) => !w.compliant);
    const totalMin = all.reduce((a, w) => a + w.totalMinutes, 0);

    document.getElementById('w-stats')!.replaceChildren(
      h('div', { class: 'stat-cards' },
        stat(all.length, '窗户总数', ''),
        stat(all.length - failing.length, '达标窗', 'ok'),
        stat(failing.length, '不达标窗', failing.length ? 'bad' : 'ok'),
        stat(Math.round(totalMin / Math.max(1, all.length)), '平均时长(分)', ''),
      ),
    );

    const nameOf = new Map(st.buildings.map((b) => [b.id, b.name]));
    const rows = all.map((w) =>
      h('tr', {},
        h('td', {}, nameOf.get(w.buildingId) ?? w.buildingId),
        h('td', {}, w.roomLabel),
        h('td', { class: 'num' }, `${w.floor} 层`),
        h('td', {}, h('span', { class: 'tag info' }, w.orientation)),
        h('td', { class: `num ${w.compliant ? 'ok-text' : 'bad-text'}` }, minutesToHHMM(w.totalMinutes)),
        h('td', { class: 'num' }, `${Math.round(w.totalMinutes)} 分`),
        h('td', {}, w.compliant ? h('span', { class: 'tag ok' }, '达标') : h('span', { class: 'tag bad' }, '不达标')),
        h('td', { class: 'muted' }, w.intervals.map((i) => `${minutesToHHMM(i.startMinute)}-${minutesToHHMM(i.endMinute)}`).join('，') || '—'),
      ),
    );
    document.getElementById('w-table')!.replaceChildren(
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', {}, '建筑'), h('th', {}, '房号'), h('th', { class: 'num' }, '楼层'), h('th', {}, '朝向'),
          h('th', { class: 'num' }, '满窗时长'), h('th', { class: 'num' }, '分钟'), h('th', {}, '结论'), h('th', {}, '日照时段'),
        )),
        h('tbody', {}, ...rows),
      ),
    );
  }

  return root;
}

function stat(v: number, label: string, cls: string) {
  return h('div', { class: `stat ${cls}` }, h('div', { class: 'v' }, String(v)), h('div', { class: 'l' }, label));
}

// 类型仅用于文档化
export type { Building };

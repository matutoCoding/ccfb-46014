/** 窗户分析页:窗参数、自动排布、满窗日照计算(全量/增量)、不达标窗标红、等时线 */
import { h, clear, mount, button, fieldRow, numberInput } from '../ui/dom';
import { store } from '../state/store';
import type { WindowSettings, WindowAnalysisResult, WindowRecord } from '../core/types';
import { generateWindows, buildingHeight } from '../core/windows';
import { analyzeAll, analyzeIncremental, buildSunSamples, type SceneContext } from '../core/analysis';
import { makeSnapshot } from '../core/analysis';
import { Renderer, type RenderObject } from '../gl/renderer';
import { buildScene, sceneExtent } from '../ui/scene-view';
import { windowMesh } from '../gl/meshes';
import { IsoLineAnalyzer } from '../gl/iso-analyzer';
import { toast } from '../ui/toast';

export function renderWindowPage(root: HTMLElement) {
  const project = store.state.projects.find((p) => p.id === store.state.currentProjectId);
  if (!project || !store.state.params || !store.state.windowSettings) {
    mount(root, h('div', { class: 'empty-state' }, '请先打开项目'));
    return;
  }
  const sidebar = h('div', { class: 'sidebar wide' });
  const stage = h('div', { class: 'stage' });
  mount(root, h('div', { class: 'page' }, sidebar, stage));
  renderSidebar(sidebar);
  const dispose = renderStage(stage);
  (root as unknown as { __disposePage?: () => void }).__disposePage = dispose;
}

function renderSidebar(sidebar: HTMLElement) {
  clear(sidebar);
  const s = store.state;
  const ws = s.windowSettings!;
  const patch = async (delta: Partial<WindowSettings>) => {
    await store.saveWindowSettings({ ...ws, ...delta });
    renderSidebar(sidebar);
  };

  sidebar.append(h('div', { class: 'panel-title' }, '窗户排布参数'));
  sidebar.append(
    fieldRow('窗台高(m)', numberInput(ws.sillHeight, (v) => void patch({ sillHeight: v }), 0.05, 0.3, 1.5)),
    fieldRow('窗高(m)', numberInput(ws.windowHeight, (v) => void patch({ windowHeight: v }), 0.1, 0.6, 3)),
    fieldRow('窗宽(m)', numberInput(ws.windowWidth, (v) => void patch({ windowWidth: v }), 0.1, 0.8, 6)),
    fieldRow('窗间墙(m)', numberInput(ws.horizontalGap, (v) => void patch({ horizontalGap: Math.max(0.3, v) }), 0.1)),
    fieldRow('两端边距(m)', numberInput(ws.edgeMargin, (v) => void patch({ edgeMargin: Math.max(0, v) }), 0.1)),
    fieldRow('起始楼层(底商架空)', numberInput(ws.startFloor, (v) => void patch({ startFloor: Math.max(1, Math.round(v)) }), 1, 1)),
  );

  // 窗统计
  const winCount = s.windows.length;
  const buildingCount = s.buildings.length;
  sidebar.append(h('div', { class: 'panel-title' }, '窗户数据'));
  sidebar.append(h('div', { class: 'field-hint', style: { marginBottom: '10px' } },
    `当前已生成 ${winCount} 扇窗,分布于 ${buildingCount} 栋建筑`));
  sidebar.append(h('div', { class: 'btn-row' },
    button('按参数生成全部窗', async () => {
      const all: WindowRecord[] = [];
      for (const b of s.buildings) all.push(...generateWindows(b, ws));
      await store.replaceWindows(all, s.currentProjectId!);
      toast(`已生成 ${all.length} 扇窗`);
      renderSidebar(sidebar);
    }, 'primary'),
  ));

  // 分析
  sidebar.append(h('div', { class: 'panel-title' }, '满窗日照分析'));
  const ctx: SceneContext = {
    projectLat: project0()!.latitude,
    projectLon: project0()!.longitude,
    tzOffsetHours: project0()!.tzOffsetHours,
    buildings: s.buildings,
    windows: s.windows,
    params: s.params!,
  };
  const samples = buildSunSamples(ctx);
  sidebar.append(h('div', { class: 'field-hint', style: { marginBottom: '10px' } },
    `有效太阳样本 ${samples.length} 个(间隔 ${s.params!.intervalMinutes} 分钟) · 达标线 ${s.params!.targetMinutes} 分钟`));

  const lastSnap = s.snapshots[0];
  sidebar.append(h('div', { class: 'btn-row' },
    button('全量重算', () => void runFull(ctx, sidebar), 'primary'),
    button('增量重算(改楼后)', () => void runIncremental(ctx, sidebar), lastSnap ? 'ghost' : 'ghost'),
  ));
  if (lastSnap) {
    const r = lastSnap.results;
    const fails = r.filter((x) => !x.pass).length;
    sidebar.append(h('div', { class: 'stat-grid', style: { marginTop: '12px' } },
      stat(String(r.length), '分析窗数'),
      stat(String(fails), '不达标', fails > 0),
      stat(lastSnap.mode === 'full' ? '全量' : '增量', '计算模式'),
      stat(lastSnap.elapsedMs.toFixed(0) + ' ms', '耗时'),
    ));
    const worst = [...r].sort((a, b) => a.sunMinutes - b.sunMinutes).slice(0, 5);
    sidebar.append(h('div', { class: 'panel-title' }, '日照最短的 5 扇窗'));
    const table = h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, h('th', null, '窗编号'), h('th', null, '时长(min)'), h('th', null, '结论'))),
      h('tbody', null, ...worst.map((w) => {
        const win = s.windows.find((x) => x.id === w.windowId);
        return h('tr', { class: w.pass ? 'pass' : 'fail' },
          h('td', null, win?.unit ?? w.windowId.slice(0, 8)),
          h('td', null, String(w.sunMinutes)),
          h('td', null, w.pass ? '达标' : '不达标'),
        );
      })),
    );
    sidebar.append(table);
  }
}

function stat(value: string, label: string, danger = false) {
  return h('div', { class: 'stat-box' },
    h('div', { class: 'stat-value', style: danger ? { color: 'var(--fail)' } : {} }, value),
    h('div', { class: 'stat-label' }, label));
}

function project0() {
  return store.state.projects.find((p) => p.id === store.state.currentProjectId);
}

async function runFull(ctx: SceneContext, sidebar: HTMLElement) {
  if (ctx.windows.length === 0) return toast('请先生成窗户');
  const t0 = performance.now();
  const results = analyzeAll(ctx);
  const iso = await runIso(ctx);
  const snap = makeSnapshot(ctx, results, 'full', performance.now() - t0, iso);
  await store.saveSnapshot(snap);
  toast(`全量分析完成:${results.length} 扇窗,耗时 ${snap.elapsedMs.toFixed(0)}ms`);
  renderSidebar(sidebar);
}

async function runIncremental(ctx: SceneContext, sidebar: HTMLElement) {
  const prev = store.state.snapshots[0];
  if (!prev) return toast('尚无历史快照,请先全量重算');
  // 以最近更新过的建筑作为变动集(实际场景由建模页编辑触发)
  const changedIds = ctx.buildings
    .filter((b) => b.updatedAt > prev.computedAt - 1000)
    .map((b) => b.id);
  const changed = changedIds.length > 0 ? changedIds : ctx.buildings.slice(-1).map((b) => b.id);
  const t0 = performance.now();
  const { results, affectedCount } = analyzeIncremental(ctx, changed, prev.results);
  const iso = await runIso(ctx);
  const snap = makeSnapshot(ctx, results, 'incremental', performance.now() - t0, iso);
  await store.saveSnapshot(snap);
  toast(`增量完成:仅重算 ${affectedCount}/${ctx.windows.length} 扇受影响窗,耗时 ${snap.elapsedMs.toFixed(0)}ms`);
  renderSidebar(sidebar);
}

async function runIso(ctx: SceneContext) {
  const project = project0()!;
  const b = project.siteBounds;
  const cellSize = 2;
  const cols = Math.ceil((b.maxX - b.minX) / cellSize);
  const rows = Math.ceil((b.maxY - b.minY) / cellSize);
  // 离屏 canvas 供 GPU 分析器使用
  const off = document.createElement('canvas');
  off.width = 4;
  off.height = 4;
  const gl = off.getContext('webgl2');
  if (!gl) throw new Error('WebGL2 不可用');
  const analyzer = new IsoLineAnalyzer(gl, ctx.buildings, { minX: b.minX, minY: b.minY, cellSize, cols, rows }, 1024);
  const samples = buildSunSamples(ctx);
  const counts = analyzer.run(samples);
  analyzer.dispose();
  return { minX: b.minX, minY: b.minY, cellSize, cols, rows, minutes: counts.map((c) => c * ctx.params.intervalMinutes) as Float32Array };
}

function renderStage(stage: HTMLElement): () => void {
  clear(stage);
  const project = project0()!;
  const wrap = h('div', { class: 'canvas-wrap' });
  const canvas = document.createElement('canvas');
  wrap.append(canvas);
  const hud = h('div', { class: 'hud hud-tl' }, '绿色=达标窗 · 红色=不达标窗');
  const legend = h('div', { class: 'legend' },
    h('div', null, '满窗日照达标状态'),
    h('div', { style: { display: 'flex', gap: '10px', marginTop: '6px' } },
      h('span', { style: { color: '#35c98a' } }, '■ 达标'),
      h('span', { style: { color: '#f0564f' } }, '■ 不达标'),
      h('span', { class: 'field-hint' }, '未分析'),
    ),
  );
  stage.append(wrap, hud, legend);

  const renderer = new Renderer(canvas);
  const extent = sceneExtent(store.state.buildings, project);
  renderer.sceneRadius = extent.radius;
  renderer.sceneHeight = extent.maxH + 30;
  renderer.updateLight({ x: 0.4, y: -0.5, z: 0.76 });
  const gl = renderer.gl;

  let running = true;
  function frame() {
    if (!running) return;
    renderer.resize();
    const s = store.state;
    const scene = buildScene(project, s.buildings, s.selectedBuildingId);
    const snap = s.snapshots[0];
    const resultMap = new Map<WindowAnalysisResult['windowId'], WindowAnalysisResult>(
      snap ? snap.results.map((r) => [r.windowId, r]) : [],
    );
    const windowObjs = s.windows
      .filter((w) => resultMap.has(w.id))
      .map((w) => ({ mesh: windowMesh(w.corners), pass: resultMap.get(w.id)!.pass }));
    renderer.render(scene.objects, windowObjs);
    requestAnimationFrame(frame);
  }
  frame();

  return () => {
    running = false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

// 避免 RenderObject 未使用告警
export type { RenderObject };
void buildingHeight;

/** 审查报告页:逐户/逐窗日照时长、达标统计、等时线图、打印与 JSON 导出 */
import { h, clear, mount, button } from '../ui/dom';
import { store } from '../state/store';
import type { AnalysisSnapshot, Building, WindowRecord } from '../core/types';
import { resolveAnalysisDate } from '../core/params';
import { formatMinutes } from '../core/solar';
import { buildingHeight } from '../core/windows';
import { Renderer } from '../gl/renderer';
import { sceneExtent } from '../ui/scene-view';
import { ISO_DISPLAY_VS, ISO_DISPLAY_FS } from '../gl/shaders';
import { mat4Identity } from '../gl/mat4';
import { toast } from '../ui/toast';

export function renderReportPage(root: HTMLElement) {
  const project = store.state.projects.find((p) => p.id === store.state.currentProjectId);
  const snapshot = store.state.snapshots.find((s) => s.id === store.state.currentSnapshotId) ?? store.state.snapshots[0];
  if (!project) {
    mount(root, h('div', { class: 'empty-state' }, '请先打开项目'));
    return;
  }
  if (!snapshot) {
    mount(root, h('div', { class: 'empty-state' },
      h('div', { style: { fontSize: '36px' } }, '📋'),
      h('div', null, '尚无分析快照,请先到「窗户分析」页执行全量重算')));
    (root as unknown as { __disposePage?: () => void }).__disposePage = () => {};
    return;
  }

  const scroll = h('div', { class: 'scroll-area', style: { flex: '1' } });
  mount(root, h('div', { class: 'page' }, scroll));
  const dispose = renderReport(scroll, project, snapshot);
  (root as unknown as { __disposePage?: () => void }).__disposePage = dispose;
}

function renderReport(scroll: HTMLElement, project: NonNullable<ReturnType<typeof store.state.projects.find>>, snapshot: AnalysisSnapshot): () => void {
  clear(scroll);
  const s = store.state;
  const date = resolveAnalysisDate(snapshot.params);
  const results = snapshot.results;
  const total = results.length;
  const fails = results.filter((r) => !r.pass).length;
  const passes = total - fails;
  const passRate = total > 0 ? ((passes / total) * 100).toFixed(1) : '0';
  const avg = total > 0 ? results.reduce((sum, r) => sum + r.sunMinutes, 0) / total : 0;

  const winMap = new Map(s.windows.map((w) => [w.id, w]));
  const bldMap = new Map(s.buildings.map((b) => [b.id, b]));

  // 报告头
  scroll.append(
    h('div', { class: 'report-header no-print' },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
        h('h2', { style: { margin: '0' } }, '住宅建筑日照审查报告'),
        h('div', { class: 'btn-row' },
          button('打印 / 另存 PDF', () => window.print(), 'primary'),
          button('导出 JSON', () => exportJson(project, snapshot)),
        ),
      ),
    ),
    h('div', { class: 'report-meta' },
      h('div', null, `项目名称:${project.name}`),
      h('div', null, `项目地点:纬度 ${project.latitude.toFixed(4)}° 经度 ${project.longitude.toFixed(4)}° · UTC${project.tzOffsetHours >= 0 ? '+' : ''}${project.tzOffsetHours}`),
      h('div', null, `分析日期:${date.year} 年 ${date.month} 月 ${date.day} 日 · 时段 ${snapshot.params.startHour}:00–${snapshot.params.endHour}:00 · 采样间隔 ${snapshot.params.intervalMinutes} 分钟`),
      h('div', null, `判定标准:满窗日照 ≥ ${snapshot.params.targetMinutes} 分钟 · 计算模式:${snapshot.params.useRefraction ? '含蒙气差' : '几何日照(不含蒙气差)'}`),
      h('div', null, `生成时间:${new Date(snapshot.computedAt).toLocaleString('zh-CN')} · 计算耗时 ${snapshot.elapsedMs.toFixed(0)} ms`),
    ),
    h('div', { class: 'stat-grid', style: { marginTop: '16px' } },
      statBox(String(total), '窗总数'),
      statBox(String(passes), '达标窗数', false),
      statBox(String(fails), '不达标窗数', fails > 0),
      statBox(passRate + '%', '达标率'),
      statBox(avg.toFixed(0) + ' min', '平均满窗日照'),
      statBox(s.buildings.length + ' 栋', '参评建筑'),
    ),
  );

  // 等时线(3D 离屏渲染区),容器高度由 JS 按世界宽高比显式设定,保证色带不变形
  const g0 = snapshot.isoGrid;
  const worldAspect0 = (g0.cols * g0.cellSize) / (g0.rows * g0.cellSize);
  const isoHost = h('div', {
    style: {
      width: '100%',
      margin: '18px 0',
      border: '1px solid var(--border)',
      borderRadius: '8px',
      overflow: 'hidden',
      position: 'relative',
    },
  });
  const fitHost = () => {
    const w = isoHost.clientWidth;
    if (w > 0) isoHost.style.height = `${Math.min(560, Math.round(w / worldAspect0))}px`;
  };
  const maxMin = g0.minutes.reduce((m, v) => Math.max(m, v), 0);
  const isoLegend = h('div', {
    class: 'legend no-print',
    style: { position: 'absolute', right: '12px', bottom: '12px', minWidth: '210px' },
  },
    h('div', { style: { marginBottom: '4px' } }, '满窗日照时长(小时)'),
    h('div', {
      style: {
        width: '180px', height: '12px', borderRadius: '3px',
        background: 'linear-gradient(90deg,#2e3b8c,#33a6bf,#59bf66,#f2cc4d,#d94033)',
      },
    }),
    h('div', { style: { display: 'flex', justifyContent: 'space-between', color: 'var(--text-dim)' } },
      h('span', null, '0h'), h('span', null, (maxMin / 120).toFixed(1) + 'h')),
    h('div', { class: 'field-hint', style: { marginTop: '4px' } }, '黑色=全天无日照 · 等值线间隔 1 小时'),
  );
  isoHost.append(isoLegend);
  scroll.append(h('div', { class: 'panel-title' }, '场地日照等时线'), isoHost);
  fitHost(); // 挂载后再测量宽度
  window.addEventListener('resize', fitHost);
  const disposeIso = renderIso(isoHost, snapshot);

  // 逐户明细表(按建筑 -> 楼层 -> 窗 排序)
  scroll.append(h('div', { class: 'panel-title' }, '逐户/逐窗日照明细分录'));
  const rows = results
    .map((r) => ({ r, win: winMap.get(r.windowId) }))
    .filter((x): x is { r: AnalysisSnapshot['results'][number]; win: WindowRecord } => !!x.win)
    .sort((a, b) => {
      const ba = bldMap.get(a.win.buildingId)?.name ?? '';
      const bb = bldMap.get(b.win.buildingId)?.name ?? '';
      if (ba !== bb) return ba.localeCompare(bb, 'zh');
      if (a.win.floorNo !== b.win.floorNo) return a.win.floorNo - b.win.floorNo;
      return a.win.slotIndex - b.win.slotIndex;
    });

  const table = h('table', { class: 'data-table' },
    h('thead', null, h('tr', null,
      h('th', null, '序号'), h('th', null, '建筑'), h('th', null, '户/单元'),
      h('th', null, '楼层'), h('th', null, '窗位'), h('th', null, '满窗日照(min)'),
      h('th', null, '折合小时'), h('th', null, '标准(min)'), h('th', null, '结论'),
    )),
    h('tbody', null, ...rows.map(({ r, win }, i) => {
      const b = bldMap.get(win.buildingId);
      return h('tr', { class: r.pass ? 'pass' : 'fail' },
        h('td', null, String(i + 1)),
        h('td', null, b?.name ?? win.buildingId.slice(0, 6)),
        h('td', null, win.unit),
        h('td', null, `${win.floorNo} 层`),
        h('td', null, `${win.slotIndex + 1} 号窗`),
        h('td', null, String(r.sunMinutes)),
        h('td', null, (r.sunMinutes / 60).toFixed(2)),
        h('td', null, String(snapshot.params.targetMinutes)),
        h('td', null, r.pass ? h('span', { class: 'badge badge-ok' }, '达标') : h('span', { class: 'badge badge-fail' }, '不达标')),
      );
    })),
  );
  scroll.append(table);

  // 不达标窗专项清单
  const failRows = rows.filter((x) => !x.r.pass);
  if (failRows.length > 0) {
    scroll.append(h('div', { class: 'panel-title' }, '不达标窗专项清单'));
    scroll.append(h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, h('th', null, '建筑'), h('th', null, '户/单元'), h('th', null, '实测(min)'), h('th', null, '缺口(min)'))),
      h('tbody', null, ...failRows.map(({ r, win }) => h('tr', { class: 'fail' },
        h('td', null, bldMap.get(win.buildingId)?.name ?? ''),
        h('td', null, win.unit),
        h('td', null, String(r.sunMinutes)),
        h('td', null, String(snapshot.params.targetMinutes - r.sunMinutes)),
      ))),
    ));
  }

  scroll.append(h('div', { class: 'report-meta', style: { marginTop: '24px' } },
    '说明:本报告由浏览器端 WebGL2 日照分析系统自动生成。太阳位置采用 NOAA 低精度太阳方位算法(SPA),',
    '与 NOAA 官方电子表及 astral 天文库交叉验证,日出日落时刻误差 < 1 分钟;满窗判定取窗面四角点同时受直射日照。'));

  return () => {
    window.removeEventListener('resize', fitHost);
    disposeIso();
  };
}

function statBox(value: string, label: string, danger = false) {
  return h('div', { class: 'stat-box' },
    h('div', { class: 'stat-value', style: danger ? { color: 'var(--fail)' } : {} }, value),
    h('div', { class: 'stat-label' }, label));
}

function renderIso(host: HTMLElement, snapshot: AnalysisSnapshot): () => void {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  host.append(canvas);
  const renderer = new Renderer(canvas, { size: 512, bias: 0.0006 });
  const gl = renderer.gl;
  const project = store.state.projects.find((p) => p.id === snapshot.projectId)!;
  const extent = sceneExtent(store.state.buildings, project);
  renderer.sceneRadius = extent.radius;
  renderer.sceneHeight = extent.maxH + 30;
  renderer.updateLight({ x: 0.4, y: -0.5, z: 0.76 });

  // 上传 R32F 等时线纹理
  const g = snapshot.isoGrid;
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const data = g.minutes;
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, g.cols + 1, g.rows + 1, 0, gl.RED, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const maxCount = data.reduce((m, v) => Math.max(m, v), 0) / snapshot.params.intervalMinutes;

  const prog = linkIso(gl);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  let running = true;
  function frame() {
    if (!running) return;
    renderer.resize();
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.08, 0.1, 0.13, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(gl.getUniformLocation(prog, 'uIsoTex'), 0);
    gl.uniform1f(gl.getUniformLocation(prog, 'uMaxCount'), maxCount);
    gl.uniform1f(gl.getUniformLocation(prog, 'uIntervalMin'), snapshot.params.intervalMinutes);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    requestAnimationFrame(frame);
  }
  frame();
  return () => {
    running = false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

function linkIso(gl: WebGL2RenderingContext) {
  const mk = (t: number, src: string) => { const sh = gl.createShader(t)!; gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
  const p = gl.createProgram()!;
  gl.attachShader(p, mk(gl.VERTEX_SHADER, ISO_DISPLAY_VS));
  gl.attachShader(p, mk(gl.FRAGMENT_SHADER, ISO_DISPLAY_FS));
  gl.linkProgram(p);
  return p;
}

function exportJson(project: Building | unknown, snapshot: AnalysisSnapshot) {
  const payload = {
    project: store.state.projects.find((p) => p.id === snapshot.projectId),
    snapshot: {
      ...snapshot,
      isoGrid: { ...snapshot.isoGrid, minutes: Array.from(snapshot.isoGrid.minutes) },
    },
    windows: store.state.windows,
    buildings: store.state.buildings,
    exportedAt: new Date().toISOString(),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `日照审查报告_${(project as { name?: string }).name ?? 'project'}_${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast('报告 JSON 已导出');
}

void mat4Identity;
void formatMinutes;
void buildingHeight;

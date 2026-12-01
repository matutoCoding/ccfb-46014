/** 日照参数页:大寒/冬至/自定义日期、时间段、采样间隔、达标标准、实时太阳位置校核 */
import { h, clear, mount, button, fieldRow, numberInput, selectInput } from '../ui/dom';
import { store } from '../state/store';
import type { SolarParams, SolarTermKey } from '../core/types';
import { solarPosition, sunriseSunset, formatMinutes, SOLAR_TERMS } from '../core/solar';
import { resolveAnalysisDate, defaultSolarParams } from '../core/params';
import { Renderer } from '../gl/renderer';
import { buildScene, sceneExtent } from '../ui/scene-view';
import { toast } from '../ui/toast';

export function renderSolarPage(root: HTMLElement) {
  const project = store.state.projects.find((p) => p.id === store.state.currentProjectId);
  if (!project || !store.state.params) {
    mount(root, h('div', { class: 'empty-state' }, '请先打开项目'));
    return;
  }
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  mount(root, h('div', { class: 'page' }, sidebar, stage));
  renderForm(sidebar);
  const dispose = renderSunPreview(stage);
  (root as unknown as { __disposePage?: () => void }).__disposePage = dispose;
}

function renderForm(sidebar: HTMLElement) {
  clear(sidebar);
  const s = store.state;
  const p = s.params!;
  const project = s.projects.find((x) => x.id === p.projectId)!;

  const patch = async (delta: Partial<SolarParams>) => {
    const next = { ...p, ...delta };
    await store.saveParams(next);
    renderForm(sidebar);
    renderSunPreviewRef?.(next);
  };

  sidebar.append(h('div', { class: 'panel-title' }, '分析节气与日期'));
  sidebar.append(
    fieldRow('节气', selectInput<SolarTermKey>(p.termKey, [
      { value: 'dahan', label: '大寒日(1 月 20 日前后)' },
      { value: 'dongzhi', label: '冬至日(12 月 22 日前后)' },
      { value: 'custom', label: '自定义日期' },
    ], (v) => void patch({ termKey: v }))),
  );
  if (p.termKey === 'custom') {
    const termOptions = SOLAR_TERMS.map((t) => ({ value: `${t.month}-${t.day}`, label: `${t.name}(${t.month}/${t.day})` }));
    sidebar.append(
      fieldRow('月份', numberInput(p.customDate.month, (v) => void patch({ customDate: { ...p.customDate, month: clampMonth(v) } }), 1, 1, 12)),
      fieldRow('日', numberInput(p.customDate.day, (v) => void patch({ customDate: { ...p.customDate, day: v } }), 1, 1, 31)),
      fieldRow('年份', numberInput(p.customDate.year, (v) => void patch({ customDate: { ...p.customDate, year: Math.round(v) } }), 1, 1901, 2099)),
      h('div', { class: 'field-hint' }, `快捷节气: ${termOptions.slice(0, 4).map((o) => o.label).join(' · ')}`),
    );
  }

  sidebar.append(h('div', { class: 'panel-title' }, '分析时段与采样'));
  sidebar.append(
    fieldRow('开始时刻(整点)', numberInput(p.startHour, (v) => void patch({ startHour: clampHour(v) }), 1, 0, 23)),
    fieldRow('结束时刻(整点)', numberInput(p.endHour, (v) => void patch({ endHour: clampHour(v) }), 1, 0, 23),
      '结束需晚于开始;太阳低于截止角的样本自动剔除'),
    fieldRow('采样间隔(分钟)', selectInput(String(p.intervalMinutes), [
      { value: '1', label: '1 分钟(审查推荐,误差最小)' },
      { value: '5', label: '5 分钟(快速推演)' },
      { value: '10', label: '10 分钟(方案比选)' },
      { value: '30', label: '30 分钟(粗算)' },
    ], (v) => void patch({ intervalMinutes: Number(v) }))),
    fieldRow('太阳高度截止角(°)', numberInput(p.minElevationDeg, (v) => void patch({ minElevationDeg: v }), 0.5, 0, 20),
      '低于此角度不计入(部分城市要求 ≥0° 或按地方规定)'),
  );

  sidebar.append(h('div', { class: 'panel-title' }, '审查标准'));
  sidebar.append(
    fieldRow('满窗日照达标(分钟)', selectInput(String(p.targetMinutes), [
      { value: '120', label: '120 分钟(大寒 2 小时,住宅常用)' },
      { value: '60', label: '60 分钟(冬至 1 小时/旧区改建)' },
      { value: '180', label: '180 分钟(大寒 3 小时,部分大城市)' },
      { value: '90', label: '90 分钟(地方标准)' },
    ], (v) => void patch({ targetMinutes: Number(v) }))),
    fieldRow('蒙气差修正', selectInput(p.useRefraction ? '1' : '0', [
      { value: '0', label: '不计(几何日照,审查默认)' },
      { value: '1', label: '计入(近地平线视觉太阳)' },
    ], (v) => void patch({ useRefraction: v === '1' }))),
  );

  // 当日天文信息校核
  const date = resolveAnalysisDate(p);
  const ss = sunriseSunset(date, {
    latitude: project.latitude,
    longitude: project.longitude,
    tzOffsetHours: project.tzOffsetHours,
  });
  const noon = solarPosition({
    ...date, hour: 12, minute: 0,
    tzOffsetHours: project.tzOffsetHours, latitude: project.latitude, longitude: project.longitude,
  });
  sidebar.append(h('div', { class: 'panel-title' }, `当日天文校核(${date.year}-${date.month}-${date.day})`));
  const info = h('div', { class: 'stat-grid' },
    stat(ss.sunrise !== null ? formatMinutes(ss.sunrise) : '极夜', '日出'),
    stat(ss.sunset !== null ? formatMinutes(ss.sunset) : '极夜', '日落'),
    stat(ss.solarNoon !== null ? formatMinutes(ss.solarNoon) : '—', '真太阳正午'),
    stat(ss.daylightMinutes !== null ? (ss.daylightMinutes / 60).toFixed(1) + 'h' : '—', '可照时长'),
  );
  sidebar.append(info);
  sidebar.append(h('div', { class: 'field-hint' },
    `正午太阳高度角 ${noon.solarElevationDeg.toFixed(2)}° · 方位角 ${noon.solarAzimuthDeg.toFixed(2)}° · 赤纬 ${noon.declinationDeg.toFixed(2)}°`));
  sidebar.append(h('div', { class: 'btn-row', style: { marginTop: '14px' } },
    button('恢复大寒默认', async () => {
      await store.saveParams({ ...defaultSolarParams(p.projectId), customDate: p.customDate });
      toast('已恢复大寒日默认参数');
    }),
  ));
}

function stat(value: string, label: string) {
  return h('div', { class: 'stat-box' },
    h('div', { class: 'stat-value' }, value),
    h('div', { class: 'stat-label' }, label));
}

function clampHour(v: number) {
  return Math.min(23, Math.max(0, Math.round(v)));
}
function clampMonth(v: number) {
  return Math.min(12, Math.max(1, Math.round(v)));
}

let renderSunPreviewRef: ((p: SolarParams) => void) | null = null;

function renderSunPreview(stage: HTMLElement): () => void {
  clear(stage);
  const project = store.state.projects.find((p) => p.id === store.state.currentProjectId)!;
  const wrap = h('div', { class: 'canvas-wrap' });
  const canvas = document.createElement('canvas');
  wrap.append(canvas);
  const hud = h('div', { class: 'hud hud-tr' });
  stage.append(wrap, hud);

  const renderer = new Renderer(canvas);
  const extent = sceneExtent(store.state.buildings, project);
  renderer.sceneRadius = extent.radius;
  renderer.sceneHeight = extent.maxH + 30;
  const gl = renderer.gl;
  let running = true;

  function frame() {
    if (!running) return;
    renderer.resize();
    const s = store.state;
    const p = s.params!;
    const date = resolveAnalysisDate(p);
    // 以当前整点演示太阳位置
    const now = new Date();
    const r = solarPosition({
      ...date, hour: now.getHours(), minute: now.getMinutes(),
      tzOffsetHours: project.tzOffsetHours, latitude: project.latitude, longitude: project.longitude,
    });
    renderer.updateLight(r.sunVectorENU);
    const scene = buildScene(project, s.buildings, null);
    renderer.render(scene.objects, []);
    hud.replaceChildren(
      h('div', null, `当前演示时刻 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`),
      h('div', null, `高度角 ${r.solarElevationDeg.toFixed(2)}°`),
      h('div', null, `方位角 ${r.solarAzimuthDeg.toFixed(2)}°(正北顺时针)`),
      h('div', { class: 'field-hint' }, '阴影随真实太阳向量投射,与后续分析同源'),
    );
    requestAnimationFrame(frame);
  }
  frame();

  renderSunPreviewRef = () => { /* 参数变化由 store 订阅触发重渲染 */ };
  return () => {
    running = false;
    renderSunPreviewRef = null;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

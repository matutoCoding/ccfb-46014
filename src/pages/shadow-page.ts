/** 阴影推演页:全天阴影动画,时间轴拖动/播放,被阴影扫过的建筑高亮 */
import { h, mount, button } from '../ui/dom';
import { store } from '../state/store';
import { solarPosition } from '../core/solar';
import { resolveAnalysisDate, sampleMinutes } from '../core/params';
import { Renderer, type RenderObject } from '../gl/renderer';
import { buildScene, sceneExtent } from '../ui/scene-view';
import type { Building, Project, SolarParams } from '../core/types';
import { buildingAABB, rayAABB } from '../core/math-utils';
import { buildingHeight } from '../core/windows';

export function renderShadowPage(root: HTMLElement) {
  const project = store.state.projects.find((p) => p.id === store.state.currentProjectId);
  if (!project || !store.state.params) {
    mount(root, h('div', { class: 'empty-state' }, '请先打开项目并设置日照参数'));
    return;
  }
  const p = store.state.params;
  const date = resolveAnalysisDate(p);
  const minutes = sampleMinutes(p);
  const stage = h('div', { class: 'stage' });
  mount(root, h('div', { class: 'page' }, stage));
  const dispose = renderShadowStage(stage, project, p, date, minutes);
  (root as unknown as { __disposePage?: () => void }).__disposePage = dispose;
}

function renderShadowStage(
  stage: HTMLElement,
  project: Project,
  p: SolarParams,
  date: { year: number; month: number; day: number },
  minutes: number[],
): () => void {
  const proj: Project = project;

  const wrap = h('div', { class: 'canvas-wrap' });
  const canvas = document.createElement('canvas');
  wrap.append(canvas);
  const hud = h('div', { class: 'hud hud-tl' });
  const blockedHud = h('div', { class: 'hud hud-tr' }, h('div', { class: 'card-title' }, '当前时刻被遮挡建筑'));
  stage.append(wrap, hud, blockedHud);

  const renderer = new Renderer(canvas);
  const extent = sceneExtent(store.state.buildings, project);
  renderer.sceneRadius = extent.radius;
  renderer.sceneHeight = extent.maxH + 30;
  const gl = renderer.gl;

  let cursor = Math.floor(minutes.length / 2);
  let playing = false;
  let lastTick = 0;

  // 时间轴
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = String(minutes.length - 1);
  slider.value = String(cursor);
  const readout = h('div', { class: 'time-readout' });
  const playBtn = button('播放', () => { playing = !playing; playBtn.textContent = playing ? '暂停' : '播放'; });
  const bar = h('div', { class: 'time-slider' }, playBtn, slider, readout);
  stage.append(bar);

  function blockedBuildings(sunDir: { x: number; y: number; z: number }): Building[] {
    // 从每栋楼屋面中心向太阳发射线,被其他楼 AABB 截获即当前被遮挡
    const out: Building[] = [];
    for (const b of store.state.buildings) {
      const box = buildingAABB(b.footprint, b.baseElevation, buildingHeight(b));
      const top = {
        x: (box.min.x + box.max.x) / 2,
        y: (box.min.y + box.max.y) / 2,
        z: box.max.z - 0.5,
      };
      for (const other of store.state.buildings) {
        if (other.id === b.id) continue;
        const ob = buildingAABB(other.footprint, other.baseElevation, buildingHeight(other));
        const hit = rayAABB(top, sunDir, ob.min, ob.max);
        if (hit && hit.tmax > 1e-4) {
          out.push(b);
          break;
        }
      }
    }
    return out;
  }

  let running = true;
  function frame(ts: number) {
    if (!running) return;
    renderer.resize();
    if (playing && ts - lastTick > 350) {
      cursor = (cursor + 1) % minutes.length;
      slider.value = String(cursor);
      lastTick = ts;
    }
    const minute = minutes[cursor];
    const r = solarPosition({
      ...date, hour: Math.floor(minute / 60), minute: minute % 60,
      tzOffsetHours: proj.tzOffsetHours, latitude: proj.latitude, longitude: proj.longitude,
    });
    renderer.updateLight(r.sunVectorENU);
    const blockedNow = blockedBuildings(r.sunVectorENU);
    const blockedIds = new Set(blockedNow.map((b) => b.id));
    const scene = buildScene(proj, store.state.buildings, store.state.selectedBuildingId);
    // 被遮挡建筑改红色模式:重建带 mode=5 的对象
    const tinted: RenderObject[] = scene.objects.map((o) => {
      const match = store.state.buildings.find((b) => {
        const box = buildingAABB(b.footprint, b.baseElevation, buildingHeight(b));
        return Math.abs(o.mesh.positions[2] - box.min.z) < 0.1;
      });
      if (match && blockedIds.has(match.id)) return { ...o, mode: 5 };
      return o;
    });
    renderer.render(tinted, []);

    const hh = String(Math.floor(minute / 60)).padStart(2, '0');
    const mm = String(minute % 60).padStart(2, '0');
    readout.textContent = `${hh}:${mm}`;
    hud.replaceChildren(
      h('div', { class: 'card-title' }, `${date.month}月${date.day}日 阴影推演`),
      h('div', null, `太阳高度角 ${r.solarElevationDeg.toFixed(2)}°`),
      h('div', null, `方位角 ${r.solarAzimuthDeg.toFixed(2)}°`),
      h('div', { class: 'field-hint' }, `采样间隔 ${p.intervalMinutes} 分钟 · 共 ${minutes.length} 个时刻`),
    );
    blockedHud.replaceChildren(
      h('div', { class: 'card-title' }, '当前时刻被遮挡建筑'),
      blockedNow.length === 0 ? h('div', { class: 'field-hint' }, '无') :
        h('div', null, ...blockedNow.map((b) => h('div', { style: { color: '#ff8a82' } }, '● ' + b.name))),
    );
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  slider.addEventListener('input', () => { cursor = Number(slider.value); playing = false; playBtn.textContent = '播放'; });

  return () => {
    running = false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

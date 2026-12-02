/** 阴影推演页：WebGL2 shadow map 一天阴影动画 + 轨道相机 + 太阳实时参数 */
import { h } from '../dom';
import { toast } from '../dom';
import { store } from '../../state/store';
import { ShadowRenderer, type CameraState } from '../../webgl/renderer';
import { generateSamples } from '../../solar/sampling';
import { resolveDate } from '../../analysis/engine';
import { hourToHHMM } from '../../util/misc';
import { polygonCentroid } from '../../geometry/geometry';
import type { Vec3 } from '../../model/types';

export function renderShadowPage(): HTMLElement {
  const s = store.getState();
  if (!s.project) return h('div', { class: 'empty' }, h('div', { class: 'big' }, '🌓'), '请先打开项目并添加建筑');

  const canvas = h('canvas', { class: 'viewport' }) as HTMLCanvasElement;
  const hud = h('div', { class: 'viewport-hud' }, '初始化中…');
  const slider = h('input', { type: 'range', min: '0', max: '1000', value: '500' }) as HTMLInputElement;
  const timeLabel = h('strong', {}, '--:--');
  const playBtn = h('button', { class: 'small' }, '▶ 播放一天');
  const wrap = h('div', { class: 'viewport-wrap' }, canvas, hud,
    h('div', { class: 'viewport-controls' },
      playBtn, h('span', {}, '时间 '), timeLabel, slider,
    ),
  );
  const root = h('div', { class: 'card' }, h('h2', {}, '一天阴影推演（GPU Shadow Map，与 CPU 分析同一太阳方向）'), wrap);

  let renderer: ShadowRenderer | null = null;
  let raf = 0;
  let playing = false;

  try {
    renderer = new ShadowRenderer(canvas);
  } catch (e) {
    return h('div', { class: 'empty' }, `WebGL2 初始化失败：${(e as Error).message}`);
  }

  const date = resolveDate(s.settings, s.project.utcOffset);
  const samples = generateSamples(
    { date, startHour: s.settings.startHour, endHour: s.settings.endHour, intervalMinutes: s.settings.intervalMinutes, utcOffsetHours: s.project.utcOffset },
    { latitude: s.project.latitude, longitude: s.project.longitude },
  );

  // 场景范围
  const allPts = s.buildings.flatMap((b) => b.footprint);
  const c = allPts.length ? polygonCentroid(allPts) : { x: 0, y: 0 };
  const maxCoord = Math.max(60, ...allPts.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
  const center: Vec3 = { x: c.x, y: c.y, z: 0 };
  const cam: CameraState = { target: center, distance: maxCoord * 2.4, yaw: 0.6, pitch: 0.7 };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  resize();
  renderer.setScene(s.buildings, s.project!.siteBoundary, { w: maxCoord * 3, d: maxCoord * 3 }, center);

  function sampleAtSlider(): number {
    const t = parseInt(slider.value, 10) / 1000;
    const idx = Math.min(samples.length - 1, Math.round(t * (samples.length - 1)));
    return idx;
  }

  function frame() {
    if (!renderer || samples.length === 0) return;
    const idx = sampleAtSlider();
    const sample = samples[idx];
    renderer.render(sample.pos.direction, cam);
    hud.innerHTML =
      `本地时间 <b>${hourToHHMM(sample.hour)}</b><br>` +
      `太阳高度角 <b>${sample.pos.altitude.toFixed(2)}°</b><br>` +
      `太阳方位角 <b>${sample.pos.azimuth.toFixed(2)}°</b>（北0 东90 南180）<br>` +
      `赤纬 ${sample.pos.declination.toFixed(2)}° · 时差 ${sample.pos.equationOfTime.toFixed(2)} 分`;
    timeLabel.textContent = hourToHHMM(sample.hour);
  }
  frame();

  slider.addEventListener('input', () => {
    playing = false;
    playBtn.textContent = '▶ 播放一天';
    frame();
  });

  playBtn.addEventListener('click', () => {
    playing = !playing;
    playBtn.textContent = playing ? '⏸ 暂停' : '▶ 播放一天';
    if (playing) animate();
  });

  function animate() {
    if (!playing) return;
    let v = parseInt(slider.value, 10) + 2;
    if (v > 1000) {
      v = 0;
    }
    slider.value = String(v);
    frame();
    raf = requestAnimationFrame(animate);
  }

  // ---- 轨道相机 ----
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    cam.yaw += (e.clientX - lastX) * 0.008;
    cam.pitch = Math.max(0.08, Math.min(1.45, cam.pitch + (e.clientY - lastY) * 0.008));
    lastX = e.clientX;
    lastY = e.clientY;
    frame();
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    cam.distance = Math.max(maxCoord * 0.6, Math.min(maxCoord * 6, cam.distance * (1 + Math.sign(e.deltaY) * 0.08)));
    frame();
  }, { passive: false });
  window.addEventListener('resize', () => { resize(); frame(); });

  // 暴露给外部清理
  (root as unknown as { _cleanup: () => void })._cleanup = () => {
    cancelAnimationFrame(raf);
    renderer?.dispose();
  };

  if (samples.length === 0) toast('当前时间窗口内太阳位于地平线以下，无采样');
  return root;
}

/** 建筑建模页:轮廓拉伸、层高/层数编辑、拾取选择、周边既有楼录入 */
import { h, clear, mount, button, fieldRow, numberInput, textInput, selectInput } from '../ui/dom';
import { store } from '../state/store';
import type { Building, Vec2 } from '../core/types';
import { uid, polygonArea, polygonSelfIntersects, dist2 } from '../core/math-utils';
import { buildingHeight } from '../core/windows';
import { Renderer } from '../gl/renderer';
import { buildScene, pickBuilding, pickGround, sceneExtent } from '../ui/scene-view';
import { redLinePositions } from '../gl/meshes';
import { toast } from '../ui/toast';

export function renderBuildingPage(root: HTMLElement) {
  const project = store.state.projects.find((p) => p.id === store.state.currentProjectId);
  if (!project) {
    mount(root, h('div', { class: 'empty-state' }, '请先在项目页打开一个项目'));
    return;
  }
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  mount(root, h('div', { class: 'page' }, sidebar, stage));
  renderSidebar(sidebar);
  const dispose = renderStage(stage);
  (root as unknown as { __disposePage?: () => void }).__disposePage = dispose;
}

function renderSidebar(sidebar: HTMLElement) {
  clear(sidebar);
  const s = store.state;
  sidebar.append(h('div', { class: 'panel-title' }, '建筑列表'));
  sidebar.append(
    h('div', { class: 'field-hint', style: { marginBottom: '10px' } },
      `共 ${s.buildings.length} 栋(拟建 ${s.buildings.filter((b) => b.kind === 'proposed').length} / 既有 ${s.buildings.filter((b) => b.kind === 'existing').length})`),
  );
  for (const b of s.buildings) {
    const hgt = buildingHeight(b);
    sidebar.append(h('div', {
      class: `card ${b.id === s.selectedBuildingId ? 'active' : ''}`,
      on: { click: () => store.selectBuilding(b.id) },
    },
      h('div', { class: 'card-title' },
        b.kind === 'existing' ? h('span', { class: 'badge badge-dim' }, '既有') : h('span', { class: 'badge badge-ok' }, '拟建'),
        b.name),
      h('div', { class: 'card-meta' },
        `${b.floors} 层 × ${b.floorHeight}m = ${hgt.toFixed(1)}m · 占地 ${Math.abs(polygonArea(b.footprint)).toFixed(0)}m²`),
    ));
  }

  const selected = s.buildings.find((b) => b.id === s.selectedBuildingId);
  if (selected) {
    sidebar.append(h('div', { class: 'panel-title' }, '编辑选中建筑'));
    sidebar.append(editorForm(selected));
    sidebar.append(h('div', { class: 'btn-row', style: { marginTop: '10px' } },
      button('删除该建筑', async () => {
        if (confirm(`删除「${selected.name}」?`)) {
          await store.deleteBuilding(selected.id);
          toast('建筑已删除,可在窗户分析页重新生成窗');
        }
      }, 'danger'),
    ));
  }

  sidebar.append(h('div', { class: 'panel-title' }, '新增建筑(点击地面画轮廓)'));
  const draft = { name: `新建建筑 ${s.buildings.length + 1}`, kind: 'proposed' as Building['kind'], floors: 11, floorHeight: 2.95, parapet: 1.1 };
  sidebar.append(
    fieldRow('名称', textInput(draft.name, (v) => (draft.name = v))),
    fieldRow('类型', selectInput(draft.kind, [
      { value: 'proposed', label: '拟建(方案楼)' },
      { value: 'existing', label: '既有(周边现状)' },
    ], (v) => (draft.kind = v))),
    fieldRow('初始层数', numberInput(draft.floors, (v) => { draft.floors = Math.max(1, Math.round(v)); }, 1, 1, 60)),
    fieldRow('层高(m)', numberInput(draft.floorHeight, (v) => (draft.floorHeight = v), 0.05, 2, 6)),
    h('div', { class: 'btn-row' },
      button('开始绘制轮廓', () => {
        startDrawing = true;
        draftPts.length = 0;
        pendingDraft = { ...draft };
        toast('在地面依次点击放置轮廓顶点,至少 3 点后点击「完成拉伸」');
      }, 'primary'),
      button('快速添加矩形楼', () => void addRectBuilding(draft)),
    ),
  );
}

let startDrawing = false;
let pendingDraft: { name: string; kind: Building['kind']; floors: number; floorHeight: number; parapet: number } | null = null;
const draftPts: Vec2[] = [];

async function addRectBuilding(draft: { name: string; kind: Building['kind']; floors: number; floorHeight: number; parapet: number }) {
  const s = store.state;
  const cx = -60 + Math.random() * 120;
  const cy = -60 + Math.random() * 120;
  const footprint: Vec2[] = [
    { x: cx - 24, y: cy - 7 }, { x: cx + 24, y: cy - 7 },
    { x: cx + 24, y: cy + 7 }, { x: cx - 24, y: cy + 7 },
  ];
  const now = Date.now();
  const b: Building = {
    id: uid('b'), projectId: s.currentProjectId!,
    name: draft.name, kind: draft.kind, footprint,
    baseElevation: 0, floorHeight: draft.floorHeight,
    floors: draft.floors, parapet: draft.parapet,
    createdAt: now, updatedAt: now,
  };
  await store.saveBuilding(b);
  toast('已添加矩形建筑,可在场景中选中后调整');
}

function editorForm(b: Building) {
  const wrap = h('div', null);
  const refresh = async (patch: Partial<Building>) => {
    await store.saveBuilding({ ...b, ...patch });
    renderSidebar(sidebarRef!);
  };
  wrap.append(
    fieldRow('名称', textInput(b.name, (v) => void refresh({ name: v }))),
    fieldRow('层数', numberInput(b.floors, (v) => void refresh({ floors: Math.max(1, Math.round(v)) }), 1, 1, 80)),
    fieldRow('层高(m)', numberInput(b.floorHeight, (v) => void refresh({ floorHeight: Math.max(2, v) }), 0.05, 2, 6)),
    fieldRow('女儿墙(m)', numberInput(b.parapet, (v) => void refresh({ parapet: Math.max(0, v) }), 0.1, 0, 5)),
    fieldRow('基底标高(m)', numberInput(b.baseElevation, (v) => void refresh({ baseElevation: v }), 0.1)),
    h('div', { class: 'field-hint' }, `总高 ${buildingHeight(b).toFixed(2)} m · 轮廓 ${b.footprint.length} 边`),
  );
  return wrap;
}
let sidebarRef: HTMLElement | null = null;

function renderStage(stage: HTMLElement): () => void {
  clear(stage);
  sidebarRef = stage.previousElementSibling as HTMLElement;
  const project = store.state.projects.find((p) => p.id === store.state.currentProjectId)!;
  const wrap = h('div', { class: 'canvas-wrap' });
  const canvas = document.createElement('canvas');
  wrap.append(canvas);
  const hud = h('div', { class: 'hud hud-tl' },
    h('div', null, '左键拾取建筑 · 右键平移 · 滚轮缩放'),
    h('div', { class: 'field-hint' }, '改楼层/层高后,到「窗户分析」页可做增量重算'),
  );
  const finishBtn = h('div', { class: 'hud hud-bl', style: { pointerEvents: 'auto', display: 'none' } },
    button('完成拉伸', () => void finishDrawing(), 'primary'),
    button('取消', () => { startDrawing = false; draftPts.length = 0; finishBtn.style.display = 'none'; }),
  );
  stage.append(wrap, hud, finishBtn);

  const renderer = new Renderer(canvas);
  const extent = sceneExtent(store.state.buildings, project);
  renderer.sceneRadius = extent.radius;
  renderer.sceneHeight = extent.maxH + 30;
  renderer.updateLight({ x: 0.4, y: -0.5, z: 0.76 });
  const gl = renderer.gl;

  async function finishDrawing() {
    if (!pendingDraft || draftPts.length < 3) return toast('至少需要 3 个轮廓顶点');
    if (polygonSelfIntersects(draftPts)) return toast('轮廓自相交,请重新绘制');
    const now = Date.now();
    const b: Building = {
      id: uid('b'), projectId: project.id,
      name: pendingDraft.name, kind: pendingDraft.kind,
      footprint: draftPts.map((p) => ({ ...p })),
      baseElevation: 0, floorHeight: pendingDraft.floorHeight,
      floors: pendingDraft.floors, parapet: pendingDraft.parapet,
      createdAt: now, updatedAt: now,
    };
    await store.saveBuilding(b);
    startDrawing = false;
    draftPts.length = 0;
    pendingDraft = null;
    finishBtn.style.display = 'none';
    renderSidebar(sidebarRef!);
    toast('建筑已按轮廓拉伸生成');
  }

  let running = true;
  function frame() {
    if (!running) return;
    renderer.resize();
    const s = store.state;
    const extentNow = sceneExtent(s.buildings, project);
    renderer.sceneRadius = extentNow.radius;
    renderer.sceneHeight = extentNow.maxH + 30;
    const scene = buildScene(project, s.buildings, s.selectedBuildingId);
    renderer.updateLight(renderer.sunDir);
    renderer.render(scene.objects, []);
    drawRedline(gl, project.redLine, renderer);
    if (startDrawing && draftPts.length >= 1) {
      const loop = draftPts.length >= 2 ? [...draftPts, draftPts[0]] : draftPts;
      drawDraft(gl, loop, renderer);
    }
    requestAnimationFrame(frame);
  }
  frame();

  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const ray = renderer.camera.screenRay(e.clientX - rect.left, e.clientY - rect.top);
    if (startDrawing) {
      const g = pickGround(ray.origin, ray.dir);
      if (g) {
        draftPts.push(g);
        finishBtn.style.display = 'flex';
      }
      return;
    }
    const scene = buildScene(project, store.state.buildings, store.state.selectedBuildingId);
    const picked = pickBuilding(ray.origin, ray.dir, scene.boxes);
    store.selectBuilding(picked?.id ?? null);
    if (picked) renderSidebar(sidebarRef!);
  });

  return () => {
    running = false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

function drawRedline(gl: WebGL2RenderingContext, redline: Vec2[], renderer: Renderer) {
  if (redline.length < 3) return;
  const pos = redLinePositions(redline, 0.3);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
  const prog = lineProgram(gl);
  gl.useProgram(prog);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uVP'), false, renderer.camera.viewProj());
  gl.uniform3f(gl.getUniformLocation(prog, 'uColor'), 0.95, 0.5, 0.25);
  gl.drawArrays(gl.LINES, 0, redline.length * 2);
  gl.deleteBuffer(buf);
}

function drawDraft(gl: WebGL2RenderingContext, loop: Vec2[], renderer: Renderer) {
  const pos = redLinePositions(loop, 0.5);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
  const prog = lineProgram(gl);
  gl.useProgram(prog);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uVP'), false, renderer.camera.viewProj());
  gl.uniform3f(gl.getUniformLocation(prog, 'uColor'), 0.4, 0.9, 1.0);
  gl.drawArrays(gl.LINES, 0, loop.length * 2);
  gl.deleteBuffer(buf);
}

let cachedProg: WebGLProgram | null = null;
function lineProgram(gl: WebGL2RenderingContext): WebGLProgram {
  if (cachedProg) return cachedProg;
  const vs = `#version 300 es
  layout(location=0) in vec3 aPos; uniform mat4 uVP;
  void main(){ gl_Position = uVP * vec4(aPos,1.0); }`;
  const fs = `#version 300 es
  precision highp float; uniform vec3 uColor; out vec4 f;
  void main(){ f = vec4(uColor,1.0); }`;
  const mk = (t: number, s: string) => { const sh = gl.createShader(t)!; gl.shaderSource(sh, s); gl.compileShader(sh); return sh; };
  cachedProg = gl.createProgram()!;
  gl.attachShader(cachedProg, mk(gl.VERTEX_SHADER, vs));
  gl.attachShader(cachedProg, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(cachedProg);
  return cachedProg;
}

void dist2;

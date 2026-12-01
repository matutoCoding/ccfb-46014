/** 项目页:项目列表、新建(经纬度/时区)、进入项目、地块红线绘制 */
import { h, clear, mount, button, fieldRow, numberInput, textInput, selectInput } from '../ui/dom';
import { store } from '../state/store';
import type { Project, Vec2 } from '../core/types';
import { Renderer } from '../gl/renderer';
import { buildScene, pickGround, sceneExtent } from '../ui/scene-view';
import { redLinePositions } from '../gl/meshes';
import { instantiateDemo, buildDemoSite } from '../core/demo-data';
import { idbBulkPut } from '../core/storage';
import { toast } from '../ui/toast';

export function renderProjectPage(root: HTMLElement) {
  const sidebar = h('div', { class: 'sidebar' });
  const stage = h('div', { class: 'stage' });
  mount(root, h('div', { class: 'page' }, sidebar, stage));

  let stageProjectId: string | null = null;
  let disposeStage: (() => void) | null = null;

  const renderSidebar = () => {
    clear(sidebar);
    const s = store.state;

    sidebar.append(h('div', { class: 'panel-title' }, '项目列表'));
    if (s.projects.length === 0) {
      sidebar.append(h('div', { class: 'field-hint', style: { marginBottom: '12px' } }, '暂无项目,点击下方新建或载入示例小区'));
    }
    for (const p of s.projects) {
      sidebar.append(h('div', {
        class: `card ${p.id === s.currentProjectId ? 'active' : ''}`,
        on: { click: () => void store.openProject(p.id) },
      },
        h('div', { class: 'card-title' }, p.name),
        h('div', { class: 'card-meta' },
          `经纬度 ${p.latitude.toFixed(4)}, ${p.longitude.toFixed(4)} · UTC${p.tzOffsetHours >= 0 ? '+' : ''}${p.tzOffsetHours}`,
          document.createElement('br'),
          `红线顶点 ${p.redLine.length} 个`,
        ),
        h('div', { style: { marginTop: '8px', display: 'flex', gap: '8px' } },
          button('打开', () => void store.openProject(p.id)),
          button('删除', () => {
            if (confirm(`确认删除项目「${p.name}」?相关建筑与快照一并删除。`)) void store.deleteProject(p.id);
          }, 'danger'),
        ),
      ));
    }

    // 新建表单
    sidebar.append(h('div', { class: 'panel-title' }, '新建项目'));
    const form = { name: '新建住宅项目', lat: 36.6512, lon: 117.1201, tz: 8 };
    sidebar.append(
      fieldRow('项目名称', textInput(form.name, (v) => (form.name = v))),
      fieldRow('纬度(°)', numberInput(form.lat, (v) => (form.lat = v), 0.0001, -90, 90)),
      fieldRow('经度(°)', numberInput(form.lon, (v) => (form.lon = v), 0.0001, -180, 180)),
      fieldRow('时区(UTC 偏移)', selectInput(String(form.tz), tzOptions(), (v) => (form.tz = Number(v)))),
      h('div', { class: 'btn-row' },
        button('创建项目', async () => {
          const p = await store.createProject({
            name: form.name || '未命名项目',
            latitude: form.lat,
            longitude: form.lon,
            tzOffsetHours: form.tz,
            redLine: [],
            siteBounds: { minX: -150, minY: -150, maxX: 150, maxY: 150 },
          });
          toast(`项目「${p.name}」已创建`);
        }, 'primary'),
        button('载入示例小区(15 栋)', async () => {
          const demo = buildDemoSite();
          const p = await store.createProject({
            name: demo.project.name,
            latitude: demo.project.latitude,
            longitude: demo.project.longitude,
            tzOffsetHours: demo.project.tzOffsetHours,
            note: demo.project.note,
            redLine: demo.project.redLine,
            siteBounds: demo.project.siteBounds,
          });
          const buildings = instantiateDemo(p.id);
          await idbBulkPut('buildings', buildings);
          await store.openProject(p.id);
          toast('示例小区已载入:12 栋拟建 + 3 栋周边既有');
        }),
      ),
    );
  };

  const syncStage = () => {
    const s = store.state;
    const pid = s.currentProjectId;
    if (pid === stageProjectId) return;
    disposeStage?.();
    disposeStage = null;
    stageProjectId = pid;
    clear(stage);
    if (!pid) {
      stage.append(h('div', { class: 'empty-state' },
        h('div', { style: { fontSize: '40px' } }, '🏗️'),
        h('div', null, '创建或打开一个项目后,在此绘制地块红线')));
      return;
    }
    const project = s.projects.find((x) => x.id === pid);
    if (project) disposeStage = renderRedlineEditor(project, stage);
  };

  const unsubscribe = store.subscribe(() => {
    renderSidebar();
    syncStage();
  });

  // 页面销毁钩子(由 main 路由调用)
  (stage.parentElement as unknown as { __disposePage?: () => void }).__disposePage = () => {
    unsubscribe();
    disposeStage?.();
  };
}

function tzOptions() {
  const out: Array<{ value: string; label: string }> = [];
  for (let t = -12; t <= 14; t++) {
    out.push({ value: String(t), label: `UTC${t >= 0 ? '+' : ''}${t}` });
  }
  return out;
}

/** 红线编辑器:WebGL2 地面 + 点击落点 + 预览线;返回 dispose */
function renderRedlineEditor(project: Project, stage: HTMLElement): () => void {
  const wrap = h('div', { class: 'canvas-wrap' });
  const canvas = document.createElement('canvas');
  wrap.append(canvas);
  const info = h('div', { class: 'field-hint' }, '在地面点击添加红线顶点;至少 3 点形成闭合多边形');
  const hud = h('div', { class: 'hud hud-tl' },
    h('div', null, `当前项目: ${project.name}`),
    info,
  );
  const actions = h('div', { class: 'hud hud-bl', style: { display: 'flex', gap: '8px', pointerEvents: 'auto' } });
  stage.append(wrap, hud, actions);

  const renderer = new Renderer(canvas, { size: 1024, bias: 0.0006 });
  const extent = sceneExtent([], project);
  renderer.sceneRadius = extent.radius;
  renderer.sceneHeight = 100;
  renderer.updateLight({ x: 0.4, y: -0.5, z: 0.76 });
  const gl = renderer.gl;
  const lineProg = makeLineProgram(gl);
  const lineBuf = gl.createBuffer()!;
  const ptBuf = gl.createBuffer()!;

  const pts: Vec2[] = project.redLine.map((p) => ({ ...p }));

  const undoBtn = button('撤销上一点', () => { pts.pop(); });
  const saveBtn = button('闭合并保存', async () => {
    if (pts.length < 3) return toast('至少需要 3 个顶点');
    await store.saveProject({ ...project, redLine: pts.map((p) => ({ ...p })) });
    toast('地块红线已保存');
  }, 'primary');
  const clearBtn = button('清空重画', () => { pts.length = 0; }, 'danger');
  actions.append(undoBtn, saveBtn, clearBtn);

  let running = true;
  const frame = () => {
    if (!running) return;
    renderer.resize();
    const fresh = store.state.projects.find((p) => p.id === project.id) ?? project;
    renderer.updateLight(renderer.sunDir);
    renderer.render(buildScene(fresh, [], null).objects, []);
    const loop = pts.length >= 2 ? [...pts, pts[0]] : pts;
    if (loop.length >= 2) {
      drawBuf(lineBuf, redLinePositions(loop, 0.4), lineProg, renderer, gl.LINES, loop.length * 2, [0.95, 0.45, 0.25]);
      const ptData = new Float32Array(pts.length * 3);
      pts.forEach((p, i) => { ptData[i * 3] = p.x; ptData[i * 3 + 1] = p.y; ptData[i * 3 + 2] = 0.4; });
      drawBuf(ptBuf, ptData, lineProg, renderer, gl.POINTS, pts.length, [1, 0.8, 0.3]);
    }
    info.textContent = `已放置 ${pts.length} 个顶点${pts.length >= 3 ? ' · 多边形面积 ' + area(pts).toFixed(0) + ' m²' : ''}`;
    requestAnimationFrame(frame);
  };
  frame();

  const onClick = (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    const ray = renderer.camera.screenRay(e.clientX - rect.left, e.clientY - rect.top);
    const g = pickGround(ray.origin, ray.dir);
    if (g) pts.push(g);
  };
  canvas.addEventListener('click', onClick);

  return () => {
    running = false;
    canvas.removeEventListener('click', onClick);
    gl.deleteBuffer(lineBuf);
    gl.deleteBuffer(ptBuf);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

function drawBuf(buf: WebGLBuffer, data: Float32Array, prog: WebGLProgram, renderer: Renderer, mode: number, count: number, color: number[]) {
  const gl = renderer.gl;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'uVP'), false, renderer.camera.viewProj());
  gl.uniform3f(gl.getUniformLocation(prog, 'uColor'), color[0], color[1], color[2]);
  gl.drawArrays(mode, 0, count);
}

function area(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s / 2);
}

function makeLineProgram(gl: WebGL2RenderingContext) {
  const vs = `#version 300 es
  layout(location=0) in vec3 aPos;
  uniform mat4 uVP;
  void main(){ gl_Position = uVP * vec4(aPos,1.0); gl_PointSize = 8.0; }`;
  const fs = `#version 300 es
  precision highp float;
  uniform vec3 uColor;
  out vec4 frag;
  void main(){ frag = vec4(uColor,1.0); }`;
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    return sh;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  return p;
}

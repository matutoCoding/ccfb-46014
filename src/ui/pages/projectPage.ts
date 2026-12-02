/** 项目页：新建/打开项目、经纬度时区、地块红线绘制、载入演示小区 */
import { h } from '../dom';
import { toast } from '../dom';
import { store } from '../../state/store';
import { uid } from '../../util/misc';
import { buildDemoDataset } from '../../data/demo';
import { storage } from '../../storage/db';
import type { Project, Vec2 } from '../../model/types';

export function renderProjectPage(): HTMLElement {
  const s = store.getState();
  const root = h('div', {});

  // ---- 新建项目表单 ----
  const form = h('div', { class: 'card' },
    h('h2', {}, '新建项目'),
    h('div', { class: 'grid-2' },
      field('项目名称', input('name', '示例：阳光里一期', s.project?.name ?? '')),
      field('时区偏移（小时，中国 +8）', input('tz', '8', String(s.project?.utcOffset ?? 8), 'number')),
      field('纬度（°，北纬为正）', input('lat', '39.9042', String(s.project?.latitude ?? 39.9042), 'number', '0.0001', '-90', '90')),
      field('经度（°，东经为正）', input('lng', '116.4074', String(s.project?.longitude ?? 116.4074), 'number', '0.0001', '-180', '180')),
    ),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        onclick: async () => {
          const name = (document.getElementById('f-name') as HTMLInputElement).value.trim();
          const lat = parseFloat((document.getElementById('f-lat') as HTMLInputElement).value);
          const lng = parseFloat((document.getElementById('f-lng') as HTMLInputElement).value);
          const tz = parseFloat((document.getElementById('f-tz') as HTMLInputElement).value);
          if (!name) return toast('请填写项目名称');
          if (Number.isNaN(lat) || Number.isNaN(lng)) return toast('经纬度不合法');
          const now = Date.now();
          const project: Project = {
            id: uid('prj'), name, latitude: lat, longitude: lng, utcOffset: tz,
            siteBoundary: defaultBoundary(), createdAt: now, updatedAt: now,
          };
          await store.createProject(project);
          toast(`项目「${name}」已创建并保存到 IndexedDB`);
        },
      }, '创建并保存项目'),
      h('button', {
        class: 'ghost',
        onclick: async () => {
          const ds = buildDemoDataset();
          await storage.putProject(ds.project);
          await storage.putBuildings(ds.buildings);
          await storage.putWindows(ds.windows);
          store.hydrateDemo(ds.project, ds.buildings, ds.windows);
          toast('已载入演示小区：12 栋住宅 + 3 栋周边楼');
          navigateToBuilding();
        },
      }, '载入演示小区（12+3 栋）'),
    ),
  );
  root.append(form);

  // ---- 红线绘制 ----
  root.append(boundaryCard());

  // ---- 项目列表 ----
  const listCard = h('div', { class: 'card' }, h('h2', {}, '已保存项目'), h('div', { id: 'prj-list' }, '读取中…'));
  root.append(listCard);
  void refreshList();

  return root;
}

function field(label: string, control: HTMLElement) {
  return h('div', { class: 'field' }, h('label', {}, label), control);
}
function input(id: string, placeholder: string, value: string, type = 'text', step?: string, min?: string, max?: string) {
  const el = h('input', { id: `f-${id}`, placeholder, value }) as HTMLInputElement;
  el.type = type;
  if (step) el.step = step;
  if (min !== undefined) el.min = min;
  if (max !== undefined) el.max = max;
  return el;
}

function defaultBoundary(): Vec2[] {
  return [
    { x: 0, y: 0 }, { x: 160, y: 0 }, { x: 160, y: 130 }, { x: 0, y: 130 },
  ];
}

function boundaryCard(): HTMLElement {
  const s = store.getState();
  const canvas = h('canvas', { width: '640', height: '360', style: 'background:#f8fafc;border:1px solid var(--line);border-radius:8px;cursor:crosshair' }) as HTMLCanvasElement;
  const points: Vec2[] = s.project ? structuredClone(s.project.siteBoundary) : defaultBoundary();

  const card = h('div', { class: 'card' },
    h('h2', {}, '地块红线（点击画布添加拐点，双击闭合）'),
    h('div', { class: 'row' }, canvas),
    h('div', { class: 'row', style: 'margin-top:10px' },
      h('button', { class: 'ghost small', onclick: () => { points.length = 0; draw(); } }, '清空重画'),
      h('button', {
        class: 'small',
        onclick: async () => {
          if (!s.project) return toast('请先创建项目');
          if (points.length < 3) return toast('红线至少需要 3 个拐点');
          const updated = { ...s.project, siteBoundary: structuredClone(points), updatedAt: Date.now() };
          await store.createProject(updated);
          toast('红线已保存');
        },
      }, '保存红线'),
      h('span', { class: 'muted', id: 'bd-info' }, ''),
    ),
  );

  function toCanvas(p: Vec2) {
    const rect = { minX: -20, minY: -20, maxX: 180, maxY: 150 };
    const sx = (canvas.width - 40) / (rect.maxX - rect.minX);
    const sy = (canvas.height - 40) / (rect.maxY - rect.minY);
    return { x: 20 + (p.x - rect.minX) * sx, y: canvas.height - 20 - (p.y - rect.minY) * sy };
  }
  function toWorld(cx: number, cy: number): Vec2 {
    const rect = { minX: -20, minY: -20, maxX: 180, maxY: 150 };
    const sx = (canvas.width - 40) / (rect.maxX - rect.minX);
    const sy = (canvas.height - 40) / (rect.maxY - rect.minY);
    return { x: (cx - 20) / sx + rect.minX, y: (canvas.height - 20 - cy) / sy + rect.minY };
  }
  function draw() {
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (points.length === 0) return;
    ctx.beginPath();
    points.forEach((p, i) => {
      const c = toCanvas(p);
      if (i === 0) ctx.moveTo(c.x, c.y);
      else ctx.lineTo(c.x, c.y);
    });
    if (points.length >= 3) ctx.closePath();
    ctx.fillStyle = 'rgba(37,99,235,0.12)';
    ctx.fill();
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    ctx.stroke();
    points.forEach((p, i) => {
      const c = toCanvas(p);
      ctx.beginPath();
      ctx.arc(c.x, c.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#2563eb';
      ctx.fill();
      ctx.fillStyle = '#1f2933';
      ctx.font = '11px sans-serif';
      ctx.fillText(String(i + 1), c.x + 6, c.y - 6);
    });
    document.getElementById('bd-info')!.textContent = `当前 ${points.length} 个拐点`;
  }
  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect();
    const cx = ((e.clientX - r.left) / r.width) * canvas.width;
    const cy = ((e.clientY - r.top) / r.height) * canvas.height;
    points.push(toWorld(cx, cy));
    draw();
  });
  canvas.addEventListener('dblclick', () => draw());
  queueMicrotask(draw);
  return card;
}

async function refreshList() {
  const el = document.getElementById('prj-list');
  if (!el) return;
  const projects = await storage.listProjects();
  if (projects.length === 0) {
    el.replaceChildren(h('div', { class: 'muted' }, '暂无已保存项目'));
    return;
  }
  el.replaceChildren(
    h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, '名称'), h('th', {}, '纬度'), h('th', {}, '经度'), h('th', {}, '时区'), h('th', {}, '操作'))),
      h('tbody', {}, ...projects.map((p) =>
        h('tr', {},
          h('td', {}, p.name),
          h('td', { class: 'num' }, p.latitude.toFixed(4)),
          h('td', { class: 'num' }, p.longitude.toFixed(4)),
          h('td', { class: 'num' }, `UTC${p.utcOffset >= 0 ? '+' : ''}${p.utcOffset}`),
          h('td', {}, h('button', {
            class: 'small',
            onclick: () => store.loadProject(p.id).then(() => toast(`已打开「${p.name}」`)),
          }, '打开')),
        ),
      )),
    ),
  );
}

function navigateToBuilding() {
  location.hash = '#/building';
}

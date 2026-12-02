/** 建筑建模页：矩形轮廓拉伸、层高层数编辑、周边已有楼录入、2D 平面预览 */
import { h } from '../dom';
import { toast } from '../dom';
import { store } from '../../state/store';
import { uid, deepClone } from '../../util/misc';
import type { Building, Vec2 } from '../../model/types';
import { polygonCentroid } from '../../geometry/geometry';

function rectFootprint(cx: number, cy: number, w: number, d: number): Vec2[] {
  const hx = w / 2;
  const hy = d / 2;
  return [
    { x: cx - hx, y: cy - hy }, { x: cx + hx, y: cy - hy },
    { x: cx + hx, y: cy + hy }, { x: cx - hx, y: cy + hy },
  ];
}

export function renderBuildingPage(): HTMLElement {
  const s = store.getState();
  const root = h('div', {});
  if (!s.project) return h('div', { class: 'empty' }, h('div', { class: 'big' }, '🏗'), '请先在「项目」页创建或打开项目');

  // ---- 新增建筑 ----
  const addCard = h('div', { class: 'card' },
    h('h2', {}, '新增建筑（轮廓拉伸）'),
    h('div', { class: 'grid-3' },
      fld('名称', numOrText('b-name', '住宅楼', 'text')),
      fld('中心 X（米，东向）', numInput('b-cx', '40')),
      fld('中心 Y（米，北向）', numInput('b-cy', '60')),
      fld('面宽 X（米）', numInput('b-w', '14')),
      fld('进深 Y（米）', numInput('b-d', '12')),
      fld('类型', (() => {
        const sel = h('select', { id: 'b-usage' },
          h('option', { value: 'residential' }, '住宅（受检）'),
          h('option', { value: 'existing' }, '周边已有楼'),
          h('option', { value: 'commercial' }, '商业配套'),
        ) as HTMLSelectElement;
        return sel;
      })()),
      fld('层数', numInput('b-floors', '6')),
      fld('层高（米）', numInput('b-fh', '3')),
    ),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', {
        onclick: () => {
          const name = (document.getElementById('b-name') as HTMLInputElement).value.trim() || '未命名建筑';
          const cx = num('b-cx'), cy = num('b-cy'), w = num('b-w'), d = num('b-d');
          const floors = Math.max(1, Math.round(num('b-floors')));
          const fh = num('b-fh');
          const usage = (document.getElementById('b-usage') as HTMLSelectElement).value as Building['usage'];
          if ([cx, cy, w, d, fh].some((v) => Number.isNaN(v)) || w <= 0 || d <= 0) return toast('尺寸不合法');
          const b: Building = {
            id: uid('b'), projectId: s.project!.id, name,
            footprint: rectFootprint(cx, cy, w, d), baseElevation: 0,
            floors, floorHeight: fh, usage,
            color: usage === 'existing' ? '#c9a7cf' : usage === 'commercial' ? '#e6b566' : '#7fb3d5',
          };
          store.addBuilding(b).then(() => toast(`已添加「${name}」，高 ${(floors * fh).toFixed(1)}m`));
        },
      }, '添加建筑'),
      h('span', { class: 'muted' }, '矩形轮廓沿 z 轴拉伸；复杂轮廓可在数据中编辑 footprint 顶点'),
    ),
  );
  root.append(addCard);

  // ---- 平面预览 ----
  const plan = h('canvas', { width: '720', height: '320', style: 'background:#f8fafc;border:1px solid var(--line);border-radius:8px' }) as HTMLCanvasElement;
  root.append(h('div', { class: 'card' }, h('h2', {}, '总平面（俯视，红框为地块红线）'), plan));
  drawPlan(plan, s);

  // ---- 建筑列表 ----
  const listCard = h('div', { class: 'card' }, h('h2', {}, `建筑列表（${s.buildings.length} 栋）`), h('div', { id: 'b-list' }));
  root.append(listCard);
  renderList();

  return root;

  function renderList() {
    const el = document.getElementById('b-list')!;
    if (s.buildings.length === 0) {
      el.replaceChildren(h('div', { class: 'muted' }, '暂无建筑，请在上方添加'));
      return;
    }
    el.replaceChildren(
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', {}, '名称'), h('th', {}, '类型'), h('th', { class: 'num' }, '层数'),
          h('th', { class: 'num' }, '层高'), h('th', { class: 'num' }, '总高(m)'), h('th', {}, '操作'),
        )),
        h('tbody', {}, ...s.buildings.map((b) => {
          const usageTag = b.usage === 'existing'
            ? h('span', { class: 'tag warn' }, '周边已有')
            : b.usage === 'commercial' ? h('span', { class: 'tag info' }, '商业') : h('span', { class: 'tag ok' }, '住宅');
          return h('tr', {},
            h('td', {}, b.name),
            h('td', {}, usageTag),
            h('td', { class: 'num' }, String(b.floors)),
            h('td', { class: 'num' }, b.floorHeight.toFixed(2)),
            h('td', { class: 'num' }, (b.floors * b.floorHeight).toFixed(1)),
            h('td', {}, h('div', { class: 'row' },
              h('button', { class: 'small ghost', onclick: () => editFloors(b) }, '改层数/层高'),
              h('button', { class: 'small danger', onclick: () => store.removeBuilding(b.id).then(() => toast(`已删除「${b.name}」`)) }, '删除'),
            )),
          );
        })),
      ),
    );
  }

  function editFloors(b: Building) {
    const floors = prompt(`修改「${b.name}」层数`, String(b.floors));
    if (floors === null) return;
    const fh = prompt(`修改「${b.name}」层高（米）`, String(b.floorHeight));
    if (fh === null) return;
    const nf = parseInt(floors, 10);
    const nfh = parseFloat(fh);
    if (!Number.isFinite(nf) || nf < 1 || !Number.isFinite(nfh) || nfh <= 0) return toast('输入不合法');
    store.updateBuilding(b.id, { floors: nf, floorHeight: nfh }).then(() => {
      toast(`「${b.name}」已更新为 ${nf} 层 × ${nfh}m，可在窗户分析页增量重算`);
      const cur = store.getState();
      drawPlan(plan, cur);
    });
  }
}

function drawPlan(canvas: HTMLCanvasElement, s: ReturnType<typeof store.getState>) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!s.project) return;
  const all = [...s.project.siteBoundary, ...s.buildings.flatMap((b) => b.footprint)];
  const minX = Math.min(...all.map((p) => p.x)) - 10;
  const maxX = Math.max(...all.map((p) => p.x)) + 10;
  const minY = Math.min(...all.map((p) => p.y)) - 10;
  const maxY = Math.max(...all.map((p) => p.y)) + 10;
  const sx = (canvas.width - 30) / (maxX - minX);
  const sy = (canvas.height - 30) / (maxY - minY);
  const sc = Math.min(sx, sy);
  const toC = (p: Vec2) => ({ x: 15 + (p.x - minX) * sc, y: canvas.height - 15 - (p.y - minY) * sc });

  const poly = (pts: Vec2[], fill: string, stroke: string) => {
    ctx.beginPath();
    pts.forEach((p, i) => { const c = toC(p); if (i === 0) ctx.moveTo(c.x, c.y); else ctx.lineTo(c.x, c.y); });
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke();
  };
  poly(s.project.siteBoundary, 'rgba(220,38,38,0.05)', '#dc2626');
  for (const b of s.buildings) {
    poly(b.footprint, b.usage === 'existing' ? 'rgba(201,167,207,0.5)' : 'rgba(127,179,213,0.55)', '#3b6ea5');
    const c = toC(polygonCentroid(b.footprint));
    ctx.fillStyle = '#1f2933';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${b.name} ${b.floors}F`, c.x, c.y);
  }
}

function fld(label: string, control: HTMLElement) {
  return h('div', { class: 'field' }, h('label', {}, label), control);
}
function numInput(id: string, value: string) {
  const el = h('input', { id, value }) as HTMLInputElement;
  el.type = 'number';
  el.step = '0.1';
  return el;
}
function numOrText(id: string, value: string, _t: string) {
  return h('input', { id, value });
}
function num(id: string) {
  return parseFloat((document.getElementById(id) as HTMLInputElement).value);
}

// 保留 deepClone 给未来自定义轮廓编辑
void deepClone;

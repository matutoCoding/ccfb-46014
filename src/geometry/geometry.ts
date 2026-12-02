/**
 * 几何内核：平面多边形工具 + 射线-拉伸棱柱求交（遮挡判定核心）。
 * 全部纯函数，不依赖 DOM/WebGL，可在 Worker 与测试中直接运行。
 */
import type { Vec2, Vec3 } from '../model/types';

// ---------- 基础向量 ----------

export const v2 = (x: number, y: number): Vec2 => ({ x, y });
export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

export function sub2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}
export function cross2(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}
export function dot2(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}
export function len2(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}
export function dist2(a: Vec2, b: Vec2): number {
  return len2(sub2(a, b));
}
export function scale2(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s };
}
export function add2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

/** 多边形有符号面积（逆时针为正），Shoelace 公式 */
export function polygonSignedArea(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

/** 多边形是否逆时针（面积 > 0） */
export function isCCW(poly: Vec2[]): boolean {
  return polygonSignedArea(poly) > 0;
}

/** 强制返回逆时针多边形 */
export function ensureCCW(poly: Vec2[]): Vec2[] {
  return isCCW(poly) ? poly : [...poly].reverse();
}

/** 多边形面积（绝对值，米²） */
export function polygonArea(poly: Vec2[]): number {
  return Math.abs(polygonSignedArea(poly));
}

/** 多边形质心 */
export function polygonCentroid(poly: Vec2[]): Vec2 {
  let cx = 0;
  let cy = 0;
  const a = polygonSignedArea(poly) * 2;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const f = p.x * q.y - q.x * p.y;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  return { x: cx / (3 * a) || 0, y: cy / (3 * a) || 0 };
}

/**
 * 点在多边形内（含边界），射线法。
 * 支持任意简单多边形（凸/凹均可）。
 */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > p.y !== yj > p.y &&
      p.x < ((xj - xi) * (p.y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  if (inside) return true;
  // 边界判定
  for (let i = 0; i < poly.length; i++) {
    if (pointOnSegment(p, poly[i], poly[(i + 1) % poly.length])) return true;
  }
  return false;
}

/** 点在线段上（含端点，容差 1mm） */
export function pointOnSegment(p: Vec2, a: Vec2, b: Vec2): boolean {
  const ab = sub2(b, a);
  const ap = sub2(p, a);
  const cross = Math.abs(cross2(ab, ap));
  const tol = 1e-3 * Math.max(1, len2(ab));
  if (cross > tol) return false;
  return (
    Math.min(a.x, b.x) - 1e-6 <= p.x &&
    p.x <= Math.max(a.x, b.x) + 1e-6 &&
    Math.min(a.y, b.y) - 1e-6 <= p.y &&
    p.y <= Math.max(a.y, b.y) + 1e-6
  );
}

/** 线段是否相交（含端点接触） */
export function segmentsIntersect(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): boolean {
  const d1 = cross2(sub2(q1, p1), sub2(p2, p1));
  const d2 = cross2(sub2(q2, p1), sub2(p2, p1));
  const d3 = cross2(sub2(p1, q1), sub2(q2, q1));
  const d4 = cross2(sub2(p2, q1), sub2(q2, q1));
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return (
    pointOnSegment(p1, q1, q2) ||
    pointOnSegment(p2, q1, q2) ||
    pointOnSegment(q1, p1, p2) ||
    pointOnSegment(q2, p1, p2)
  );
}

// ---------- 拉伸棱柱（建筑） ----------

export interface Prism {
  footprint: Vec2[];
  baseZ: number;
  topZ: number;
}

/** 建筑参数 -> 棱柱 */
export function toPrism(b: { footprint: Vec2[]; baseElevation: number; floors: number; floorHeight: number }): Prism {
  return {
    footprint: b.footprint,
    baseZ: b.baseElevation,
    topZ: b.baseElevation + b.floors * b.floorHeight,
  };
}

export interface Ray3 {
  origin: Vec3;
  /** 单位方向（朝向太阳） */
  dir: Vec3;
}

/**
 * 水平射线到达 footprint 包围球远侧的参数距离。
 * 用于把无限远投影裁剪成有限线段；射线背离 footprint 时返回非正值。
 */
function footprintReach(origin: Vec3, dir: Vec3, footprint: Vec2[]): number {
  const c = polygonCentroid(footprint);
  let radius = 0;
  for (const p of footprint) radius = Math.max(radius, dist2(p, c));
  // 原点到包围球近侧的投影距离，再加直径保证远端落在球外
  const ox = origin.x - c.x;
  const oy = origin.y - c.y;
  const along = ox * dir.x + oy * dir.y; // 负=朝向包围球
  return -along + radius * 2;
}

/**
 * 射线与拉伸棱柱求交。
 *
 * 原理：棱柱 = footprint 竖向拉伸至 [baseZ, topZ]。
 * 1. 先在 z 方向求射线处于棱柱高度区间内的参数段 [tZ0, tZ1]；
 * 2. 在该参数段内，射线在 xy 平面的投影是一条 2D 线段，
 *    与 footprint 多边形做"线段-多边形"包含/进出求交；
 * 3. 取最近的正参数交点。
 *
 * @returns 最近正交点的射线参数 t（无交点返回 null）
 */
export function rayPrismIntersection(ray: Ray3, prism: Prism): number | null {
  const { origin, dir } = ray;

  // 求射线处于棱柱高度区间 [baseZ, topZ] 内的参数段 [tLo, tHi]。
  let tLo = 0;
  let tHi = Number.POSITIVE_INFINITY;

  if (Math.abs(dir.z) < 1e-12) {
    // 水平射线：原点高度不在棱柱高度范围内则永不可能相交
    if (origin.z < prism.baseZ - 1e-9 || origin.z > prism.topZ + 1e-9) return null;
    // 水平方向无远端平面约束，用 footprint 包围盒给投影一个有限上界
    tHi = footprintReach(origin, dir, prism.footprint);
    if (!(tHi > 0)) return null;
  } else {
    const tBase = (prism.baseZ - origin.z) / dir.z;
    const tTop = (prism.topZ - origin.z) / dir.z;
    const tEnter = Math.min(tBase, tTop);
    const tExit = Math.max(tBase, tTop);
    tLo = Math.max(0, tEnter);
    tHi = tExit;
    if (tHi <= 0 || tLo > tHi) return null;
  }
  return intersectFootprint(ray, prism.footprint, tLo, tHi);
}

/**
 * 在射线高度位于棱柱 z 带内的参数区间 [tLo, tHi] 中，
 * 求投影进入 footprint 的最近正参数。
 * 直接对每条多边形边做世界坐标射线求交，避免参数归一化带来的歧义。
 */
function intersectFootprint(ray: Ray3, footprint: Vec2[], tLo: number, tHi: number): number | null {
  const { origin, dir } = ray;
  const at = (t: number): Vec2 => ({ x: origin.x + dir.x * t, y: origin.y + dir.y * t });

  // 有限上界（来自 z 顶/底面）；水平射线无 z 约束，用包围球给有限上界
  const hi = Number.isFinite(tHi)
    ? tHi
    : tLo + footprintReach(origin, dir, footprint);
  if (!(hi > tLo)) return null;

  // 区间起点投影已在 footprint 内
  if (pointInPolygon(at(tLo), footprint)) {
    // tLo>0 说明射线在 z 带边界处进入（穿过顶/底面后已在楼内），构成遮挡；
    // tLo≈0 表示测点本身在楼内，属自身建筑，外部已用 exclude 排除。
    return tLo > 1e-9 ? tLo : null;
  }

  const a = at(tLo);
  const b = at(hi);
  let best: number | null = null;
  for (let i = 0; i < footprint.length; i++) {
    const c = footprint[i];
    const d = footprint[(i + 1) % footprint.length];
    const u = segmentRayParam(a, b, c, d); // u∈[0,1] 为投影段上的位置
    if (u === null) continue;
    const worldT = tLo + u * (hi - tLo);
    if (worldT > 1e-9 && (best === null || worldT < best)) best = worldT;
  }
  return best;
}

/**
 * 线段 ab 与线段 cd 的交点在 ab 上的参数 t∈[0,1]，无交点返回 null。
 */
function segmentRayParam(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number | null {
  const r = sub2(b, a);
  const s = sub2(d, c);
  const denom = cross2(r, s);
  if (Math.abs(denom) < 1e-12) return null; // 平行
  const ca = sub2(c, a);
  const t = cross2(ca, s) / denom;
  const u = cross2(ca, r) / denom;
  if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) return t;
  return null;
}

/** 轴对齐包围盒（2D） */
export interface AABB2 {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function footprintAABB(footprint: Vec2[]): AABB2 {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of footprint) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * 2D 射线（原点 + 单位方向）与 AABB 的 slab 求交。
 * @returns 最近正参数 t；不相交返回 null
 */
export function rayAABB2(ox: number, oy: number, dx: number, dy: number, box: AABB2): number | null {
  let tmin = 0;
  let tmax = Number.POSITIVE_INFINITY;

  if (Math.abs(dx) < 1e-12) {
    if (ox < box.minX || ox > box.maxX) return null;
  } else {
    let t1 = (box.minX - ox) / dx;
    let t2 = (box.maxX - ox) / dx;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (Math.abs(dy) < 1e-12) {
    if (oy < box.minY || oy > box.maxY) return null;
  } else {
    let t1 = (box.minY - oy) / dy;
    let t2 = (box.maxY - oy) / dy;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  return tmin > 1e-9 ? tmin : (tmax > 1e-9 ? 0 : null);
}

/**
 * 点（窗上测点）是否被任意棱柱遮挡阳光。
 * 先用 AABB slab 测试廉价剔除绝大多数棱柱，再对候选做精确多边形求交。
 * @param excludeBuildingId 自身建筑不参与自遮挡（外墙窗不会被本楼内部挡住）
 */
export function isPointShaded(
  point: Vec3,
  sunDir: Vec3,
  prisms: { id: string; prism: Prism; box?: AABB2 }[],
  excludeBuildingId?: string,
): boolean {
  const ray: Ray3 = { origin: point, dir: sunDir };
  for (const { id, prism, box } of prisms) {
    if (id === excludeBuildingId) continue;
    // 一级剔除：2D 射线与 footprint 包围盒不相交则跳过精确求交
    const aabb = box ?? footprintAABB(prism.footprint);
    if (rayAABB2(point.x, point.y, sunDir.x, sunDir.y, aabb) === null) continue;
    const t = rayPrismIntersection(ray, prism);
    if (t !== null) return true;
  }
  return false;
}

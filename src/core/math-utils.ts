/** 二维/三维几何与数值工具(纯函数,无 DOM 依赖) */
import type { Vec2, Vec3 } from './types';

export const v2 = (x: number, y: number): Vec2 => ({ x, y });
export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

export const sub2 = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const add2 = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const scale2 = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const len2 = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist2 = (a: Vec2, b: Vec2): number => len2(sub2(a, b));
export const norm2 = (a: Vec2): Vec2 => {
  const l = len2(a) || 1;
  return { x: a.x / l, y: a.y / l };
};
/** 二维叉积 z 分量 */
export const cross2 = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const dot2 = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;

export const sub3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const add3 = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const scale3 = (a: Vec3, s: number): Vec3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot3 = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const len3 = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const norm3 = (a: Vec3): Vec3 => {
  const l = len3(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

/** 多边形面积(鞋带公式),逆时针为正 */
export function polygonArea(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += cross2(a, b);
  }
  return s / 2;
}

/** 多边形质心 */
export function polygonCentroid(poly: Vec2[]): Vec2 {
  let cx = 0;
  let cy = 0;
  let a0 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const f = cross2(a, b);
    a0 += f;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
  }
  a0 *= 0.5;
  if (Math.abs(a0) < 1e-9) {
    const n = poly.length;
    return { x: poly.reduce((s, p) => s + p.x, 0) / n, y: poly.reduce((s, p) => s + p.y, 0) / n };
  }
  return { x: cx / (6 * a0), y: cy / (6 * a0) };
}

/** 点在多边形内(含边界),射线法 */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  if (inside) return true;
  return pointOnPolygonEdge(p, poly);
}

export function pointOnPolygonEdge(p: Vec2, poly: Vec2[], tol = 1e-6): boolean {
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ab = sub2(b, a);
    const ap = sub2(p, a);
    const t = dot2(ap, ab) / (dot2(ab, ab) || 1);
    if (t < -tol || t > 1 + tol) continue;
    const proj = add2(a, scale2(ab, Math.min(1, Math.max(0, t))));
    if (dist2(proj, p) <= tol) return true;
  }
  return false;
}

/** 线段与线段相交(不含共线),返回交点或 null */
export function segmentIntersection(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const r = sub2(b, a);
  const s = sub2(d, c);
  const denom = cross2(r, s);
  if (Math.abs(denom) < 1e-12) return null;
  const t = cross2(sub2(c, a), s) / denom;
  const u = cross2(sub2(c, a), r) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return add2(a, scale2(r, t));
}

/** 多边形是否自相交 */
export function polygonSelfIntersects(poly: Vec2[]): boolean {
  const n = poly.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || i === (j + 1) % n) continue;
      const c = poly[j];
      const d = poly[(j + 1) % n];
      // 相邻边跳过
      if (Math.abs(j - i) === 1 || (i === 0 && j === n - 1)) continue;
      if (segmentIntersection(a, b, c, d)) return true;
    }
  }
  return false;
}

/** 射线(原点 o,方向 d)与轴对齐包围盒求交,slab 法,返回近远参数 t */
export function rayAABB(
  o: Vec3,
  d: Vec3,
  min: Vec3,
  max: Vec3,
): { tmin: number; tmax: number } | null {
  let tmin = -Infinity;
  let tmax = Infinity;
  const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];
  for (const ax of axes) {
    if (Math.abs(d[ax]) < 1e-10) {
      if (o[ax] < min[ax] || o[ax] > max[ax]) return null;
    } else {
      let t1 = (min[ax] - o[ax]) / d[ax];
      let t2 = (max[ax] - o[ax]) / d[ax];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
    }
  }
  if (tmax < Math.max(0, tmin)) return null;
  return { tmin, tmax };
}

/** AABB */
export interface AABB {
  min: Vec3;
  max: Vec3;
}

export function buildingAABB(
  footprint: Vec2[],
  baseElevation: number,
  height: number,
): AABB {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of footprint) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return {
    min: { x: minX, y: minY, z: baseElevation },
    max: { x: maxX, y: maxY, z: baseElevation + height },
  };
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function uid(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
}

/** 角度差(归一到 -180~180) */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

export const degToRad = (d: number): number => (d * Math.PI) / 180;
export const radToDeg = (r: number): number => (r * 180) / Math.PI;

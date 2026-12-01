/**
 * 多边形三角化 —— 耳切法(ear clipping),支持凸/凹简单多边形,不支持孔洞。
 * 建筑轮廓通常为简单多边形,性能足够;返回索引三元组数组。
 */
import type { Vec2 } from './types';
import { cross2, sub2 } from './math-utils';

export function triangulate(points: Vec2[]): number[] {
  const n = points.length;
  if (n < 3) return [];
  if (n === 3) return [0, 1, 2];

  const indices = points.map((_, i) => i);
  // 逆时针顶点序;若顺时针则反转,保证耳判定方向一致
  let area = 0;
  for (let i = 0; i < n; i++) {
    area += cross2(points[i], points[(i + 1) % n]);
  }
  if (area < 0) indices.reverse();

  const triangles: number[] = [];
  let guard = indices.length * indices.length;
  let i = 0;
  while (indices.length > 3 && guard-- > 0) {
    const ii = indices[i];
    const jj = indices[(i + 1) % indices.length];
    const kk = indices[(i + 2) % indices.length];
    if (isEar(ii, jj, kk, indices, points)) {
      triangles.push(ii, jj, kk);
      indices.splice((i + 1) % indices.length, 1);
      i = 0;
    } else {
      i = (i + 1) % indices.length;
    }
  }
  if (indices.length === 3) {
    triangles.push(indices[0], indices[1], indices[2]);
  }
  return triangles;
}

function isEar(u: number, v: number, w: number, ring: number[], pts: Vec2[]): boolean {
  const a = pts[u];
  const b = pts[v];
  const c = pts[w];
  // 反向角(凹点)不能成耳
  if (cross2(sub2(b, a), sub2(c, b)) <= 1e-12) return false;
  for (const idx of ring) {
    if (idx === u || idx === v || idx === w) continue;
    if (pointInTri(pts[idx], a, b, c)) return false;
  }
  return true;
}

function pointInTri(p: Vec2, a: Vec2, b: Vec2, c: Vec2[] | Vec2): boolean {
  const cc = c as Vec2;
  const d1 = sign(p, a, b);
  const d2 = sign(p, b, cc);
  const d3 = sign(p, cc, a);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function sign(p: Vec2, a: Vec2, b: Vec2): number {
  return (p.x - b.x) * (a.y - b.y) - (a.x - b.x) * (p.y - b.y);
}

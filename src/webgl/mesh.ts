/**
 * 把拉伸棱柱（footprint + 高度）烘焙成 WebGL 三角网格。
 * 包含顶面、底面与各侧面，输出 interleaved 顶点（position + normal）。
 */
import type { Vec2, Vec3 } from '../model/types';
import { sub2, cross2, len2 } from '../geometry/geometry';

export interface Mesh {
  /** x,y,z, nx,ny,nz 交错 */
  vertices: Float32Array;
  vertexCount: number;
}

export interface PrismMeshInput {
  footprint: Vec2[];
  baseZ: number;
  topZ: number;
}

export function buildPrismMesh(input: PrismMeshInput): Mesh {
  const { footprint, baseZ, topZ } = input;
  const data: number[] = [];
  const push = (p: Vec3, n: Vec3) => data.push(p.x, p.y, p.z, n.x, n.y, n.z);

  // ---- 侧面（每个 footprint 边一个四边形，拆 2 三角形）----
  for (let i = 0; i < footprint.length; i++) {
    const a = footprint[i];
    const b = footprint[(i + 1) % footprint.length];
    const edge = sub2(b, a);
    const el = len2(edge) || 1;
    // 外法线：CCW 多边形的边方向顺时针旋转 90°（x,y)->(y,-x)
    const n: Vec3 = { x: edge.y / el, y: -edge.x / el, z: 0 };

    const b0: Vec3 = { x: a.x, y: a.y, z: baseZ };
    const b1: Vec3 = { x: b.x, y: b.y, z: baseZ };
    const t1: Vec3 = { x: b.x, y: b.y, z: topZ };
    const t0: Vec3 = { x: a.x, y: a.y, z: topZ };
    // 两个三角形，绕序使外法线朝前
    push(b0, n); push(b1, n); push(t1, n);
    push(b0, n); push(t1, n); push(t0, n);
  }

  // ---- 顶面（扇形三角化，法线 +z）----
  const up: Vec3 = { x: 0, y: 0, z: 1 };
  const c = centroid(footprint);
  const cTop: Vec3 = { x: c.x, y: c.y, z: topZ };
  for (let i = 0; i < footprint.length; i++) {
    const a = footprint[i];
    const b = footprint[(i + 1) % footprint.length];
    push(cTop, up);
    push({ x: a.x, y: a.y, z: topZ }, up);
    push({ x: b.x, y: b.y, z: topZ }, up);
  }

  // ---- 底面（法线 -z），阴影深度需要闭合体 ----
  const down: Vec3 = { x: 0, y: 0, z: -1 };
  const cBase: Vec3 = { x: c.x, y: c.y, z: baseZ };
  for (let i = 0; i < footprint.length; i++) {
    const a = footprint[i];
    const b = footprint[(i + 1) % footprint.length];
    push(cBase, down);
    push({ x: b.x, y: b.y, z: baseZ }, down);
    push({ x: a.x, y: a.y, z: baseZ }, down);
  }

  return { vertices: new Float32Array(data), vertexCount: data.length / 6 };
}

function centroid(poly: Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p.x;
    y += p.y;
  }
  return { x: x / poly.length, y: y / poly.length };
}

/** 地面网格（带边界的平面），法线 +z */
export function buildGroundMesh(width: number, depth: number, center: Vec2): Mesh {
  const hx = width / 2;
  const hy = depth / 2;
  const up: Vec3 = { x: 0, y: 0, z: 1 };
  const p = [
    { x: center.x - hx, y: center.y - hy, z: 0 },
    { x: center.x + hx, y: center.y - hy, z: 0 },
    { x: center.x + hx, y: center.y + hy, z: 0 },
    { x: center.x - hx, y: center.y + hy, z: 0 },
  ];
  const data: number[] = [];
  const push = (v: Vec3) => data.push(v.x, v.y, v.z, up.x, up.y, up.z);
  push(p[0]); push(p[1]); push(p[2]);
  push(p[0]); push(p[2]); push(p[3]);
  return { vertices: new Float32Array(data), vertexCount: 6 };
}

/** 红线/轮廓线网格（GL_LINES 用，仅位置） */
export function buildLineLoop(points: Vec2[], z: number): Float32Array {
  const data: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    data.push(a.x, a.y, z, b.x, b.y, z);
  }
  return new Float32Array(data);
}

// 避免未使用告警（cross2 保留给凹多边形法线扩展）
void cross2;

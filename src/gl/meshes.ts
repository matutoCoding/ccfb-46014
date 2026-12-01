/** 网格数据生成:建筑轮廓拉伸、地面、红线、窗面片 */
import type { Vec2, Vec3 } from '../core/types';
import { triangulate } from '../core/triangulate';

export interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

function emptyMesh(): Mesh {
  return { positions: new Float32Array(0), normals: new Float32Array(0), indices: new Uint32Array(0) };
}

/**
 * 轮廓拉伸:底面(baseZ)到顶面(topZ),生成墙面 + 顶盖 + 底盖。
 * 法线为面法线(平面着色),保证阴影轮廓硬边。
 */
export function extrudeFootprint(footprint: Vec2[], baseZ: number, topZ: number): Mesh {
  const n = footprint.length;
  if (n < 3) return emptyMesh();
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];

  const pushV = (p: Vec2, z: number, nx: number, ny: number, nz: number) => {
    pos.push(p.x, p.y, z);
    nor.push(nx, ny, nz);
  };

  // 墙面:每条边两个三角形,4 个顶点
  for (let i = 0; i < n; i++) {
    const a = footprint[i];
    const b = footprint[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    // 逆时针多边形外法线
    const nx = dy / len;
    const ny = -dx / len;
    const base = pos.length / 3;
    pushV(a, baseZ, nx, ny, 0);
    pushV(b, baseZ, nx, ny, 0);
    pushV(b, topZ, nx, ny, 0);
    pushV(a, topZ, nx, ny, 0);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  // 顶盖:耳切三角化,法线 +z
  const capTris = triangulate(footprint);
  const topStart = pos.length / 3;
  for (const p of footprint) pushV(p, topZ, 0, 0, 1);
  for (let t = 0; t < capTris.length; t += 3) {
    idx.push(topStart + capTris[t], topStart + capTris[t + 1], topStart + capTris[t + 2]);
  }
  // 底盖:法线 -z(缠绕反转)
  const botStart = pos.length / 3;
  for (const p of footprint) pushV(p, baseZ, 0, 0, -1);
  for (let t = 0; t < capTris.length; t += 3) {
    idx.push(botStart + capTris[t + 2], botStart + capTris[t + 1], botStart + capTris[t]);
  }

  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nor),
    indices: new Uint32Array(idx),
  };
}

/** 地面网格(单位尺寸,由 model 矩阵缩放平移) */
export function groundMesh(size: number): Mesh {
  const h = size / 2;
  const positions = new Float32Array([
    -h, -h, 0,
     h, -h, 0,
     h,  h, 0,
    -h,  h, 0,
  ]);
  const normals = new Float32Array([
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
  ]);
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
  return { positions, normals, indices };
}

/** 红线:沿多边形的线段(用细三角带模拟,这里返回线框顶点,渲染时 LINES) */
export function redLinePositions(poly: Vec2[], z = 0.15): Float32Array {
  const out: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    out.push(a.x, a.y, z, b.x, b.y, z);
  }
  return new Float32Array(out);
}

/** 窗面片(四边形,角点已含外法线微偏移) */
export function windowMesh(corners: [Vec3, Vec3, Vec3, Vec3]): Mesh {
  const positions = new Float32Array([
    ...corners[0].x !== undefined ? [
      corners[0].x, corners[0].y, corners[0].z,
      corners[1].x, corners[1].y, corners[1].z,
      corners[2].x, corners[2].y, corners[2].z,
      corners[0].x, corners[0].y, corners[0].z,
      corners[2].x, corners[2].y, corners[2].z,
      corners[3].x, corners[3].y, corners[3].z,
    ] : [],
  ]);
  const normals = new Float32Array(18);
  return { positions, normals, indices: new Uint32Array([0, 1, 2, 3, 4, 5]) };
}

/** 等时线采样网格:覆盖场地的地面三角网格 */
export function isoGridMesh(minX: number, minY: number, cellSize: number, cols: number, rows: number): Mesh {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      pos.push(minX + i * cellSize, minY + j * cellSize, 0.02);
      nor.push(0, 0, 1);
    }
  }
  const stride = cols + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i;
      idx.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), indices: new Uint32Array(idx) };
}

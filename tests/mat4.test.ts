import { describe, expect, it } from 'vitest';
import {
  mat4Identity,
  mat4Multiply,
  mat4Ortho,
  mat4Perspective,
  mat4LookAt,
  sunViewMatrix,
} from '../src/webgl/mat4';

/** 用矩阵变换一个齐次点 */
function transform(m: Float32Array, x: number, y: number, z: number): [number, number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
    m[3] * x + m[7] * y + m[11] * z + m[15],
  ];
}

describe('WebGL 矩阵数学（shadow map 正确性基础）', () => {
  it('单位矩阵保持点不变', () => {
    expect(transform(mat4Identity(), 3, -2, 5)).toEqual([3, -2, 5, 1]);
  });

  it('矩阵乘法满足结合律（与逐次变换等价）', () => {
    const a = mat4Perspective(Math.PI / 4, 1.5, 0.1, 100);
    const b = mat4Ortho(-10, 10, -10, 10, 0.1, 50);
    const c = mat4LookAt({ x: 5, y: 5, z: 10 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    const lhs = mat4Multiply(mat4Multiply(a, b), c);
    const rhs = mat4Multiply(a, mat4Multiply(b, c));
    for (let i = 0; i < 16; i++) expect(lhs[i]).toBeCloseTo(rhs[i], 6);
  });

  it('lookAt：相机在 +z 看向原点时，原点被映射到视图 -z 方向', () => {
    const view = mat4LookAt({ x: 0, y: 0, z: 20 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    const [, , z] = transform(view, 0, 0, 0);
    // 视图空间中目标点 z = -距离
    expect(z).toBeCloseTo(-20, 6);
  });

  it('正交投影把包围盒角点映射到 NDC [-1,1]', () => {
    const proj = mat4Ortho(-50, 50, -40, 40, 0.1, 200);
    const corner = transform(proj, 50, 40, -0.1);
    expect(corner[0]).toBeCloseTo(1, 6);
    expect(corner[1]).toBeCloseTo(1, 6);
  });

  it('太阳视图矩阵：太阳方向上的眼睛看向场景中心', () => {
    const sunDir = { x: 0, y: -0.8, z: 0.6 }; // 南方上空
    const center = { x: 10, y: 20, z: 0 };
    const view = sunViewMatrix(sunDir, center, 100);
    // 中心点在视图空间中位于相机正前方（z 负），x/y 近似 0
    const [x, y, z] = transform(view, center.x, center.y, center.z);
    expect(Math.abs(x)).toBeLessThan(1e-6);
    expect(Math.abs(y)).toBeLessThan(1e-6);
    expect(z).toBeLessThan(0);
  });

  it('透视投影近大远小：更远的点 NDC z 更接近 1', () => {
    const proj = mat4Perspective(Math.PI / 3, 1, 1, 100);
    const near = transform(proj, 0, 0, -2);
    const far = transform(proj, 0, 0, -50);
    // 透视除法后的 z
    const zn = near[2] / near[3];
    const zf = far[2] / far[3];
    expect(zf).toBeGreaterThan(zn);
  });
});

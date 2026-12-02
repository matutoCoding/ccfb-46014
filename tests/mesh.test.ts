import { describe, expect, it } from 'vitest';
import { buildPrismMesh, buildGroundMesh, buildLineLoop } from '../src/webgl/mesh';

const square = [
  { x: -5, y: -5 }, { x: 5, y: -5 }, { x: 5, y: 5 }, { x: -5, y: 5 },
];

describe('WebGL 网格烘焙', () => {
  it('四棱柱顶点数 = 侧面(4边×2三角×3) + 顶/底(各4三角×3)', () => {
    const mesh = buildPrismMesh({ footprint: square, baseZ: 0, topZ: 18 });
    // 侧面 24 + 顶面 12 + 底面 12 = 48
    expect(mesh.vertexCount).toBe(48);
    expect(mesh.vertices.length).toBe(48 * 6);
  });

  it('所有顶点 z 落在 [baseZ, topZ] 区间', () => {
    const mesh = buildPrismMesh({ footprint: square, baseZ: 3, topZ: 21 });
    for (let i = 0; i < mesh.vertexCount; i++) {
      const z = mesh.vertices[i * 6 + 2];
      expect(z).toBeGreaterThanOrEqual(3);
      expect(z).toBeLessThanOrEqual(21);
    }
  });

  it('南墙（y 最小边）侧面法线朝南（-y）', () => {
    const mesh = buildPrismMesh({ footprint: square, baseZ: 0, topZ: 10 });
    // 第一个侧面对应 footprint 第一条边 (-5,-5)->(5,-5)（南墙）
    const nx = mesh.vertices[3];
    const ny = mesh.vertices[4];
    const nz = mesh.vertices[5];
    expect(nx).toBeCloseTo(0, 6);
    expect(ny).toBeCloseTo(-1, 6);
    expect(nz).toBeCloseTo(0, 6);
  });

  it('凹多边形棱柱也能生成网格且顶点数自洽', () => {
    const L = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 },
      { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 },
    ];
    const mesh = buildPrismMesh({ footprint: L, baseZ: 0, topZ: 9 });
    // 6 边：侧面 6×6=36，顶/底各 6×3=18，共 72
    expect(mesh.vertexCount).toBe(72);
  });

  it('地面网格法线朝上（+z）', () => {
    const g = buildGroundMesh(100, 80, { x: 0, y: 0 });
    expect(g.vertexCount).toBe(6);
    expect(g.vertices[5]).toBeCloseTo(1, 6);
  });

  it('红线 line loop 顶点对数 = 多边形顶点数', () => {
    const lines = buildLineLoop(square, 0.1);
    expect(lines.length / 3).toBe(square.length * 2);
  });
});

import { describe, expect, it } from 'vitest';
import {
  polygonArea,
  isCCW,
  ensureCCW,
  pointInPolygon,
  pointOnSegment,
  segmentsIntersect,
  rayPrismIntersection,
  isPointShaded,
  toPrism,
  polygonCentroid,
} from '../src/geometry/geometry';
import type { Vec2, Vec3 } from '../src/model/types';

const square = (cx: number, cy: number, size: number): Vec2[] => {
  const h = size / 2;
  // 逆时针正方形
  return [
    { x: cx - h, y: cy - h },
    { x: cx + h, y: cy - h },
    { x: cx + h, y: cy + h },
    { x: cx - h, y: cy + h },
  ];
};

describe('多边形基础', () => {
  it('正方形面积与朝向', () => {
    const p = square(0, 0, 10);
    expect(polygonArea(p)).toBeCloseTo(100, 9);
    expect(isCCW(p)).toBe(true);
    expect(isCCW([...p].reverse())).toBe(false);
  });

  it('ensureCCW 幂等', () => {
    const p = square(0, 0, 4);
    expect(ensureCCW([...p].reverse())).toEqual(p);
    expect(ensureCCW(p)).toBe(p);
  });

  it('凹多边形质心', () => {
    const L: Vec2[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 4 },
      { x: 4, y: 4 },
      { x: 4, y: 10 },
      { x: 0, y: 10 },
    ];
    const c = polygonCentroid(ensureCCW(L));
    expect(c.x).toBeGreaterThan(0);
    expect(c.y).toBeGreaterThan(0);
    expect(c.x).toBeLessThan(5);
  });
});

describe('点在多边形内', () => {
  const p = square(10, 10, 8); // x,y ∈ [6,14]

  it('内部/外部判定', () => {
    expect(pointInPolygon({ x: 10, y: 10 }, p)).toBe(true);
    expect(pointInPolygon({ x: 0, y: 0 }, p)).toBe(false);
    expect(pointInPolygon({ x: 14.001, y: 10 }, p)).toBe(false);
  });

  it('边界点算在内', () => {
    expect(pointInPolygon({ x: 6, y: 10 }, p)).toBe(true);
    expect(pointOnSegment({ x: 7, y: 6 }, { x: 6, y: 6 }, { x: 14, y: 6 })).toBe(true);
  });

  it('凹 L 形多边形凹槽点在外部', () => {
    const L: Vec2[] = ensureCCW([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 4 },
      { x: 4, y: 4 },
      { x: 4, y: 10 },
      { x: 0, y: 10 },
    ]);
    expect(pointInPolygon({ x: 8, y: 8 }, L)).toBe(false); // 凹槽
    expect(pointInPolygon({ x: 2, y: 2 }, L)).toBe(true);
  });
});

describe('线段相交', () => {
  it('交叉与平行', () => {
    expect(
      segmentsIntersect({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 }),
    ).toBe(true);
    expect(
      segmentsIntersect({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }),
    ).toBe(false);
  });
});

describe('射线-棱柱求交', () => {
  // 棱柱：10×10 平面，高 30m，位于原点
  const prism = toPrism({ footprint: square(0, 0, 10), baseElevation: 0, floors: 10, floorHeight: 3 });

  it('水平射向棱柱正面应命中', () => {
    const ray = { origin: { x: 0, y: -20, z: 10 }, dir: { x: 0, y: 1, z: 0 } };
    const t = rayPrismIntersection(ray, prism);
    expect(t).not.toBeNull();
    expect(t).toBeCloseTo(15, 6); // 从 y=-20 到 y=-5
  });

  it('射线高于棱柱顶部时不命中', () => {
    const ray = { origin: { x: 0, y: -20, z: 40 }, dir: { x: 0, y: 1, z: 0 } };
    expect(rayPrismIntersection(ray, prism)).toBeNull();
  });

  it('背离棱柱的射线不命中', () => {
    const ray = { origin: { x: 0, y: -20, z: 10 }, dir: { x: 0, y: -1, z: 0 } };
    expect(rayPrismIntersection(ray, prism)).toBeNull();
  });

  it('俯射阳光（dir.z>0）从地面测点射向空中棱柱，命中侧面', () => {
    // 测点在棱柱北侧 y=8，太阳在南方：射线朝南(-y)且向上
    const dir: Vec3 = { x: 0, y: -Math.SQRT1_2, z: Math.SQRT1_2 };
    const ray = { origin: { x: 0, y: 8, z: 1.5 }, dir };
    const t = rayPrismIntersection(ray, prism);
    expect(t).not.toBeNull();
    // 命中北立面 y=5：t*SQRT1_2 = 3 => t≈4.243
    expect(t).toBeCloseTo(3 / Math.SQRT1_2, 4);
  });
});

describe('建筑遮挡物理场景', () => {
  // 南楼：中心 (0,-20)，10m 见方，高 30m；窗在其北侧的北楼 (0,0)
  const southPrism = {
    id: 'south',
    prism: toPrism({ footprint: square(0, -20, 10), baseElevation: 0, floors: 10, floorHeight: 3 }),
  };
  const prisms = [southPrism];

  it('北楼低窗、太阳低角度时被南侧南楼挡住', () => {
    // 射线=测点指向太阳：太阳在南方低空 => 朝南(-y)且略向上，高度角约 10°
    const lowSun: Vec3 = { x: 0, y: -0.985, z: 0.174 };
    expect(isPointShaded({ x: 0, y: 0, z: 1.5 }, lowSun, prisms)).toBe(true);
  });

  it('太阳升高到越过南楼屋顶后不再遮挡', () => {
    // 南楼高 30m、窗高 1.5m，水平距南楼北立面 15m；
    // 临界高度角 atan((30-1.5)/15)≈62.2°，取 70° 必然越过屋顶
    const highSun: Vec3 = {
      x: 0,
      y: -Math.cos((70 * Math.PI) / 180),
      z: Math.sin((70 * Math.PI) / 180),
    };
    expect(isPointShaded({ x: 0, y: 0, z: 1.5 }, highSun, prisms)).toBe(false);
  });

  it('侧向上偏离南楼轮廓的阳光不被挡', () => {
    // 朝西南方向，投影从南楼侧面绕过
    const sideSun: Vec3 = { x: -0.9, y: -0.4, z: 0.174 };
    const l = Math.hypot(sideSun.x, sideSun.y, sideSun.z);
    sideSun.x /= l;
    sideSun.y /= l;
    sideSun.z /= l;
    expect(isPointShaded({ x: 0, y: 0, z: 1.5 }, sideSun, prisms)).toBe(false);
  });

  it('排除自身建筑 id 后不产生自遮挡误判', () => {
    const selfPrism = {
      id: 'self',
      prism: toPrism({ footprint: square(0, 0, 10), baseElevation: 0, floors: 10, floorHeight: 3 }),
    };
    const sun: Vec3 = { x: 0, y: 1, z: 0.2 };
    expect(isPointShaded({ x: 0, y: -4.9, z: 10 }, sun, [selfPrism], 'self')).toBe(false);
  });
});

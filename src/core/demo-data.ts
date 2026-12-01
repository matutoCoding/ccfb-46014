/**
 * 测试小区生成器:12 栋拟建住宅楼 + 3 栋周边既有建筑,含地块红线。
 * 排布为典型北方行列式小区:南北 3 排、每排 4 栋,南低北高形成可观测遮挡。
 */
import type { Building, Project, Vec2 } from '../core/types';
import { uid } from '../core/math-utils';

/** 矩形轮廓(中心点 + 长边沿 x、宽沿 y) */
function rectFootprint(cx: number, cy: number, length: number, depth: number): Vec2[] {
  return [
    { x: cx - length / 2, y: cy - depth / 2 },
    { x: cx + length / 2, y: cy - depth / 2 },
    { x: cx + length / 2, y: cy + depth / 2 },
    { x: cx - length / 2, y: cy + depth / 2 },
  ];
}

export interface DemoSite {
  project: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>;
  buildings: Array<Omit<Building, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>>;
}

export function buildDemoSite(): DemoSite {
  // 地块红线:约 320m × 260m 的不规则多边形
  const redLine: Vec2[] = [
    { x: -170, y: -135 },
    { x: 160, y: -135 },
    { x: 168, y: -60 },
    { x: 160, y: 130 },
    { x: -165, y: 132 },
    { x: -172, y: 20 },
  ];

  const project: Omit<Project, 'id' | 'createdAt' | 'updatedAt'> = {
    name: '示例小区·槐荫里(15 栋)',
    latitude: 36.6512, // 济南
    longitude: 117.1201,
    tzOffsetHours: 8,
    redLine,
    siteBounds: { minX: -200, minY: -160, maxX: 200, maxY: 160 },
    note: '自动生成的测试小区:12 栋拟建 + 3 栋周边既有,行列式布局',
  };

  const buildings: Array<Omit<Building, 'id' | 'projectId' | 'createdAt' | 'updatedAt'>> = [];
  const length = 48;
  const depth = 14;
  const cols = [-110, -36, 38, 112];
  // 三排:南排(前排,y 负)6 层洋房 → 中排 11 层 → 北排 18 层高层
  const rows = [
    { y: -85, floors: 6, floorHeight: 3.0 },
    { y: 0, floors: 11, floorHeight: 2.95 },
    { y: 85, floors: 18, floorHeight: 2.9 },
  ];
  let seq = 1;
  for (const r of rows) {
    for (const cx of cols) {
      // 少量错位与高度变化,产生差异化遮挡
      const offsetX = seq % 3 === 0 ? 6 : 0;
      const extra = seq % 4 === 0 ? 1 : 0;
      buildings.push({
        name: `${r.floors}层住宅楼 ${seq}#`,
        kind: 'proposed',
        footprint: rectFootprint(cx + offsetX, r.y, length, depth),
        baseElevation: 0,
        floorHeight: r.floorHeight,
        floors: r.floors + extra,
        parapet: 1.1,
      });
      seq++;
    }
  }

  // 3 栋周边既有高层(地块外,可能在低角度阳光时遮挡前排)
  const existing: Array<{ name: string; cx: number; cy: number; len: number; dep: number; floors: number; fh: number }> = [
    { name: '周边既有 A 座(26F)', cx: -120, cy: 200, len: 60, dep: 18, floors: 26, fh: 2.9 },
    { name: '周边既有 B 座(24F)', cx: 40, cy: 205, len: 55, dep: 18, floors: 24, fh: 2.9 },
    { name: '周边既有 C 座(22F)', cx: 210, cy: 30, len: 50, dep: 16, floors: 22, fh: 3.0 },
  ];
  for (const e of existing) {
    buildings.push({
      name: e.name,
      kind: 'existing',
      footprint: rectFootprint(e.cx, e.cy, e.len, e.dep),
      baseElevation: 0,
      floorHeight: e.fh,
      floors: e.floors,
      parapet: 1.2,
    });
  }

  return { project, buildings };
}

/** 落库(注入 id/时间戳) */
export function instantiateDemo(projectId: string) {
  const demo = buildDemoSite();
  const now = Date.now();
  const buildings: Building[] = demo.buildings.map((b) => ({
    ...b,
    id: uid('b'),
    projectId,
    createdAt: now,
    updatedAt: now,
  }));
  return buildings;
}

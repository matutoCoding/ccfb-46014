/**
 * 演示小区数据生成器：12 栋内部住宅楼 + 3 栋周边已有楼。
 * 布局为南北两排各 6 栋的常见板式小区，周边楼布置在用地东/西/南外侧，
 * 用于制造真实的互相遮挡与"周边已有楼"录入场景。
 *
 * 坐标系：x 东、y 北（米），原点取地块西南角附近。
 */
import type { Building, Project, WindowSpec, Vec2 } from '../model/types';
import { generateWindowsOnWall } from '../geometry/window';

export interface DemoDataset {
  project: Project;
  buildings: Building[];
  windows: WindowSpec[];
}

/** 矩形 footprint（逆时针），给定中心与长宽 */
function rectFootprint(cx: number, cy: number, widthX: number, depthY: number): Vec2[] {
  const hx = widthX / 2;
  const hy = depthY / 2;
  return [
    { x: cx - hx, y: cy - hy },
    { x: cx + hx, y: cy - hy },
    { x: cx + hx, y: cy + hy },
    { x: cx - hx, y: cy + hy },
  ];
}

/**
 * 为一栋矩形平面住宅楼，在南北两面外墙上自动布窗。
 * 南墙（y 最小边）方向东->西、北墙（y 最大边）方向西->东，
 * 保证外法线分别朝南(-y)/朝北(+y)。
 */
function windowsForRectBuilding(
  projectId: string,
  b: Building,
  windowsPerFloor: number,
): WindowSpec[] {
  const fp = b.footprint;
  const minY = Math.min(...fp.map((p) => p.y));
  const maxY = Math.max(...fp.map((p) => p.y));
  const minX = Math.min(...fp.map((p) => p.x));
  const maxX = Math.max(...fp.map((p) => p.x));

  const common = {
    projectId,
    floors: b.floors,
    floorHeight: b.floorHeight,
    windowsPerFloor,
    windowWidth: 1.8,
    windowHeight: 1.5,
    sillAboveFloor: 0.9,
  };

  const south = generateWindowsOnWall({
    ...common,
    buildingId: b.id,
    // CCW footprint：南墙(minY)西->东，北墙(maxY)东->西，外法线用顺时针90°
    wallStart: { x: minX, y: minY },
    wallEnd: { x: maxX, y: minY },
    roomPrefix: `${b.name}-南`,
    idPrefix: `${b.id}-S`,
  });
  const north = generateWindowsOnWall({
    ...common,
    buildingId: b.id,
    wallStart: { x: maxX, y: maxY },
    wallEnd: { x: minX, y: maxY },
    roomPrefix: `${b.name}-北`,
    idPrefix: `${b.id}-N`,
  });
  return [...south, ...north];
}

export function buildDemoDataset(): DemoDataset {
  const projectId = 'demo-community';
  const now = Date.now();

  const project: Project = {
    id: projectId,
    name: '阳光里示范小区（12 栋住宅 + 3 栋周边）',
    // 北京某地块
    latitude: 39.9042,
    longitude: 116.4074,
    utcOffset: 8,
    // 地块红线：160m × 130m 矩形（逆时针）
    siteBoundary: [
      { x: 0, y: 0 },
      { x: 160, y: 0 },
      { x: 160, y: 130 },
      { x: 0, y: 130 },
    ],
    createdAt: now,
    updatedAt: now,
    note: '内置演示数据：南排 6 栋 11 层、北排 6 栋 6 层，周边 3 栋高层已有楼。',
  };

  const buildings: Building[] = [];
  // 南排 6 栋：11 层（33m），x 方向等距，楼体 14×12
  const southXs = [15, 41, 67, 93, 119, 145];
  southXs.forEach((x, i) => {
    buildings.push({
      id: `S${i + 1}`,
      projectId,
      name: `南${i + 1}#楼`,
      footprint: rectFootprint(x, 28, 14, 12),
      baseElevation: 0,
      floors: 11,
      floorHeight: 3,
      usage: 'residential',
      color: '#7fb3d5',
    });
  });

  // 北排 6 栋：6 层（18m），与南排错位布置
  const northXsAll = [16, 42, 68, 94, 120, 146].map((x) => x + 6);
  northXsAll.forEach((x, i) => {
    buildings.push({
      id: `N${i + 1}`,
      projectId,
      name: `北${i + 1}#楼`,
      footprint: rectFootprint(x, 92, 14, 12),
      baseElevation: 0,
      floors: 6,
      floorHeight: 3,
      usage: 'residential',
      color: '#a9d18e',
    });
  });

  // 周边 3 栋已有高层（usage=existing），位于地块外侧
  const existing: Array<{ id: string; name: string; cx: number; cy: number; floors: number }> = [
    { id: 'E1', name: '周边·东塔', cx: 185, cy: 70, floors: 26 },
    { id: 'E2', name: '周边·西塔', cx: -22, cy: 60, floors: 24 },
    { id: 'E3', name: '周边·南塔', cx: 80, cy: -28, floors: 22 },
  ];
  existing.forEach((e) => {
    buildings.push({
      id: e.id,
      projectId,
      name: e.name,
      footprint: rectFootprint(e.cx, e.cy, 18, 16),
      baseElevation: 0,
      floors: e.floors,
      floorHeight: 3,
      usage: 'existing',
      color: '#c9a7cf',
    });
  });

  // 内部 12 栋住宅布窗（每面每层 3 扇），周边已有楼不布窗
  const windows: WindowSpec[] = [];
  for (const b of buildings) {
    if (b.usage !== 'residential') continue;
    windows.push(...windowsForRectBuilding(projectId, b, 3));
  }

  return { project, buildings, windows };
}

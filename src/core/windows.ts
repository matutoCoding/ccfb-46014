/**
 * 窗户自动排布:沿建筑每条立面( footprint 的边),按楼层与横向间距生成窗记录。
 * 满窗判定以窗面四角点为采样点(GB 50180:窗面全部获得直射日照计为该窗日照)。
 */
import type { Building, WindowRecord, WindowSettings, Vec2, Vec3 } from './types';
import { angleDiff, len2, norm2, sub2, uid } from './math-utils';

/** 立面朝向角(正北顺时针,度):由边方向(沿轮廓逆时针)推外法线 */
export function edgeFacingDeg(a: Vec2, b: Vec2): number {
  const dir = norm2(sub2(b, a));
  // 逆时针多边形的外法线 = 边方向顺时针转 90°:(dy, -dx)
  const nx = dir.y;
  const ny = -dir.x;
  return ((Math.atan2(nx, ny) * 180) / Math.PI + 360) % 360;
}

export function buildingHeight(b: Building): number {
  return b.floorHeight * b.floors + b.parapet;
}

export function generateWindows(building: Building, settings: WindowSettings): WindowRecord[] {
  const out: WindowRecord[] = [];
  const fp = building.footprint;
  const h = buildingHeight(building);

  for (let e = 0; e < fp.length; e++) {
    const a = fp[e];
    const b = fp[(e + 1) % fp.length];
    const edgeLen = len2(sub2(b, a));
    if (edgeLen < 1) continue;
    const facing = edgeFacingDeg(a, b);

    if (settings.facingFilter && settings.facingFilter.length > 0) {
      const ok = settings.facingFilter.some(
        (f) => Math.abs(angleDiff(facing, f)) <= settings.facingTolerance,
      );
      if (!ok) continue;
    }

    const dir = norm2(sub2(b, a));
    // 外法线(水平)
    const normal: Vec3 = { x: dir.y, y: -dir.x, z: 0 };
    // 窗沿边方向的横向基准
    const usable = edgeLen - 2 * settings.edgeMargin;
    const slotPitch = settings.windowWidth + settings.horizontalGap;
    const slotCount = Math.max(0, Math.floor((usable + settings.horizontalGap) / slotPitch));
    const startOffset =
      settings.edgeMargin + (usable - (slotCount * settings.windowWidth + (slotCount - 1) * settings.horizontalGap)) / 2;

    for (let floor = settings.startFloor; floor <= building.floors; floor++) {
      const floorBaseZ = building.baseElevation + (floor - 1) * building.floorHeight;
      const sillZ = floorBaseZ + settings.sillHeight;
      const topZ = sillZ + settings.windowHeight;
      if (topZ > building.baseElevation + h) continue;

      for (let s = 0; s < slotCount; s++) {
        const off = startOffset + s * slotPitch;
        const p0: Vec2 = { x: a.x + dir.x * off, y: a.y + dir.y * off };
        const p1: Vec2 = {
          x: a.x + dir.x * (off + settings.windowWidth),
          y: a.y + dir.y * (off + settings.windowWidth),
        };
        // 四角:窗台两端 + 窗顶两端,沿外法线微偏移避免与墙面共面 z-fighting
        const eps = 0.03;
        const corners: [Vec3, Vec3, Vec3, Vec3] = [
          { x: p0.x + normal.x * eps, y: p0.y + normal.y * eps, z: sillZ },
          { x: p1.x + normal.x * eps, y: p1.y + normal.y * eps, z: sillZ },
          { x: p1.x + normal.x * eps, y: p1.y + normal.y * eps, z: topZ },
          { x: p0.x + normal.x * eps, y: p0.y + normal.y * eps, z: topZ },
        ];
        out.push({
          id: uid('win'),
          buildingId: building.id,
          edgeIndex: e,
          floorNo: floor,
          slotIndex: s,
          sillHeight: settings.sillHeight,
          height: settings.windowHeight,
          width: settings.windowWidth,
          corners,
          normal,
          unit: `${building.name}-${floor}层-${s + 1}号`,
        });
      }
    }
  }
  return out;
}

/** 默认窗设置(住宅常用值,米) */
export function defaultWindowSettings(projectId: string): WindowSettings {
  return {
    id: uid('ws'),
    projectId,
    sillHeight: 0.9,
    windowHeight: 1.5,
    windowWidth: 1.8,
    horizontalGap: 1.2,
    edgeMargin: 1.0,
    startFloor: 2,
    facingFilter: null,
    facingTolerance: 25,
  };
}

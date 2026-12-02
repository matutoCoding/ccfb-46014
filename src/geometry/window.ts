/**
 * 窗户几何：由墙段与窗台/窗顶标高生成窗平面四角与满窗判定测点。
 * 满窗日照按 GB 50180 约定，在窗平面取 4 角 + 中心共 5 个测点，
 * 全部见太阳才算该时刻"满窗有日照"。
 */
import type { Vec2, Vec3, WindowOrientation, WindowSpec } from '../model/types';
import { add2, dist2, scale2, sub2 } from './geometry';

export interface WindowGeometry {
  spec: WindowSpec;
  /** 墙面外法线（水平单位向量，指向室外） */
  outwardNormal: Vec2;
  /** 窗平面四角（3D，逆时针，从室外看） */
  corners: { sill0: Vec3; sill1: Vec3; head0: Vec3; head1: Vec3 };
  /** 满窗判定 5 测点：4 角 + 中心 */
  samplePoints: Vec3[];
  /** 窗平面中心 */
  center: Vec3;
}

const ORIENTATIONS: WindowOrientation[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** 由外法线方位角（度，自北顺时针）归八方位 */
export function classifyOrientation(azimuthDeg: number): WindowOrientation {
  const normalized = ((azimuthDeg % 360) + 360) % 360;
  const idx = Math.round(normalized / 45) % 8;
  return ORIENTATIONS[idx];
}

/**
 * 计算单扇窗的几何信息。
 * 墙段方向 wallStart->wallEnd，外法线取墙段逆时针旋转 90°
 * （footprint 为逆时针多边形时，该方向即指向室外）。
 */
export function buildWindowGeometry(spec: WindowSpec): WindowGeometry {
  const wallDir = sub2(spec.wallEnd, spec.wallStart);
  const wallLen = dist2(spec.wallStart, spec.wallEnd);
  const along = scale2(wallDir, 1 / wallLen);
  // 外法线：CCW footprint 边方向顺时针 90°（x,y)->(y,-x)，指向室外
  const outwardNormal: Vec2 = { x: along.y, y: -along.x };

  const base = add2(spec.wallStart, scale2(along, spec.offsetAlong));
  const end = add2(base, scale2(along, spec.width));

  const sill0: Vec3 = { x: base.x, y: base.y, z: spec.sillHeight };
  const sill1: Vec3 = { x: end.x, y: end.y, z: spec.sillHeight };
  const head0: Vec3 = { x: base.x, y: base.y, z: spec.headHeight };
  const head1: Vec3 = { x: end.x, y: end.y, z: spec.headHeight };
  const center: Vec3 = {
    x: (base.x + end.x) / 2,
    y: (base.y + end.y) / 2,
    z: (spec.sillHeight + spec.headHeight) / 2,
  };
  const samplePoints: Vec3[] = [sill0, sill1, head0, head1, center];

  return { spec, outwardNormal, corners: { sill0, sill1, head0, head1 }, samplePoints, center };
}

/**
 * 批量在建筑某一面外墙上布置窗户。
 * 按开间均匀排布，自动生成房号与朝向。
 */
export function generateWindowsOnWall(params: {
  projectId: string;
  buildingId: string;
  wallStart: Vec2;
  wallEnd: Vec2;
  floors: number;
  floorHeight: number;
  /** 每层窗数 */
  windowsPerFloor: number;
  /** 窗宽/窗高（米） */
  windowWidth: number;
  windowHeight: number;
  /** 窗台相对本层楼面高度（米） */
  sillAboveFloor: number;
  /** 房号前缀，如 "1#-东" */
  roomPrefix: string;
  idPrefix: string;
}): WindowSpec[] {
  const {
    projectId,
    buildingId, wallStart, wallEnd, floors, floorHeight,
    windowsPerFloor, windowWidth, windowHeight, sillAboveFloor, roomPrefix, idPrefix,
  } = params;
  const wallLen = dist2(wallStart, wallEnd);
  const along = scale2(sub2(wallEnd, wallStart), 1 / wallLen);
  const normal = { x: along.y, y: -along.x };
  const normalAz = (Math.atan2(normal.x, normal.y) * 180) / Math.PI;
  const orientation = classifyOrientation(normalAz);

  // 均匀分布的窗中心位置
  const gap = (wallLen - windowsPerFloor * windowWidth) / (windowsPerFloor + 1);
  const windows: WindowSpec[] = [];
  for (let f = 1; f <= floors; f++) {
    for (let k = 0; k < windowsPerFloor; k++) {
      const offsetAlong = gap + k * (windowWidth + gap);
      const floorBase = (f - 1) * floorHeight;
      windows.push({
        id: `${idPrefix}-f${f}-w${k + 1}`,
        projectId,
        buildingId,
        wallStart,
        wallEnd,
        offsetAlong,
        width: windowWidth,
        sillHeight: floorBase + sillAboveFloor,
        headHeight: floorBase + sillAboveFloor + windowHeight,
        floor: f,
        roomLabel: `${roomPrefix}-${f}层-${k + 1}号`,
        orientation,
      });
    }
  }
  return windows;
}

/**
 * 领域模型 —— 全部持久化到 IndexedDB 的数据结构
 * 坐标系:站心 ENU,单位米。x=东, y=北, z=天顶;项目原点为地块参考经纬度处。
 */

export type Vec2 = { x: number; y: number };
export type Vec3 = { x: number; y: number; z: number };

export interface Project {
  id: string;
  name: string;
  /** 项目原点(地块参考点)经纬度,东经/北纬为正 */
  latitude: number;
  longitude: number;
  /** UTC 偏移小时,东八区 = 8 */
  tzOffsetHours: number;
  /** 地块红线(闭合多边形,首尾点可不重复),米 */
  redLine: Vec2[];
  /** 场地范围(米),用于相机取景与等时线网格边界 */
  siteBounds: { minX: number; minY: number; maxX: number; maxY: number };
  createdAt: number;
  updatedAt: number;
  note?: string;
}

export type BuildingKind = 'proposed' | 'existing';

export interface Building {
  id: string;
  projectId: string;
  name: string;
  kind: BuildingKind;
  /** 首层平面轮廓(闭合多边形,米,相对项目原点) */
  footprint: Vec2[];
  /** 首层地面标高(米),坡地场景用,默认 0 */
  baseElevation: number;
  /** 层高(米) */
  floorHeight: number;
  /** 层数 */
  floors: number;
  /** 檐口/女儿墙附加高度(米) */
  parapet: number;
  color?: string;
  createdAt: number;
  updatedAt: number;
}

export type SolarTermKey = 'dahan' | 'dongzhi' | 'custom';

export interface SolarParams {
  id: string;
  projectId: string;
  termKey: SolarTermKey;
  /** 自定义日期(termKey=custom 时生效) */
  customDate: { year: number; month: number; day: number };
  /** 分析起始/结束钟表小时(含),默认 8~16 */
  startHour: number;
  endHour: number;
  /** 采样间隔(分钟),默认 1;GB 审查常用 1 分钟 */
  intervalMinutes: number;
  /** 满窗日照达标时长(分钟),大寒 2h=120,冬至 1h=60 */
  targetMinutes: number;
  /** 是否计入蒙气差(日出日落附近),默认否(几何日照) */
  useRefraction: boolean;
  /** 太阳高度角截止角(度),低于此角不参与统计,默认 0 */
  minElevationDeg: number;
}

/** 窗:由所属建筑立面 + 楼层 + 横向序号定位 */
export interface WindowRecord {
  id: string;
  buildingId: string;
  /** 立面序号( footprint 边的索引) */
  edgeIndex: number;
  /** 楼层(1 起) */
  floorNo: number;
  /** 同立面同层横向序号 */
  slotIndex: number;
  /** 窗台相对该层地面高度(米) */
  sillHeight: number;
  /** 窗高(米) */
  height: number;
  /** 窗宽(米) */
  width: number;
  /** 窗面四个角点(米,世界坐标),含窗台与窗顶 */
  corners: [Vec3, Vec3, Vec3, Vec3];
  /** 窗面外法线(水平),单位向量 */
  normal: Vec3;
  /** 户/单元标识,用于报告逐户汇总 */
  unit: string;
}

/** 窗的分析设置 */
export interface WindowSettings {
  id: string;
  projectId: string;
  /** 窗台高(米) */
  sillHeight: number;
  /** 窗高(米) */
  windowHeight: number;
  /** 窗宽(米) */
  windowWidth: number;
  /** 窗间墙宽(米) */
  horizontalGap: number;
  /** 立面两端边距(米) */
  edgeMargin: number;
  /** 从第几层开始布窗(底商架空场景) */
  startFloor: number;
  /** 仅在这些朝向的立面布窗(度,正北顺时针;空=全部立面) */
  facingFilter: number[] | null;
  /** 朝向匹配容差(度) */
  facingTolerance: number;
}

export interface WindowAnalysisResult {
  windowId: string;
  /** 满窗累计日照(分钟) */
  sunMinutes: number;
  /** 是否达标 */
  pass: boolean;
  /** 逐采样点明细(可选,用于详情) */
  litSamples?: number[];
}

export interface AnalysisSnapshot {
  id: string;
  projectId: string;
  params: SolarParams;
  computedAt: number;
  /** 全量重算还是增量 */
  mode: 'full' | 'incremental';
  results: WindowAnalysisResult[];
  /** 等时线网格(行优先),值为该格点日照分钟数 */
  isoGrid: {
    minX: number;
    minY: number;
    cellSize: number;
    cols: number;
    rows: number;
    minutes: Float32Array;
  };
  /** 本次计算耗时(毫秒) */
  elapsedMs: number;
}

export interface ReportRecord {
  id: string;
  projectId: string;
  snapshotId: string;
  createdAt: number;
  name: string;
}

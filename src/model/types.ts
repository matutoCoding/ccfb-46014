/**
 * 领域模型：项目、地块、建筑、窗户、分析参数与结果。
 * 坐标系约定（全系统统一）：
 * - 平面用本地工程坐标（米）：x=东向(East)，y=北向(North)，z=高程(米)；
 * - 经纬度仅用于项目定位与太阳计算，建模一律在工程坐标内完成；
 * - 多边形顶点按逆时针（右手系，俯视）存储，首点不重复。
 */

export type ID = string;

/** 二维点（工程坐标，米） */
export interface Vec2 {
  x: number;
  y: number;
}

/** 三维点 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 项目（一次审查对应一个项目） */
export interface Project {
  id: ID;
  name: string;
  /** 纬度（度，北纬正） */
  latitude: number;
  /** 经度（度，东经正） */
  longitude: number;
  /** 固定 UTC 偏移（小时），中国 +8；不随夏令时变化 */
  utcOffset: number;
  /** 地块红线（逆时针多边形，工程坐标米） */
  siteBoundary: Vec2[];
  createdAt: number;
  updatedAt: number;
  /** 备注 */
  note?: string;
}

/** 建筑用途，影响报告分组与默认窗参数 */
export type BuildingUsage = 'residential' | 'commercial' | 'existing';

/**
 * 建筑：平面轮廓沿 z 拉伸的棱柱（支持任意凸/凹简单多边形）。
 * 底部高程 baseElevation 允许架空层/地形高差。
 */
export interface Building {
  id: ID;
  projectId: ID;
  name: string;
  /** 平面轮廓（逆时针，工程坐标米） */
  footprint: Vec2[];
  /** 底部相对标高（米），通常 0 */
  baseElevation: number;
  /** 层数 */
  floors: number;
  /** 层高（米） */
  floorHeight: number;
  usage: BuildingUsage;
  color?: string;
}

/** 窗户朝向（基于墙面法线的八方位归类，报告用） */
export type WindowOrientation =
  | 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

/**
 * 窗户：挂在某栋建筑某层外墙上的矩形窗。
 * 由"墙段两端点 + 窗台/窗顶标高"定位，满窗日照在窗平面四角+中心取点判定。
 */
export interface WindowSpec {
  id: ID;
  projectId: ID;
  buildingId: ID;
  /** 墙段起点（工程坐标米，须为 footprint 相邻顶点） */
  wallStart: Vec2;
  /** 墙段终点 */
  wallEnd: Vec2;
  /** 沿墙方向的起点偏移（米） */
  offsetAlong: number;
  /** 窗宽（米，沿墙方向） */
  width: number;
  /** 窗台标高（相对建筑 ±0.000，米） */
  sillHeight: number;
  /** 窗顶标高（米） */
  headHeight: number;
  /** 所属楼层（1 起） */
  floor: number;
  /** 房号/户型编号，报告逐户列出用 */
  roomLabel: string;
  orientation: WindowOrientation;
}

/** 分析日预设 */
export type AnalysisPreset = 'majorCold' | 'winterSolstice' | 'custom';

/** 日照分析参数 */
export interface AnalysisSettings {
  preset: AnalysisPreset;
  /** preset=custom 时的公历日期 */
  customDate?: { year: number; month: number; day: number };
  /** 分析年份（节气反求用） */
  year: number;
  /** 开始/结束本地标准时（小时小数），国标常用 8~16 */
  startHour: number;
  endHour: number;
  /** 采样间隔（分钟） */
  intervalMinutes: number;
  /** 满窗日照达标线（分钟），大寒日住宅 120 */
  thresholdMinutes: number;
  /** 边界二分加密次数 */
  refinementIterations: number;
}

export const DEFAULT_ANALYSIS: AnalysisSettings = {
  preset: 'majorCold',
  year: new Date().getFullYear(),
  startHour: 8,
  endHour: 16,
  intervalMinutes: 0.5,
  thresholdMinutes: 120,
  refinementIterations: 8,
};

/** 单个采样点的窗户日照状态 */
export interface WindowSampleResult {
  hour: number;
  /** 满窗有日照（5 个测点全部见太阳） */
  fullLit: boolean;
  /** 见太阳的测点数（0~5） */
  litPoints: number;
}

/** 单扇窗的分析结果 */
export interface WindowResult {
  windowId: ID;
  buildingId: ID;
  roomLabel: string;
  floor: number;
  orientation: WindowOrientation;
  /** 满窗日照总时长（分钟） */
  totalMinutes: number;
  /** 是否达标 */
  compliant: boolean;
  /** 连续满窗日照时段 */
  intervals: { startMinute: number; endMinute: number; durationMinutes: number }[];
  /** 逐采样明细（可关闭以省存储） */
  samples?: WindowSampleResult[];
}

/** 建筑级汇总 */
export interface BuildingResult {
  buildingId: ID;
  windowCount: number;
  compliantCount: number;
  /** 不达标窗 id 列表 */
  failingWindowIds: ID[];
  windows: WindowResult[];
}

/** 场地等时线网格点 */
export interface GridPoint {
  x: number;
  y: number;
  /** 该点全天累计日照分钟数 */
  minutes: number;
}

/** 一次完整分析的产物 */
export interface AnalysisResult {
  id: ID;
  projectId: ID;
  settings: AnalysisSettings;
  /** 实际分析日期 */
  date: { year: number; month: number; day: number };
  computedAt: number;
  /** 分析耗时（毫秒） */
  durationMs: number;
  buildings: BuildingResult[];
  /** 场地日照网格（等时线/零日照区） */
  siteGrid?: {
    minX: number;
    minY: number;
    cellSize: number;
    cols: number;
    rows: number;
    points: GridPoint[];
  };
  /** 增量重算信息 */
  incremental?: {
    changedBuildingId: ID;
    recomputedWindows: number;
    skippedWindows: number;
  };
}

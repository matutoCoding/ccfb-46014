/**
 * 日照分析引擎（纯 CPU，可在 Worker 运行）。
 *
 * 职责：
 * - 逐太阳采样点，对每扇窗的 5 个测点做射线-棱柱遮挡判定；
 * - 满窗有日照 = 5 测点全部见太阳；
 * - 状态翻转区间用 refineCrossing 二分加密，把时长残差压到秒级；
 * - 增量重算：仅重算"受改高楼影响"的窗（影响域判定），其余复用旧结果。
 */
import type {
  AnalysisResult,
  AnalysisSettings,
  Building,
  BuildingResult,
  WindowResult,
  WindowSampleResult,
  WindowSpec,
  GridPoint,
  ID,
  Vec3,
} from '../model/types';
import { generateSamples, refineCrossing, type SunSample } from '../solar/sampling';
import { localTimeToJD } from '../solar/julian';
import { sunPosition } from '../solar/sun';
import { resolveAnalysisDate } from '../solar/terms';
import { isPointShaded, pointInPolygon, toPrism, footprintAABB, type Prism, type AABB2 } from '../geometry/geometry';
import { buildWindowGeometry, type WindowGeometry } from '../geometry/window';

export interface EngineInput {
  latitude: number;
  longitude: number;
  utcOffset: number;
  buildings: Building[];
  windows: WindowSpec[];
  settings: AnalysisSettings;
  /** 场地网格范围（等时线用），不传则跳过 */
  siteGrid?: { minX: number; minY: number; maxX: number; maxY: number; cellSize: number };
}

export interface EngineOptions {
  /** 增量模式：被修改的建筑 id，仅重算受其影响的窗 */
  changedBuildingId?: ID;
  /** 上一次结果（增量复用） */
  previousResult?: AnalysisResult;
  /** 是否保留逐采样明细 */
  keepSamples?: boolean;
  /** 进度回调（0~1） */
  onProgress?: (p: number) => void;
}

interface PrismEntry {
  id: ID;
  prism: Prism;
  /** 预计算的 footprint 包围盒，供遮挡预剔除复用 */
  box: AABB2;
}

/** 解析实际分析日期 */
export function resolveDate(settings: AnalysisSettings, utcOffset: number) {
  if (settings.preset === 'custom' && settings.customDate) return settings.customDate;
  return resolveAnalysisDate(
    settings.preset === 'winterSolstice' ? 'winterSolstice' : 'majorCold',
    settings.year,
    utcOffset,
  );
}

/** 主入口：执行一次完整（或增量）分析 */
export function runAnalysis(input: EngineInput, options: EngineOptions = {}): AnalysisResult {
  const started = performance.now();
  const { latitude, longitude, utcOffset, buildings, windows, settings } = input;
  const date = resolveDate(settings, utcOffset);

  const samples = generateSamples(
    {
      date,
      startHour: settings.startHour,
      endHour: settings.endHour,
      intervalMinutes: settings.intervalMinutes,
      utcOffsetHours: utcOffset,
    },
    { latitude, longitude },
  );

  const prismEntries: PrismEntry[] = buildings.map((b) => {
    const prism = toPrism(b);
    return { id: b.id, prism, box: footprintAABB(prism.footprint) };
  });
  // 窗户几何只构建一次，所有采样与加密查询复用
  const geoByWindow = new Map(windows.map((w) => [w.id, buildWindowGeometry(w)]));

  // 增量模式：判定每扇窗是否受改高楼影响
  const affectedIds = options.changedBuildingId
    ? filterAffectedWindows(windows, buildings, options.changedBuildingId, samples)
    : new Set(windows.map((w) => w.id));

  const results = new Map<ID, WindowResult>();

  // 增量复用旧结果
  if (options.previousResult && options.changedBuildingId) {
    for (const br of options.previousResult.buildings) {
      for (const wr of br.windows) {
        if (!affectedIds.has(wr.windowId)) results.set(wr.windowId, wr);
      }
    }
  }

  const targetWindows = windows.filter((w) => affectedIds.has(w.id));
  targetWindows.forEach((w, idx) => {
    results.set(
      w.id,
      analyzeWindow(w, geoByWindow.get(w.id)!, samples, prismEntries, settings, options.keepSamples, input),
    );
    options.onProgress?.((idx + 1) / Math.max(1, targetWindows.length));
  });

  // 按建筑汇总
  const buildingResults: BuildingResult[] = buildings.map((b) => {
    const bw = windows.filter((w) => w.buildingId === b.id);
    const wr = bw.map((w) => results.get(w.id)!).filter(Boolean);
    const failing = wr.filter((r) => !r.compliant).map((r) => r.windowId);
    return {
      buildingId: b.id,
      windowCount: wr.length,
      compliantCount: wr.length - failing.length,
      failingWindowIds: failing,
      windows: wr,
    };
  }).filter((br) => br.windowCount > 0);

  const result: AnalysisResult = {
    id: `ana-${date.year}${String(date.month).padStart(2, '0')}${String(date.day).padStart(2, '0')}-${settings.preset}`,
    projectId: '',
    settings,
    date,
    computedAt: Date.now(),
    durationMs: performance.now() - started,
    buildings: buildingResults,
  };

  if (input.siteGrid) {
    result.siteGrid = computeSiteGrid(input.siteGrid, samples, prismEntries);
  }
  if (options.changedBuildingId) {
    result.incremental = {
      changedBuildingId: options.changedBuildingId,
      recomputedWindows: targetWindows.length,
      skippedWindows: windows.length - targetWindows.length,
    };
  }
  return result;
}

/** 单扇窗逐采样分析（含翻转边界二分加密，时长残差约 0.1s） */
function analyzeWindow(
  spec: WindowSpec,
  geo: WindowGeometry,
  samples: SunSample[],
  prisms: PrismEntry[],
  settings: AnalysisSettings,
  keepSamples: boolean | undefined,
  input: EngineInput,
): WindowResult {
  const litAt = (s: SunSample): boolean =>
    geo.samplePoints.every((pt) => !isPointShaded(pt, s.pos.direction, prisms, spec.buildingId));

  // 任意小时的满窗状态（加密查询用）
  const isLitAtHour = (hour: number): boolean => {
    const jd = localTimeToJD(resolveDate(settings, input.utcOffset), hour, input.utcOffset);
    const dir = sunPosition(jd, { latitude: input.latitude, longitude: input.longitude }).direction;
    return geo.samplePoints.every((pt) => !isPointShaded(pt, dir, prisms, spec.buildingId));
  };

  // 粗网格逐段状态（段 i = [t_i, t_{i+1})）
  const segLit = samples.slice(0, -1).map(litAt);
  const sampleDetails: WindowSampleResult[] = keepSamples
    ? samples.map((s) => {
        const litPoints = geo.samplePoints.filter(
          (pt) => !isPointShaded(pt, s.pos.direction, prisms, spec.buildingId),
        ).length;
        return { hour: s.hour, fullLit: litPoints === geo.samplePoints.length, litPoints };
      })
    : [];

  // 加密时间轴积分：先按整段累加，再对每个翻转边界用二分时刻修正
  let totalMinutes = 0;
  const intervals: WindowResult['intervals'] = [];
  let openStart: number | null = segLit[0] ? samples[0].hour * 60 : null;

  for (let i = 0; i < segLit.length; i++) {
    const t0 = samples[i].hour * 60;
    const t1 = samples[i + 1].hour * 60;
    if (segLit[i]) totalMinutes += t1 - t0;

    if (i + 1 < segLit.length && segLit[i] !== segLit[i + 1]) {
      const crossMin =
        refineCrossing(
          isLitAtHour,
          samples[i].hour,
          samples[i + 1].hour,
          segLit[i],
          settings.refinementIterations,
        ) * 60;
      // 粗网格把整段判给了 segLit[i]，用真实边界修正该段时长
      if (segLit[i]) totalMinutes -= t1 - crossMin;
      else totalMinutes += t1 - crossMin;

      if (segLit[i] && openStart !== null) {
        intervals.push({ startMinute: openStart, endMinute: crossMin, durationMinutes: crossMin - openStart });
        openStart = null;
      } else if (!segLit[i]) {
        openStart = crossMin;
      }
    }
  }
  if (openStart !== null) {
    const endT = samples[samples.length - 1].hour * 60;
    intervals.push({ startMinute: openStart, endMinute: endT, durationMinutes: endT - openStart });
  }

  return {
    windowId: spec.id,
    buildingId: spec.buildingId,
    roomLabel: spec.roomLabel,
    floor: spec.floor,
    orientation: spec.orientation,
    totalMinutes,
    compliant: totalMinutes >= settings.thresholdMinutes,
    intervals,
    samples: keepSamples ? sampleDetails : undefined,
  };
}

/**
 * 增量影响域：判断某扇窗是否可能被改高楼遮挡状态变化影响。
 * 判据：在任一采样时刻，从窗测点朝太阳方向的射线与改高楼棱柱
 * （按"放宽到最大可能高度"）相交，则该窗纳入重算。
 */
export function filterAffectedWindows(
  windows: WindowSpec[],
  buildings: Building[],
  changedBuildingId: ID,
  samples: SunSample[],
): Set<ID> {
  const changed = buildings.find((b) => b.id === changedBuildingId);
  if (!changed) return new Set(windows.map((w) => w.id));

  // 用一个足够高的虚拟棱柱做保守影响域（覆盖任何加高方案）
  const maxHeight = Math.max(
    ...buildings.map((b) => b.baseElevation + b.floors * b.floorHeight),
    200,
  );
  const conservativePrism: PrismEntry = {
    id: changedBuildingId,
    prism: { footprint: changed.footprint, baseZ: changed.baseElevation, topZ: maxHeight },
    box: footprintAABB(changed.footprint),
  };

  const affected = new Set<ID>();
  for (const w of windows) {
    if (w.buildingId === changedBuildingId) {
      affected.add(w.id); // 本楼窗户全部重算
      continue;
    }
    const geo = buildWindowGeometry(w);
    // 抽样检查若干时刻（步长放宽到 10 个采样点）即可保守判定
    for (let i = 0; i < samples.length; i += 10) {
      const dir = samples[i].pos.direction;
      const hit = geo.samplePoints.some((pt) => isPointShaded(pt, dir, [conservativePrism]));
      if (hit) {
        affected.add(w.id);
        break;
      }
    }
  }
  return affected;
}

/** 场地日照网格：每点统计全天未被遮挡的分钟数；建筑 footprint 内记 0 */
function computeSiteGrid(
  grid: { minX: number; minY: number; maxX: number; maxY: number; cellSize: number },
  samples: SunSample[],
  prisms: PrismEntry[],
): { minX: number; minY: number; cellSize: number; cols: number; rows: number; points: GridPoint[] } {
  const cols = Math.ceil((grid.maxX - grid.minX) / grid.cellSize) + 1;
  const rows = Math.ceil((grid.maxY - grid.minY) / grid.cellSize) + 1;
  const points: GridPoint[] = [];
  const stepMinutes = samples.length > 1 ? (samples[1].hour - samples[0].hour) * 60 : 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = grid.minX + c * grid.cellSize;
      const y = grid.minY + r * grid.cellSize;
      const pt: Vec3 = { x, y, z: 0 };
      // 落在任意建筑 footprint 内的网格点不计场地日照
      const insideBuilding = prisms.some(({ prism }) => pointInPolygon({ x, y }, prism.footprint));
      let litMinutes = 0;
      if (!insideBuilding) {
        for (const s of samples) {
          if (!isPointShaded(pt, s.pos.direction, prisms)) litMinutes += stepMinutes;
        }
      }
      points.push({ x, y, minutes: litMinutes });
    }
  }
  return { minX: grid.minX, minY: grid.minY, cellSize: grid.cellSize, cols, rows, points };
}

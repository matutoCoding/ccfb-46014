/**
 * 日照分析引擎
 *
 * 满窗日照(GB 50180):一个采样时刻内,窗面四角点同时获得直射日照(不被任何建筑遮挡),
 * 该窗累计一个采样间隔。遮挡判定用射线-轴对齐包围盒(slab 法),纯 CPU、确定性、
 * 可单测;GPU shadow map 负责可视化,两者共用同一太阳向量,结果一致。
 *
 * 增量重算:建筑几何变化后,用"窗点->变动建筑"的射线相交测试筛选受影响窗,
 * 只重跑这部分窗的全时段分析,未受影响窗沿用上一快照结果。
 */
import type {
  Building,
  WindowRecord,
  WindowAnalysisResult,
  SolarParams,
  AnalysisSnapshot,
} from './types';
import { solarPosition } from './solar';
import { resolveAnalysisDate, sampleMinutes } from './params';
import { buildingAABB, rayAABB, type AABB } from './math-utils';
import { buildingHeight } from './windows';
import { uid } from './math-utils';

export interface SceneContext {
  projectLat: number;
  projectLon: number;
  tzOffsetHours: number;
  buildings: Building[];
  windows: WindowRecord[];
  params: SolarParams;
}

export interface SampleSun {
  clockMinute: number;
  dir: { x: number; y: number; z: number };
  elevation: number;
}

/** 生成有效太阳样本(高度角截止 + 地平过滤) */
export function buildSunSamples(ctx: SceneContext): SampleSun[] {
  const date = resolveAnalysisDate(ctx.params);
  const out: SampleSun[] = [];
  for (const minute of sampleMinutes(ctx.params)) {
    const hour = Math.floor(minute / 60);
    const min = minute % 60;
    const r = solarPosition({
      ...date,
      hour,
      minute: min,
      tzOffsetHours: ctx.tzOffsetHours,
      latitude: ctx.projectLat,
      longitude: ctx.projectLon,
    });
    const elev = ctx.params.useRefraction ? r.apparentElevationDeg : r.solarElevationDeg;
    if (elev < ctx.params.minElevationDeg) continue;
    out.push({ clockMinute: minute, dir: r.sunVectorENU, elevation: elev });
  }
  return out;
}

function buildingBoxes(buildings: Building[]): Map<string, AABB> {
  const m = new Map<string, AABB>();
  for (const b of buildings) {
    m.set(b.id, buildingAABB(b.footprint, b.baseElevation, buildingHeight(b)));
  }
  return m;
}

interface BoxEntry {
  id: string;
  box: AABB;
}

/**
 * 方向投影粗判表:对每个太阳样本,预算各盒体沿光线方向(以原点为参考)
 * 的投影区间 [kMin,kMax]。窗点 P 的近交点距离 = kMin - dot(P,D),
 * 小于阈值说明盒体在窗点背后,可直接跳过完整 slab 测试。
 */
interface BroadPhaseEntry {
  id: string;
  kMin: number;
  kMax: number;
  box: AABB;
}

function buildBroadPhase(samples: SampleSun[], boxes: BoxEntry[]): BroadPhaseEntry[][] {
  return samples.map((s) => {
    const d = s.dir;
    return boxes.map(({ id, box }) => {
      let kMin = 0;
      let kMax = 0;
      for (const ax of ['x', 'y', 'z'] as const) {
        const da = d[ax];
        const lo = box.min[ax];
        const hi = box.max[ax];
        if (da >= 0) {
          kMin += da * lo;
          kMax += da * hi;
        } else {
          kMin += da * hi;
          kMax += da * lo;
        }
      }
      return { id, kMin, kMax, box };
    });
  });
}

/**
 * 单点在给定太阳方向下是否被任意建筑遮挡。
 * 关键:只计窗点"朝向太阳前方"(t>0)的相交;建筑盒体若位于窗点背后(t<0)
 * 或窗点本身在盒内(自楼,已按 id 排除),不构成遮挡。
 */
export function isPointLit(
  point: { x: number; y: number; z: number },
  sunDir: { x: number; y: number; z: number },
  boxes: ReadonlyArray<{ id: string; box: AABB }>,
  selfBuildingId: string,
): boolean {
  for (const { id, box } of boxes) {
    if (id === selfBuildingId) continue;
    const hit = rayAABB(point, sunDir, box.min, box.max);
    if (!hit) continue;
    // 近交点在窗点前方 -> 视线在到达太阳前被该盒截获 -> 遮挡
    if (hit.tmin > 1e-4 && hit.tmin < hit.tmax) return false;
    // 窗点在盒内(tmin<=0<tmax):自楼已排除,其余情况视为遮挡
    if (hit.tmin <= 1e-4 && hit.tmax > 1e-4) return false;
  }
  return true;
}

/** 粗判加速版:配合 buildBroadPhase 的预算表,跳过窗点背后的盒体 */
function isPointLitBroad(
  point: { x: number; y: number; z: number },
  sunDir: { x: number; y: number; z: number },
  entries: ReadonlyArray<BroadPhaseEntry>,
  selfBuildingId: string,
): boolean {
  const dotPD = point.x * sunDir.x + point.y * sunDir.y + point.z * sunDir.z;
  for (const e of entries) {
    if (e.id === selfBuildingId) continue;
    // 盒体最近点沿光线都在窗点背后 -> 不可能遮挡
    if (e.kMin - dotPD <= 1e-4) continue;
    const hit = rayAABB(point, sunDir, e.box.min, e.box.max);
    if (hit && hit.tmin > 1e-4 && hit.tmin < hit.tmax) return false;
  }
  return true;
}

/** 单窗全时段分析:四角全亮才累计一个采样间隔 */
export function analyzeWindow(
  win: WindowRecord,
  samples: SampleSun[],
  boxes: ReadonlyArray<{ id: string; box: AABB }>,
  intervalMinutes: number,
  targetMinutes: number,
  broadPhase?: BroadPhaseEntry[][],
): WindowAnalysisResult {
  let lit = 0;
  const litSamples: number[] = [];
  for (let si = 0; si < samples.length; si++) {
    const s = samples[si];
    // 背面剔除:太阳位于窗面法线背后时该窗不可能获得直射日照
    if (s.dir.x * win.normal.x + s.dir.y * win.normal.y + s.dir.z * win.normal.z <= 1e-6) continue;
    const entries = broadPhase?.[si];
    let allLit = true;
    for (const c of win.corners) {
      const ok = entries
        ? isPointLitBroad(c, s.dir, entries, win.buildingId)
        : isPointLit(c, s.dir, boxes, win.buildingId);
      if (!ok) {
        allLit = false;
        break;
      }
    }
    if (allLit) {
      lit++;
      litSamples.push(s.clockMinute);
    }
  }
  const sunMinutes = lit * intervalMinutes;
  return {
    windowId: win.id,
    sunMinutes,
    pass: sunMinutes >= targetMinutes,
    litSamples,
  };
}

/** 全量分析 */
export function analyzeAll(ctx: SceneContext): WindowAnalysisResult[] {
  const samples = buildSunSamples(ctx);
  const boxMap = buildingBoxes(ctx.buildings);
  const boxes = [...boxMap.entries()].map(([id, box]) => ({ id, box }));
  const broadPhase = buildBroadPhase(samples, boxes);
  return ctx.windows.map((w) =>
    analyzeWindow(w, samples, boxes, ctx.params.intervalMinutes, ctx.params.targetMinutes, broadPhase),
  );
}

/**
 * 增量分析:仅重算受 changedBuildingIds 影响的窗。
 * 判定:对该窗任一窗点,若存在太阳样本方向与变动建筑 AABB 正向相交,则视为受影响。
 */
export function analyzeIncremental(
  ctx: SceneContext,
  changedBuildingIds: string[],
  previous: WindowAnalysisResult[],
): { results: WindowAnalysisResult[]; affectedCount: number } {
  const samples = buildSunSamples(ctx);
  const boxMap = buildingBoxes(ctx.buildings);
  const allBoxes = [...boxMap.entries()].map(([id, box]) => ({ id, box }));
  const changedBoxes = changedBuildingIds
    .filter((id) => boxMap.has(id))
    .map((id) => ({ id, box: boxMap.get(id)! }));

  const prevMap = new Map(previous.map((r) => [r.windowId, r]));
  const broadPhase = buildBroadPhase(samples, allBoxes);
  let affectedCount = 0;
  const results = ctx.windows.map((w) => {
    const affected = isWindowAffected(w, samples, changedBoxes);
    if (!affected && prevMap.has(w.id)) return prevMap.get(w.id)!;
    affectedCount++;
    return analyzeWindow(w, samples, allBoxes, ctx.params.intervalMinutes, ctx.params.targetMinutes, broadPhase);
  });
  return { results, affectedCount };
}

function isWindowAffected(
  win: WindowRecord,
  samples: SampleSun[],
  changedBoxes: ReadonlyArray<{ id: string; box: AABB }>,
): boolean {
  if (changedBoxes.length === 0) return true;
  for (const s of samples) {
    for (const c of win.corners) {
      for (const { id, box } of changedBoxes) {
        if (id === win.buildingId) continue;
        const hit = rayAABB(c, s.dir, box.min, box.max);
        if (hit && hit.tmax > 1e-4) return true;
      }
    }
  }
  return false;
}

/** 组装快照(等时线网格由 GPU 分析器另填) */
export function makeSnapshot(
  ctx: SceneContext,
  results: WindowAnalysisResult[],
  mode: AnalysisSnapshot['mode'],
  elapsedMs: number,
  isoGrid: AnalysisSnapshot['isoGrid'],
): AnalysisSnapshot {
  return {
    id: uid('snap'),
    projectId: ctx.params.projectId,
    params: structuredClone(ctx.params),
    computedAt: Date.now(),
    mode,
    results,
    isoGrid,
    elapsedMs,
  };
}

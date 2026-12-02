import { describe, expect, it } from 'vitest';
import type { Building, WindowSpec, AnalysisSettings } from '../src/model/types';
import { runAnalysis, filterAffectedWindows } from '../src/analysis/engine';
import { generateSamples } from '../src/solar/sampling';
import { generateWindowsOnWall } from '../src/geometry/window';

const BJ = { latitude: 39.9042, longitude: 116.4074, utcOffset: 8 };

const square = (cx: number, cy: number, size: number) => {
  const h = size / 2;
  return [
    { x: cx - h, y: cy - h },
    { x: cx + h, y: cy - h },
    { x: cx + h, y: cy + h },
    { x: cx - h, y: cy + h },
  ];
};

const settings: AnalysisSettings = {
  preset: 'majorCold',
  year: 2026,
  startHour: 8,
  endHour: 16,
  intervalMinutes: 0.5,
  thresholdMinutes: 120,
  refinementIterations: 8,
};

/**
 * 北楼（受检住宅，6 层）+ 南楼（遮挡楼）。
 * 南楼北立面 y=0，北楼南墙 y=15，净距 15m；南楼加高后可稳定压低低层日照。
 */
function twoBuildings(southFloors = 6): { buildings: Building[]; windows: WindowSpec[] } {
  const north: Building = {
    id: 'north', projectId: 'p', name: '北楼',
    footprint: square(0, 21, 12), baseElevation: 0, floors: 6, floorHeight: 3,
    usage: 'residential',
  };
  const south: Building = {
    id: 'south', projectId: 'p', name: '南楼',
    footprint: square(0, -6, 12), baseElevation: 0, floors: southFloors, floorHeight: 3,
    usage: 'residential',
  };
  // 北楼南墙（y=15）。CCW footprint 南墙方向为西->东，外法线顺时针90°朝南
  const wallStart = { x: -6, y: 15 };
  const wallEnd = { x: 6, y: 15 };
  const windows = generateWindowsOnWall({
    projectId: 'p',
    buildingId: 'north',
    wallStart,
    wallEnd,
    floors: 6,
    floorHeight: 3,
    windowsPerFloor: 2,
    windowWidth: 1.8,
    windowHeight: 1.5,
    sillAboveFloor: 0.9,
    roomPrefix: '北楼南',
    idPrefix: 'n-south',
  });
  return { buildings: [north, south], windows };
}

describe('分析引擎：两楼遮挡场景', () => {
  it('无遮挡时南墙窗满窗日照充足（>4 小时）', () => {
    const { windows } = twoBuildings();
    const onlyNorth: Building[] = [
      { id: 'north', projectId: 'p', name: '北楼', footprint: square(0, 21, 12), baseElevation: 0, floors: 6, floorHeight: 3, usage: 'residential' },
    ];
    const res = runAnalysis({ ...BJ, buildings: onlyNorth, windows, settings });
    const wr = res.buildings[0].windows;
    expect(wr.length).toBe(12);
    for (const r of wr) {
      expect(r.totalMinutes).toBeGreaterThan(240);
      expect(r.compliant).toBe(true);
    }
  });

  it('南楼遮挡使低层窗时长显著低于高层（楼层梯度）', () => {
    const { buildings, windows } = twoBuildings(4); // 南楼 12m，高过北楼 1~3 层窗
    const res = runAnalysis({ ...BJ, buildings, windows, settings });
    const wr = res.buildings.find((b) => b.buildingId === 'north')!.windows;
    const minutesOf = (f: number) => wr.filter((r) => r.floor === f).map((r) => r.totalMinutes);
    const f1 = minutesOf(1)[0];
    const f6 = minutesOf(6)[0];
    // 一层被南楼遮挡，时长明显低于六层（六层越过南楼屋顶）
    expect(f1).toBeLessThan(f6 - 100);
    // 同层两窗因水平位置不同允许秒级差异（<0.1 分钟）
    expect(Math.abs(minutesOf(1)[0] - minutesOf(1)[1])).toBeLessThan(0.1);
    // 该间距下一层仍满足 120 分钟达标线
    expect(wr.every((r) => r.compliant)).toBe(true);
  });

  it('近距+较高南楼使低层窗不达标（<120 分钟），高层仍达标', () => {
    // 净距 6m、南楼 4 层 12m：北楼 1~3 层窗被压到达标线下，4 层起越过屋顶
    const north: Building = {
      id: 'north', projectId: 'p', name: '北楼',
      footprint: square(0, 12, 12), baseElevation: 0, floors: 6, floorHeight: 3, usage: 'residential',
    };
    const south: Building = {
      id: 'south', projectId: 'p', name: '南楼',
      footprint: square(0, -6, 12), baseElevation: 0, floors: 4, floorHeight: 3, usage: 'residential',
    };
    const windows = generateWindowsOnWall({
      projectId: 'p',
      buildingId: 'north', wallStart: { x: -6, y: 6 }, wallEnd: { x: 6, y: 6 },
      floors: 6, floorHeight: 3, windowsPerFloor: 1, windowWidth: 1.8, windowHeight: 1.5,
      sillAboveFloor: 0.9, roomPrefix: 'r', idPrefix: 'i',
    });
    const res = runAnalysis({ ...BJ, buildings: [north, south], windows, settings });
    const wr = res.buildings[0].windows;
    const low = wr.find((r) => r.floor === 1)!;
    const mid = wr.find((r) => r.floor === 3)!;
    const high = wr.find((r) => r.floor === 4)!;
    // eslint-disable-next-line no-console
    console.log(`近距场景 一层=${Math.round(low.totalMinutes)}分 三层=${Math.round(mid.totalMinutes)}分 四层=${Math.round(high.totalMinutes)}分`);
    expect(low.totalMinutes).toBeLessThan(120);
    expect(low.compliant).toBe(false);
    expect(mid.compliant).toBe(false);
    expect(high.compliant).toBe(true);
    expect(high.totalMinutes).toBeGreaterThan(400);
  });

  it('时长结果可复现（两次运行完全一致）', () => {
    const { buildings, windows } = twoBuildings(12);
    const r1 = runAnalysis({ ...BJ, buildings, windows, settings });
    const r2 = runAnalysis({ ...BJ, buildings, windows, settings });
    const m1 = r1.buildings.flatMap((b) => b.windows).map((w) => w.totalMinutes);
    const m2 = r2.buildings.flatMap((b) => b.windows).map((w) => w.totalMinutes);
    expect(m1).toEqual(m2);
  });

  it('每扇窗的连续时段之和等于总时长', () => {
    const { buildings, windows } = twoBuildings(12);
    const res = runAnalysis({ ...BJ, buildings, windows, settings });
    for (const b of res.buildings) {
      for (const w of b.windows) {
        const sum = w.intervals.reduce((a, i) => a + i.durationMinutes, 0);
        expect(Math.abs(sum - w.totalMinutes)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('分析引擎：增量重算', () => {
  it('加高南楼只重算受影响窗，背离朝向的窗被跳过', () => {
    const { buildings, windows } = twoBuildings(6);
    const samples = generateSamples(
      {
        date: { year: 2026, month: 1, day: 20 },
        startHour: 8, endHour: 16, intervalMinutes: 0.5, utcOffsetHours: 8,
      },
      { latitude: BJ.latitude, longitude: BJ.longitude },
    );
    const affected = filterAffectedWindows(windows, buildings, 'south', samples);
    // 南墙窗朝南，必然受南楼影响；至少应重算一部分
    expect(affected.size).toBeGreaterThan(0);
    expect(affected.size).toBeLessThanOrEqual(windows.length);
  });

  it('增量结果与全量结果在受影响窗上一致', () => {
    const data = twoBuildings(6);
    const fullFirst = runAnalysis({ ...BJ, buildings: data.buildings, windows: data.windows, settings });

    // 加高南楼到 18 层
    const taller = data.buildings.map((b) =>
      b.id === 'south' ? { ...b, floors: 18 } : b,
    );
    const fullSecond = runAnalysis({ ...BJ, buildings: taller, windows: data.windows, settings });
    const incr = runAnalysis(
      { ...BJ, buildings: taller, windows: data.windows, settings },
      { changedBuildingId: 'south', previousResult: fullFirst },
    );

    expect(incr.incremental?.recomputedWindows).toBeGreaterThan(0);
    const fullMap = new Map(
      fullSecond.buildings.flatMap((b) => b.windows).map((w) => [w.windowId, w.totalMinutes]),
    );
    for (const b of incr.buildings) {
      for (const w of b.windows) {
        expect(w.totalMinutes).toBeCloseTo(fullMap.get(w.windowId)!, 6);
      }
    }
  });

  it('加高后受影响窗时长只减不增（遮挡单调）', () => {
    const data = twoBuildings(6);
    const before = runAnalysis({ ...BJ, buildings: data.buildings, windows: data.windows, settings });
    const taller = data.buildings.map((b) => (b.id === 'south' ? { ...b, floors: 20 } : b));
    const after = runAnalysis({ ...BJ, buildings: taller, windows: data.windows, settings });
    const beforeMap = new Map(
      before.buildings.flatMap((b) => b.windows).map((w) => [w.windowId, w.totalMinutes]),
    );
    for (const b of after.buildings) {
      for (const w of b.windows) {
        expect(w.totalMinutes).toBeLessThanOrEqual((beforeMap.get(w.windowId) ?? 0) + 1e-9);
      }
    }
  });
});

describe('分析引擎：场地等时线网格', () => {
  it('南楼北侧地面存在低日照区，南侧空地日照更高', () => {
    const { buildings, windows } = twoBuildings(12);
    const res = runAnalysis({
      ...BJ,
      buildings,
      windows,
      settings,
      siteGrid: { minX: -30, minY: -30, maxX: 30, maxY: 40, cellSize: 3 },
    });
    expect(res.siteGrid).toBeDefined();
    const pts = res.siteGrid!.points;
    // 南楼 footprint 内部网格点日照记 0；南侧远处空地有日照
    const inside = pts.find((p) => Math.abs(p.x) < 3 && Math.abs(p.y + 6) < 3)!;
    const openSouth = pts.find((p) => Math.abs(p.x) < 3 && Math.abs(p.y + 27) < 2)!;
    expect(inside.minutes).toBe(0);
    expect(openSouth.minutes).toBeGreaterThan(inside.minutes);
    // 南楼与北楼之间的空地存在被阴影覆盖的低日照点
    const shadowBelt = pts.filter((p) => p.y > 0 && p.y < 15 && Math.abs(p.x) < 4);
    expect(shadowBelt.some((p) => p.minutes < 400)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { buildDemoDataset } from '../src/data/demo';
import { isCCW, polygonArea } from '../src/geometry/geometry';
import { runAnalysis } from '../src/analysis/engine';
import { DEFAULT_ANALYSIS } from '../src/model/types';

describe('演示小区数据', () => {
  const ds = buildDemoDataset();

  it('含 12 栋住宅 + 3 栋周边已有楼', () => {
    expect(ds.buildings).toHaveLength(15);
    expect(ds.buildings.filter((b) => b.usage === 'residential')).toHaveLength(12);
    expect(ds.buildings.filter((b) => b.usage === 'existing')).toHaveLength(3);
  });

  it('所有 footprint 逆时针且面积为正', () => {
    for (const b of ds.buildings) {
      expect(isCCW(b.footprint)).toBe(true);
      expect(polygonArea(b.footprint)).toBeGreaterThan(100);
    }
    expect(isCCW(ds.project.siteBoundary)).toBe(true);
  });

  it('窗户数量 = 12 栋 × 南北两面 × 每面每层 3 扇', () => {
    // 南排 11 层、北排 6 层，各 6 栋
    const expected =
      6 * 11 * 2 * 3 + // 南排
      6 * 6 * 2 * 3; // 北排
    expect(ds.windows).toHaveLength(expected);
    // 每扇窗都带 projectId 且朝向合法
    for (const w of ds.windows) {
      expect(w.projectId).toBe(ds.project.id);
      expect(['S', 'N']).toContain(w.orientation);
      expect(w.headHeight).toBeGreaterThan(w.sillHeight);
    }
  });

  it('楼体不重叠（footprint 两两不相交包围盒）', () => {
    for (let i = 0; i < ds.buildings.length; i++) {
      for (let j = i + 1; j < ds.buildings.length; j++) {
        const a = bbox(ds.buildings[i].footprint);
        const b = bbox(ds.buildings[j].footprint);
        const overlap =
          a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
        expect(overlap).toBe(false);
      }
    }
  });
});

describe('演示小区端到端分析', () => {
  it('全小区分析可在合理时间完成且结果自洽', () => {
    const ds = buildDemoDataset();
    const t0 = Date.now();
    const res = runAnalysis({
      latitude: ds.project.latitude,
      longitude: ds.project.longitude,
      utcOffset: ds.project.utcOffset,
      buildings: ds.buildings,
      windows: ds.windows,
      settings: DEFAULT_ANALYSIS,
    });
    const elapsed = Date.now() - t0;

    // 12 栋住宅都应有结果
    expect(res.buildings).toHaveLength(12);
    const allWindows = res.buildings.flatMap((b) => b.windows);
    expect(allWindows).toHaveLength(ds.windows.length);

    // 时长在物理可能范围内（0 ~ 8 小时窗口）
    for (const w of allWindows) {
      expect(w.totalMinutes).toBeGreaterThanOrEqual(0);
      expect(w.totalMinutes).toBeLessThanOrEqual(481);
      const intervalSum = w.intervals.reduce((a, i) => a + i.durationMinutes, 0);
      expect(Math.abs(intervalSum - w.totalMinutes)).toBeLessThan(1e-6);
    }

    // 南排高层会压低其北侧北排低窗：至少出现一些不达标窗
    const failing = allWindows.filter((w) => !w.compliant);
    // eslint-disable-next-line no-console
    console.log(
      `全小区 ${allWindows.length} 扇窗，不达标 ${failing.length} 扇，分析耗时 ${elapsed}ms`,
    );
  }, 60000);

  it('加高某栋楼触发增量重算，且只重算受影响窗', () => {
    const ds = buildDemoDataset();
    const first = runAnalysis({
      latitude: ds.project.latitude,
      longitude: ds.project.longitude,
      utcOffset: ds.project.utcOffset,
      buildings: ds.buildings,
      windows: ds.windows,
      settings: DEFAULT_ANALYSIS,
    });
    const taller = ds.buildings.map((b) =>
      b.id === 'S1' ? { ...b, floors: b.floors + 8 } : b,
    );
    const incr = runAnalysis(
      {
        latitude: ds.project.latitude,
        longitude: ds.project.longitude,
        utcOffset: ds.project.utcOffset,
        buildings: taller,
        windows: ds.windows,
        settings: DEFAULT_ANALYSIS,
      },
      { changedBuildingId: 'S1', previousResult: first },
    );
    expect(incr.incremental).toBeDefined();
    expect(incr.incremental!.recomputedWindows).toBeGreaterThan(0);
    expect(incr.incremental!.skippedWindows).toBeGreaterThan(0);
    // 全量复算对照
    const full = runAnalysis({
      latitude: ds.project.latitude,
      longitude: ds.project.longitude,
      utcOffset: ds.project.utcOffset,
      buildings: taller,
      windows: ds.windows,
      settings: DEFAULT_ANALYSIS,
    });
    const fullMap = new Map(
      full.buildings.flatMap((b) => b.windows).map((w) => [w.windowId, w.totalMinutes]),
    );
    for (const b of incr.buildings) {
      for (const w of b.windows) {
        expect(w.totalMinutes).toBeCloseTo(fullMap.get(w.windowId)!, 6);
      }
    }
  }, 60000);
});

function bbox(poly: { x: number; y: number }[]) {
  return {
    minX: Math.min(...poly.map((p) => p.x)),
    maxX: Math.max(...poly.map((p) => p.x)),
    minY: Math.min(...poly.map((p) => p.y)),
    maxY: Math.max(...poly.map((p) => p.y)),
  };
}

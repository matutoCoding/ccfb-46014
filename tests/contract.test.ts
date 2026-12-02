import { describe, expect, it } from 'vitest';
import { buildDemoDataset } from '../src/data/demo';
import { runAnalysis } from '../src/analysis/engine';
import { minutesToHHMM, hourToHHMM } from '../src/util/misc';
import { DEFAULT_ANALYSIS } from '../src/model/types';

/**
 * 业务链路冒烟测试：演示数据 -> 全量分析 -> 报告所需的全部数据都齐备且自洽。
 * 不触碰 DOM，验证六个页面背后共享的数据契约。
 */
describe('端到端业务数据契约', () => {
  const ds = buildDemoDataset();

  it('项目页：项目与红线齐备', () => {
    expect(ds.project.siteBoundary.length).toBeGreaterThanOrEqual(3);
    expect(Number.isFinite(ds.project.latitude)).toBe(true);
    expect(Number.isFinite(ds.project.longitude)).toBe(true);
    expect(Number.isFinite(ds.project.utcOffset)).toBe(true);
  });

  it('建筑页：15 栋楼全部可拉伸为合法棱柱（高>0）', () => {
    for (const b of ds.buildings) {
      expect(b.floors).toBeGreaterThan(0);
      expect(b.floorHeight).toBeGreaterThan(0);
      expect(b.footprint.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('参数页：默认分析参数合法', () => {
    expect(DEFAULT_ANALYSIS.endHour).toBeGreaterThan(DEFAULT_ANALYSIS.startHour);
    expect(DEFAULT_ANALYSIS.intervalMinutes).toBeGreaterThan(0);
    expect(DEFAULT_ANALYSIS.thresholdMinutes).toBe(120);
  });

  it('窗户/报告页：分析结果包含逐户时长、达标结论、连续时段', () => {
    const res = runAnalysis({
      latitude: ds.project.latitude,
      longitude: ds.project.longitude,
      utcOffset: ds.project.utcOffset,
      buildings: ds.buildings,
      windows: ds.windows,
      settings: DEFAULT_ANALYSIS,
    });
    const all = res.buildings.flatMap((b) => b.windows);
    expect(all.length).toBe(ds.windows.length);
    for (const w of all) {
      expect(typeof w.totalMinutes).toBe('number');
      expect(typeof w.compliant).toBe('boolean');
      expect(Array.isArray(w.intervals)).toBe(true);
      expect(w.roomLabel).toBeTruthy();
      // 报告页用到的格式化不抛异常
      expect(minutesToHHMM(w.totalMinutes)).toMatch(/^\d{2}:\d{2}$/);
    }
    // 每栋建筑的汇总数与明细一致
    for (const br of res.buildings) {
      expect(br.windowCount).toBe(br.windows.length);
      expect(br.compliantCount).toBe(br.windows.filter((w) => w.compliant).length);
      expect(br.failingWindowIds.length).toBe(br.windows.filter((w) => !w.compliant).length);
    }
  });

  it('报告页：场地等时线网格可生成且含零日照点', () => {
    const xs = ds.buildings.flatMap((b) => b.footprint.map((p) => p.x));
    const ys = ds.buildings.flatMap((b) => b.footprint.map((p) => p.y));
    const res = runAnalysis({
      latitude: ds.project.latitude,
      longitude: ds.project.longitude,
      utcOffset: ds.project.utcOffset,
      buildings: ds.buildings,
      windows: ds.windows,
      settings: DEFAULT_ANALYSIS,
      siteGrid: {
        minX: Math.min(...xs) - 10, maxX: Math.max(...xs) + 10,
        minY: Math.min(...ys) - 10, maxY: Math.max(...ys) + 10,
        cellSize: 5,
      },
    });
    expect(res.siteGrid).toBeDefined();
    expect(res.siteGrid!.points.length).toBe(res.siteGrid!.cols * res.siteGrid!.rows);
    // 建筑 footprint 内的点记 0
    expect(res.siteGrid!.points.some((p) => p.minutes === 0)).toBe(true);
  });

  it('时间格式化工具正确（报告/阴影页共用）', () => {
    expect(hourToHHMM(8)).toBe('08:00');
    expect(hourToHHMM(16.5)).toBe('16:30');
    expect(minutesToHHMM(125)).toBe('02:05');
  });
});

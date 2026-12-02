import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { storage, clearAll } from '../src/storage/db';
import type { Building, Project, WindowSpec, AnalysisResult } from '../src/model/types';

const project: Project = {
  id: 'p1',
  name: '测试小区',
  latitude: 39.9,
  longitude: 116.4,
  utcOffset: 8,
  siteBoundary: [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 80 },
    { x: 0, y: 80 },
  ],
  createdAt: 1,
  updatedAt: 1,
};

const building = (id: string): Building => ({
  id,
  projectId: 'p1',
  name: id,
  footprint: [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ],
  baseElevation: 0,
  floors: 6,
  floorHeight: 3,
  usage: 'residential',
});

const windowSpec = (id: string, bid: string): WindowSpec => ({
  id,
  projectId: 'p1',
  buildingId: bid,
  wallStart: { x: 10, y: 0 },
  wallEnd: { x: 10, y: 10 },
  offsetAlong: 1,
  width: 1.8,
  sillHeight: 0.9,
  headHeight: 2.4,
  floor: 1,
  roomLabel: `${bid}-101`,
  orientation: 'E',
});

afterEach(async () => {
  await clearAll();
});

describe('IndexedDB 项目存储', () => {
  it('写入后可按 id 读取、可列表', async () => {
    await storage.putProject(project);
    const got = await storage.getProject('p1');
    expect(got?.name).toBe('测试小区');
    expect(got?.latitude).toBe(39.9);
    const list = await storage.listProjects();
    expect(list).toHaveLength(1);
  });

  it('更新同 id 项目为覆盖写', async () => {
    await storage.putProject(project);
    await storage.putProject({ ...project, name: '改名小区' });
    const got = await storage.getProject('p1');
    expect(got?.name).toBe('改名小区');
    expect(await storage.listProjects()).toHaveLength(1);
  });
});

describe('IndexedDB 建筑与窗户', () => {
  it('按 projectId 查建筑、按 buildingId 查窗', async () => {
    await storage.putProject(project);
    await storage.putBuildings([building('b1'), building('b2')]);
    await storage.putWindows([windowSpec('w1', 'b1'), windowSpec('w2', 'b1'), windowSpec('w3', 'b2')]);
    const bs = await storage.listBuildings('p1');
    expect(bs).toHaveLength(2);
    const ws = await storage.listWindows('p1');
    expect(ws).toHaveLength(3);
  });

  it('删除建筑时级联删除其窗户', async () => {
    await storage.putBuildings([building('b1'), building('b2')]);
    await storage.putWindows([windowSpec('w1', 'b1'), windowSpec('w2', 'b2')]);
    await storage.deleteBuilding('b1');
    const bs = await storage.listBuildings('p1');
    const ws = await storage.listWindows('p1');
    expect(bs.map((b) => b.id)).toEqual(['b2']);
    expect(ws.map((w) => w.id)).toEqual(['w2']);
  });
});

describe('IndexedDB 分析结果与项目级联删除', () => {
  it('结果存取', async () => {
    const r: AnalysisResult = {
      id: 'r1',
      projectId: 'p1',
      settings: {
        preset: 'majorCold', year: 2026, startHour: 8, endHour: 16,
        intervalMinutes: 0.5, thresholdMinutes: 120, refinementIterations: 8,
      },
      date: { year: 2026, month: 1, day: 20 },
      computedAt: 123,
      durationMs: 50,
      buildings: [
        { buildingId: 'b1', windowCount: 1, compliantCount: 0, failingWindowIds: ['w1'], windows: [] },
      ],
    };
    await storage.putResult(r);
    const list = await storage.listResults('p1');
    expect(list).toHaveLength(1);
    expect(list[0].buildings[0].failingWindowIds).toEqual(['w1']);
  });

  it('删除项目级联清空建筑、窗户、结果', async () => {
    await storage.putProject(project);
    await storage.putBuildings([building('b1')]);
    await storage.putWindows([windowSpec('w1', 'b1')]);
    await storage.putResult({
      id: 'r1', projectId: 'p1',
      settings: {
        preset: 'majorCold', year: 2026, startHour: 8, endHour: 16,
        intervalMinutes: 0.5, thresholdMinutes: 120, refinementIterations: 8,
      },
      date: { year: 2026, month: 1, day: 20 }, computedAt: 1, durationMs: 1, buildings: [],
    });
    await storage.deleteProject('p1');
    expect(await storage.getProject('p1')).toBeUndefined();
    expect(await storage.listBuildings('p1')).toHaveLength(0);
    expect(await storage.listWindows('p1')).toHaveLength(0);
    expect(await storage.listResults('p1')).toHaveLength(0);
  });
});

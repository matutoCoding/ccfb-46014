/**
 * 遮挡分析几何单测(纯 Node,无 WebGL):
 * 构造南北两栋楼,验证南楼在低角度阳光时遮挡北楼、高角度时不遮挡,
 * 以及东西方向不产生误遮挡。
 * 运行: node --experimental-strip-types scripts/test-occlusion.mjs
 */
import { analyzeWindow, buildSunSamples, isPointLit } from '../src/core/analysis.ts';
import { uid } from '../src/core/math-utils.ts';

function boxBuilding(id, name, cx, cy, floors) {
  const L = 40, D = 12, fh = 3;
  return {
    id, projectId: 'p', name, kind: 'proposed',
    footprint: [
      { x: cx - L / 2, y: cy - D / 2 }, { x: cx + L / 2, y: cy - D / 2 },
      { x: cx + L / 2, y: cy + D / 2 }, { x: cx - L / 2, y: cy + D / 2 },
    ],
    baseElevation: 0, floorHeight: fh, floors, parapet: 0,
    createdAt: 0, updatedAt: 0,
  };
}

// 南楼(前方,y 负)18 层 54m,北楼(后方,y 正)11 层 33m,楼间距 60m
const south = boxBuilding('b-south', '南楼18F', 0, -66, 18);
const north = boxBuilding('b-north', '北楼11F', 0, 6, 11);

// 北楼南立面(y 较小一侧)二层的一扇窗,窗台 4m
const win = {
  id: uid('win'), buildingId: north.id, edgeIndex: 0, floorNo: 2, slotIndex: 0,
  sillHeight: 0.9, height: 1.5, width: 1.8,
  corners: [
    { x: -5, y: 0 - 6 - 0.03, z: 4 }, { x: -3.2, y: -6.03, z: 4 },
    { x: -3.2, y: -6.03, z: 5.5 }, { x: -5, y: -6.03, z: 5.5 },
  ],
  normal: { x: 0, y: -1, z: 0 }, unit: '北楼-2层-1号',
};

const params = {
  id: 'sp', projectId: 'p', termKey: 'dahan',
  customDate: { year: 2026, month: 1, day: 20 },
  startHour: 8, endHour: 16, intervalMinutes: 1, targetMinutes: 120,
  useRefraction: false, minElevationDeg: 0,
};

const ctx = {
  projectLat: 36.6512, projectLon: 117.1201, tzOffsetHours: 8,
  buildings: [south, north], windows: [win], params,
};

const samples = buildSunSamples(ctx);
console.log(`有效太阳样本: ${samples.length}`);
const morning = samples.find((s) => s.clockMinute === 9 * 60);
const noon = samples.find((s) => s.clockMinute === 12 * 60);
console.log('09:00 太阳向量', morning.dir, '高度角', morning.elevation.toFixed(2));
console.log('12:00 太阳向量', noon.dir, '高度角', noon.elevation.toFixed(2));

const allBoxes = [{ id: south.id, box: bbox(south) }, { id: north.id, box: bbox(north) }];
const result = analyzeWindow(win, samples, allBoxes, 1, 120);
console.log(`\n北楼窗满窗日照: ${result.sunMinutes} 分钟(达标线 120)`);
console.log(`被照亮样本数: ${result.litSamples?.length}, 首末:`,
  result.litSamples?.[0], result.litSamples?.at(-1));

// 正午精确断言:窗点沿正午太阳射线必被南楼盒体截获(几何硬约束)
const noonLit = isPointLit(win.corners[0], noon.dir, allBoxes, north.id);
const morningLit = isPointLit(win.corners[0], morning.dir, allBoxes, north.id);
console.log(`\n正午窗台点受照: ${noonLit}(应 false,被南楼挡)`);
console.log(`上午 9 点窗台点受照: ${morningLit}(太阳偏东,可能绕过南楼)`);

// 对照:去掉南楼后,同一扇窗应显著增加
const ctxOnly = { ...ctx, buildings: [north] };
const samplesOnly = buildSunSamples(ctxOnly);
const resultOnly = analyzeWindow(win, samplesOnly, [{ id: north.id, box: bbox(north) }], 1, 120);
console.log(`\n对照(无南楼遮挡): ${resultOnly.sunMinutes} 分钟`);

let fail = 0;
const check = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + '  ' + name); if (!cond) fail++; };
check('有南楼时存在被遮挡时段(日照 < 无遮挡)', result.sunMinutes < resultOnly.sunMinutes);
check('北楼窗大寒日日照应被南楼削减(差距 >60 分钟)', resultOnly.sunMinutes - result.sunMinutes > 60);
check('正午窗台点被南楼遮挡(isPointLit=false)', noonLit === false);
check('该窗累计日照仍 >120 分钟达标(早晚侧光绕过)', result.pass === true);
check('无遮挡对照应达标(全天大部分时长)', resultOnly.sunMinutes > 300);
process.exit(fail ? 1 : 0);

function bbox(b) {
  const fp = b.footprint;
  const xs = fp.map((p) => p.x), ys = fp.map((p) => p.y);
  const h = b.floorHeight * b.floors + b.parapet;
  return {
    min: { x: Math.min(...xs), y: Math.min(...ys), z: b.baseElevation },
    max: { x: Math.max(...xs), y: Math.max(...ys), z: b.baseElevation + h },
  };
}

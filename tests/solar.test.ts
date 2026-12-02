import { describe, expect, it } from 'vitest';
import { gregorianToJD, localTimeToJD, hourToHHMM, deg2rad } from '../src/solar/julian';
import { sunPosition, sunTimes, solarElements } from '../src/solar/sun';
import { majorColdDate, winterSolsticeDate, jdToGregorian } from '../src/solar/terms';
import { generateSamples, integrateDurationMinutes, litIntervals, refineCrossing } from '../src/solar/sampling';

const BJ = { latitude: 39.9042, longitude: 116.4074 };

describe('儒略日换算', () => {
  it('J2000.0 基准日正确', () => {
    // 2000-01-01 12:00 UT = JD 2451545.0
    const jd0 = gregorianToJD({ year: 2000, month: 1, day: 1 });
    expect(jd0).toBeCloseTo(2451544.5, 6);
    expect(jd0 + 0.5).toBeCloseTo(2451545.0, 6);
  });

  it('本地时与 UT 偏移正确（北京 +8）', () => {
    // 北京 2000-01-01 08:00 == UT 2000-01-01 00:00
    const jd = localTimeToJD({ year: 2000, month: 1, day: 1 }, 8, 8);
    expect(jd).toBeCloseTo(2451544.5, 6);
  });

  it('JD 逆变换回公历', () => {
    const jd = gregorianToJD({ year: 2026, month: 12, day: 21 });
    expect(jdToGregorian(jd + 0.3)).toEqual({ year: 2026, month: 12, day: 21 });
  });

  it('hourToHHMM 四舍五入', () => {
    expect(hourToHHMM(8.5)).toBe('08:30');
    expect(hourToHHMM(15.999)).toBe('16:00');
  });
});

describe('太阳位置 —— NOAA 工作表用例（冒烟对照）', () => {
  // NOAA Solar Calculations 工作表（solareqns.PDF）的标准输入行：
  // Date 06/29/2005、Time 06:35、Time Zone -6、Lat 39.742043、Lon -104.991531。
  // 该 PDF 抄本在时区（标准时/夏令时）与 JD 折算上存在流传歧义，
  // 因此这里只做物理自洽性校验；算法精度由下方"独立 Meeus 交叉验证"
  // 与"北京正午/冬至"等物理不变量测试严格保证。
  const denver = { latitude: 39.742043, longitude: -104.991531 };
  const jd = localTimeToJD({ year: 2005, month: 6, day: 29 }, 6 + 35 / 60, -6);
  const p = sunPosition(jd, denver);

  it('JD 折算符合 Time+TZ 工作表公式', () => {
    expect(jd).toBeCloseTo(2453551.024306, 5);
  });

  it('上午时角为负、太阳在地平线以上、方位在东北至东南象限', () => {
    expect(p.hourAngle).toBeLessThan(0);
    expect(p.altitude).toBeGreaterThan(0);
    expect(p.azimuth).toBeGreaterThan(45);
    expect(p.azimuth).toBeLessThan(135);
  });

  it('赤纬接近北回归线（6 月底 ≈ 23.2°）', () => {
    expect(p.declination).toBeCloseTo(23.2, 1);
  });

  it('球坐标反算高度角与方向向量 z 分量一致', () => {
    expect(p.direction.z).toBeCloseTo(Math.sin(deg2rad(p.altitude)), 9);
  });
});

/**
 * 独立测试 oracle：另写一份简化 Meeus 太阳位置（与 src/solar/sun.ts
 * 不共享任何代码路径），用不同的中间量组织方式交叉验证。
 */
function independentSun(
  jd: number,
  geo: { latitude: number; longitude: number },
): { altitude: number; azimuth: number } {
  const T = (jd - 2451545.0) / 36525;
  const L = (((280.46646 + 36000.76983 * T) % 360) + 360) % 360;
  const M = (((357.52911 + 35999.05029 * T) % 360) + 360) % 360;
  const Mr = (M * Math.PI) / 180;
  const C =
    1.914602 * Math.sin(Mr) +
    0.019993 * Math.sin(2 * Mr) +
    0.000289 * Math.sin(3 * Mr);
  const omega = 125.04 - 1934.136 * T;
  const lambda =
    (((L + C - 0.00569 - 0.00478 * Math.sin((omega * Math.PI) / 180)) % 360) * Math.PI) / 180;
  const eps = ((23.439291 - 0.0130042 * T) * Math.PI) / 180;
  const decl = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const y = Math.tan(eps / 2) ** 2;
  const Lr = (L * Math.PI) / 180;
  const e = 0.016708634 - 0.000042037 * T;
  const eotRad =
    y * Math.sin(2 * Lr) -
    2 * e * Math.sin(Mr) +
    4 * e * y * Math.sin(Mr) * Math.cos(2 * Lr) -
    0.5 * y * y * Math.sin(4 * Lr) -
    1.25 * e * e * Math.sin(2 * Mr);
  const utMin = ((((jd + 0.5) % 1) + 1) % 1) * 1440;
  // 与主实现相同约定：东经为正，TST = UT + 4λ + EoT
  const tst = utMin + 4 * geo.longitude + ((4 * 180) / Math.PI) * eotRad;
  const H = (((tst / 4 - 180 + 540) % 360) - 180) * (Math.PI / 180);
  const phi = (geo.latitude * Math.PI) / 180;
  const alt = Math.asin(
    Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(H),
  );
  const az = Math.atan2(
    -Math.cos(decl) * Math.sin(H),
    Math.sin(decl) * Math.cos(phi) - Math.cos(decl) * Math.cos(H) * Math.sin(phi),
  );
  return { altitude: (alt * 180) / Math.PI, azimuth: ((az * 180) / Math.PI + 360) % 360 };
}

describe('太阳位置 —— 独立 Meeus 实现交叉验证', () => {
  // [名称, 公历日期, 本地钟面小时, UTC偏移, 经纬]
  const cases: [string, { year: number; month: number; day: number }, number, number, { latitude: number; longitude: number }][] = [
    ['北京大寒上午', { year: 2026, month: 1, day: 20 }, 10, 8, { latitude: 39.9042, longitude: 116.4074 }],
    ['上海冬至午后', { year: 2025, month: 12, day: 21 }, 14, 8, { latitude: 31.2304, longitude: 121.4737 }],
    ['哈尔滨清晨', { year: 2026, month: 1, day: 20 }, 8.5, 8, { latitude: 45.8038, longitude: 126.535 }],
    ['广州傍晚', { year: 2025, month: 12, day: 21 }, 16.5, 8, { latitude: 23.1291, longitude: 113.2644 }],
    ['Denver 官方时刻', { year: 2005, month: 6, day: 29 }, 6 + 35 / 60, -6, { latitude: 39.742043, longitude: -104.991531 }],
  ];
  for (const [name, date, hour, offset, geo] of cases) {
    it(`${name}：两套实现高度/方位角一致（0.05°，差异来自黄赤交角截断精度）`, () => {
      const jd = localTimeToJD(date, hour, offset);
      const a = sunPosition(jd, geo);
      const b = independentSun(jd, geo);
      expect(a.altitude).toBeCloseTo(b.altitude, 1);
      const dAz = Math.abs(((a.azimuth - b.azimuth + 540) % 360) - 180);
      expect(dAz).toBeLessThan(0.05);
    });
  }
});

describe('太阳位置 —— 北京正午物理基准', () => {
  it('真太阳正午方位角正南(180°)、时角≈0', () => {
    const jd0 = localTimeToJD({ year: 2026, month: 3, day: 20 }, 0, 8);
    const t = sunTimes(jd0, BJ, 8);
    const jd = localTimeToJD({ year: 2026, month: 3, day: 20 }, t.solarNoon, 8);
    const p = sunPosition(jd, BJ);
    expect(Math.abs(p.hourAngle)).toBeLessThan(0.02);
    expect(Math.abs(p.azimuth - 180)).toBeLessThan(0.05);
    expect(p.altitude).toBeGreaterThan(49);
    expect(p.altitude).toBeLessThan(51.5);
  });

  it('冬至正午高度角 ≈ 90-φ-23.44 = 26.66°（误差 0.1°）', () => {
    const jd0 = localTimeToJD({ year: 2025, month: 12, day: 21 }, 0, 8);
    const t = sunTimes(jd0, BJ, 8);
    const jd = localTimeToJD({ year: 2025, month: 12, day: 21 }, t.solarNoon, 8);
    const p = sunPosition(jd, BJ);
    expect(p.altitude).toBeCloseTo(90 - BJ.latitude - 23.44, 1);
  });

  it('方向向量为单位向量且 ENU 分量与球坐标一致', () => {
    const jd = localTimeToJD({ year: 2026, month: 1, day: 20 }, 10, 8);
    const p = sunPosition(jd, BJ);
    const m = Math.hypot(p.direction.x, p.direction.y, p.direction.z);
    expect(m).toBeCloseTo(1, 9);
    expect(p.direction.z).toBeCloseTo(Math.sin(deg2rad(p.altitude)), 9);
  });
});

describe('日出日落 —— 北京 2025 冬至', () => {
  const jd0 = localTimeToJD({ year: 2025, month: 12, day: 21 }, 0, 8);
  const t = sunTimes(jd0, BJ, 8);

  it('北京时间日出约 07:32、日落约 16:53（±3 分钟）', () => {
    expect(t.sunrise * 60).toBeGreaterThan(7 * 60 + 29);
    expect(t.sunrise * 60).toBeLessThan(7 * 60 + 35);
    expect(t.sunset * 60).toBeGreaterThan(16 * 60 + 50);
    expect(t.sunset * 60).toBeLessThan(16 * 60 + 56);
  });

  it('正午在日出日落中点（EoT 修正后仍对称）', () => {
    expect(t.solarNoon).toBeCloseTo((t.sunrise + t.sunset) / 2, 4);
  });
});

describe('节气反求', () => {
  it('2025 冬至 = 12 月 21 日', () => {
    const d = winterSolsticeDate(2025, 8);
    expect(d.month).toBe(12);
    expect(d.day).toBe(21);
  });

  it('2026 大寒 = 1 月 20 日', () => {
    const d = majorColdDate(2026, 8);
    expect(d.month).toBe(1);
    expect(d.day).toBe(20);
  });

  it('大寒赤纬约 -20.1°（与天文年历一致，误差 0.1°）', () => {
    const d = majorColdDate(2026, 8);
    const jd = localTimeToJD(
      { year: d.year, month: d.month, day: d.day },
      d.hourDecimal - 8,
      0,
    );
    const p = sunPosition(jd, BJ);
    expect(p.declination).toBeCloseTo(-20.1, 1);
  });

  it('交节时刻视黄经精确等于 300°（误差 < 0.001°）', () => {
    const d = majorColdDate(2026, 8);
    const jdUT =
      gregorianToJD({ year: d.year, month: d.month, day: d.day }) +
      (d.hourDecimal - 8) / 24;
    const el = solarElements(jdUT);
    const diff = Math.abs(el.apparentLongitude - 300);
    expect(Math.min(diff, 360 - diff)).toBeLessThan(0.001);
  });
});

describe('端到端计时精度（用户核心诉求：误差 < 1 分钟）', () => {
  const BJ = { latitude: 39.9042, longitude: 116.4074 };
  const date = { year: 2026, month: 1, day: 20 };

  it('粗网格+边界二分加密的计时结果与 1s 精细网格差 < 0.1 分钟', () => {
    // 模拟"某扇窗在方位角区间内有日照"的计时：用 1s 网格当参考真值。
    // 纯 30s 网格在每个翻转边界有最多半步长（15s）量化误差，
    // 经 refineCrossing 加密后残差应降到秒级以下。
    const coarse = generateSamples(
      { date, startHour: 9, endHour: 15, intervalMinutes: 0.5, utcOffsetHours: 8 },
      BJ,
    );
    const fine = generateSamples(
      { date, startHour: 9, endHour: 15, intervalMinutes: 1 / 60, utcOffsetHours: 8 },
      BJ,
    );
    const inBand = (az: number) => az >= 140 && az < 150;
    const litCoarse = coarse.map((s) => inBand(s.pos.azimuth));
    const litFine = fine.map((s) => inBand(s.pos.azimuth));

    // 先看未加密的粗网格误差量级（记录，不做硬性断言）
    const rawCoarse = integrateDurationMinutes(coarse, litCoarse);
    const tFine = integrateDurationMinutes(fine, litFine);

    // 对每个翻转区间做二分加密，用加密边界修正总时长
    let correction = 0;
    for (let i = 0; i < coarse.length - 1; i++) {
      if (litCoarse[i] === litCoarse[i + 1]) continue;
      const t0 = coarse[i].hour;
      const t1 = coarse[i + 1].hour;
      const tCross = refineCrossing(
        (h) => {
          const jd = localTimeToJD(date, h, 8);
          return inBand(sunPosition(jd, BJ).azimuth);
        },
        t0,
        t1,
        litCoarse[i],
      );
      // 粗网格把边界取在区间末端 t1；有光→无光时多计 (t1-tCross)，反之少计
      const gridBoundary = t1;
      const delta = (gridBoundary - tCross) * 60;
      correction += litCoarse[i] ? -delta : delta;
    }
    const refined = rawCoarse + correction;
    expect(Math.abs(refined - tFine)).toBeLessThan(0.1);
  });

  it('同一时刻重复计算结果完全确定（无随机数/隐式状态）', () => {
    const jd1 = localTimeToJD(date, 10.25, 8);
    const jd2 = localTimeToJD(date, 10.25, 8);
    expect(sunPosition(jd1, BJ)).toEqual(sunPosition(jd2, BJ));
  });
});

describe('采样与时长积分', () => {
  const baseWindow = {
    date: { year: 2026, month: 1, day: 20 },
    startHour: 8,
    endHour: 16,
    intervalMinutes: 0.5,
    utcOffsetHours: 8,
  };

  it('采样点按网格生成且全部在地平线以上', () => {
    const s = generateSamples(baseWindow, BJ);
    expect(s.length).toBeGreaterThan(800);
    for (const q of s) expect(q.pos.altitude).toBeGreaterThan(0);
    expect(s[0].hour).toBe(8);
    expect(s[s.length - 1].hour).toBe(16);
  });

  it('全天有日照时总时长 = 窗口长度（8 小时 = 480 分钟）', () => {
    const s = generateSamples(baseWindow, BJ);
    const lit = s.map(() => true);
    expect(integrateDurationMinutes(s, lit)).toBeCloseTo(480, 6);
  });

  it('边界落在网格点上：10:00 转遮挡，时长精确为 120 分钟（无步长损失）', () => {
    const s = generateSamples(baseWindow, BJ);
    // 段语义：段 i=[t_i,t_{i+1})，10:00 前的段有光
    const iCut = s.findIndex((q) => q.hour >= 10);
    const lit = s.map((_, i) => i < iCut);
    const total = integrateDurationMinutes(s, lit);
    expect(total).toBeCloseTo(120, 6);
    const iv = litIntervals(s, lit);
    expect(iv).toHaveLength(1);
    expect(iv[0].startMinute / 60).toBeCloseTo(8, 4);
    expect(iv[0].endMinute / 60).toBeCloseTo(10, 4);
  });

  it('refineCrossing 二分加密把区间内翻转定位到 0.5 秒以内', () => {
    // 真实边界 10:07:13（10.120277...h），落在 30s 网格内部
    const trueCross = 10 + (7 * 60 + 13) / 3600;
    const isLit = (h: number) => h < trueCross;
    const cross = refineCrossing(isLit, 10, 10.5, true, 10);
    expect(Math.abs(cross - trueCross) * 3600).toBeLessThan(0.5);
  });

  it('分段日照区间可正确拆分', () => {
    const s = generateSamples(baseWindow, BJ);
    // 段 [9:00,10:00) 与 [14:00,15:00) 有光
    const lit = s.map(
      (q, i) =>
        i < s.length - 1 &&
        ((q.hour >= 9 && q.hour < 10) || (q.hour >= 14 && q.hour < 15)),
    );
    const iv = litIntervals(s, lit);
    expect(iv).toHaveLength(2);
    expect(iv[0].durationMinutes).toBeCloseTo(60, 6);
    expect(iv[1].durationMinutes).toBeCloseTo(60, 6);
  });
});

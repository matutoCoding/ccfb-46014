/**
 * 二十四节气日期反求 —— 节气定义为太阳视黄经 λ 等于 15° 整数倍的时刻。
 * 冬至 λ=270°，大寒 λ=300°。
 * 在节气附近的 ±2 天窗口内，视黄经随时间单调递增（约 0.0417°/分钟），
 * 用二分法反求 UT 时刻，再转北京时间，精度远高于 1 分钟。
 */
import { gregorianToJD, normalizeDeg } from './julian';
import { solarElements } from './sun';

export interface SolarTermDate {
  year: number;
  month: number;
  day: number;
  /** 节气交节的本地标准时（小时小数），用于报告标注 */
  hourDecimal: number;
}

/** 常用节气的视黄经（度） */
export const SOLAR_TERM_LONGITUDE = {
  winterSolstice: 270, // 冬至
  majorCold: 300, // 大寒
} as const;

/** 两个黄经角之间沿黄道递增方向的差（0~360） */
function longitudeDelta(from: number, to: number): number {
  return normalizeDeg(to - from);
}

/**
 * 求指定年份某节气的交节时刻（本地标准时）。
 * 搜索窗口取该节气"公历近似日"前后各 3 天，覆盖所有年份的实际偏差。
 */
export function solarTermDate(
  year: number,
  targetLongitude: number,
  utcOffsetHours: number,
  /** 该节气的近似公历日期（月,日），作为搜索中心 */
  approximate: { month: number; day: number },
): SolarTermDate {
  const jdCenter = gregorianToJD({ year, ...approximate });
  const lo = jdCenter - 3;
  const hi = jdCenter + 3;

  // 目标角相对窗口起点的累计行程
  const startLon = solarElements(lo).apparentLongitude;
  const targetTravel = longitudeDelta(startLon, targetLongitude);

  const f = (jd: number): number => {
    const travel = longitudeDelta(startLon, solarElements(jd).apparentLongitude);
    return travel - targetTravel;
  };

  // 二分 50 次：时间分辨率 6 天 / 2^50 ≪ 1 秒
  let a = lo;
  let b = hi;
  for (let i = 0; i < 50; i++) {
    const mid = (a + b) / 2;
    if (f(mid) < 0) a = mid;
    else b = mid;
  }
  const jdTerm = (a + b) / 2;

  // JD -> 本地公历日期
  const localJD = jdTerm + utcOffsetHours / 24;
  const civil = jdToGregorian(localJD);
  const hourDecimal = (((localJD + 0.5) % 1) + 1) % 1 * 24;
  return { ...civil, hourDecimal };
}

/** 儒略日 -> 公历（Meeus ch.7 逆变换） */
export function jdToGregorian(jd: number): { year: number; month: number; day: number } {
  const z = Math.floor(jd + 0.5);
  const f = jd + 0.5 - z;
  let a: number;
  if (z < 2299161) {
    a = z;
  } else {
    const alpha = Math.floor((z - 1867216.25) / 36524.25);
    a = z + 1 + alpha - Math.floor(alpha / 4);
  }
  const b = a + 1524;
  const c = Math.floor((b - 122.1) / 365.25);
  const d = Math.floor(365.25 * c);
  const e = Math.floor((b - d) / 30.6001);
  const day = b - d - Math.floor(30.6001 * e) + f;
  const month = e < 14 ? e - 1 : e - 13;
  const year = month > 2 ? c - 4716 : c - 4715;
  return { year, month, day: Math.floor(day) };
}

/** 便捷封装：冬至日期（交节时刻，本地标准时） */
export function winterSolsticeDate(year: number, utcOffsetHours: number): SolarTermDate {
  return solarTermDate(year, SOLAR_TERM_LONGITUDE.winterSolstice, utcOffsetHours, {
    month: 12,
    day: 21,
  });
}

/** 便捷封装：大寒日期（交节时刻，本地标准时） */
export function majorColdDate(year: number, utcOffsetHours: number): SolarTermDate {
  return solarTermDate(year, SOLAR_TERM_LONGITUDE.majorCold, utcOffsetHours, {
    month: 1,
    day: 20,
  });
}

/** 分析日预设（审查用的标准日，取交节当日） */
export type AnalysisPreset = 'majorCold' | 'winterSolstice' | 'custom';

/** 求分析日的公历日期 */
export function resolveAnalysisDate(
  preset: Exclude<AnalysisPreset, 'custom'>,
  year: number,
  utcOffsetHours: number,
): { year: number; month: number; day: number } {
  const t =
    preset === 'majorCold'
      ? majorColdDate(year, utcOffsetHours)
      : winterSolsticeDate(year, utcOffsetHours);
  return { year: t.year, month: t.month, day: t.day };
}

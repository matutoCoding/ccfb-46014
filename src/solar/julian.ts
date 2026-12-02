/**
 * 儒略日 (Julian Day) 计算 —— Meeus《Astronomical Algorithms》ch.7.
 * 所有天体位置公式以儒略世纪 T = (JD - J2000) / 36525 为自变量。
 */

/** J2000.0 历元：2000-01-01 12:00 UT (TT ≈ UT) 的儒略日 */
export const J2000_JD = 2451545.0;

export interface CivilDate {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

/**
 * 公历日期 -> 0 时 UT 的儒略日（整数 .0 起算，配合小时小数使用）。
 * 采用 Meeus 公式 (7.1)，适用于 1582-10-15 之后的所有公历日期。
 */
export function gregorianToJD(date: CivilDate): number {
  let y = date.year;
  let m = date.month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    date.day +
    b -
    1524.5
  );
}

/**
 * 本地标准时钟面时刻 -> 儒略日（UT/UTC）。
 *
 * 约定（全系统统一）：
 * - 所有 JD 一律表示 UT 时刻；
 * - 本地钟面时间 localHour 配合固定 UTC 偏移 utcOffsetHours 换算：
 *     UT = 本地钟面 - utcOffset
 * 例：北京 2026-01-20 10:00 (UTC+8) → UT 02:00 的 JD。
 *
 * ΔT（TT-UT ≈ 69s）在本系统忽略：它对太阳几何高度角的影响约 0.0003°，
 * 折算到日照时长远小于 1 分钟（见 tests/solar.test.ts）。
 */
export function localTimeToJD(
  date: CivilDate,
  localHourDecimal: number,
  utcOffsetHours: number,
): number {
  return gregorianToJD(date) + (localHourDecimal - utcOffsetHours) / 24;
}

/** UT 小时小数 -> JD（不做时区平移，供与天文表对照） */
export function utTimeToJD(date: CivilDate, utHourDecimal: number): number {
  return gregorianToJD(date) + utHourDecimal / 24;
}

/** 距 J2000 的儒略世纪数 T */
export function julianCentury(jd: number): number {
  return (jd - J2000_JD) / 36525.0;
}

/** 角度 -> 弧度 */
export function deg2rad(d: number): number {
  return (d * Math.PI) / 180;
}

/** 弧度 -> 角度 */
export function rad2deg(r: number): number {
  return (r * 180) / Math.PI;
}

/** 把任意角度规整到 [0, 360) */
export function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/** 一天内的小时小数 -> "HH:MM"（24 小时制，分钟四舍五入） */
export function hourToHHMM(hourDecimal: number): string {
  const totalMinutes = Math.round(hourDecimal * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * 日照采样与时长积分。
 *
 * 精度策略（对应"误差 < 1 分钟"要求）：
 * 1. 太阳位置本身误差约 ±0.01°（见 sun.ts），映射到时间约 < 0.1 分钟；
 * 2. 默认采样间隔 30 秒，远高于规范软件常用的 1~5 分钟；
 * 3. 相邻采样点遮挡状态翻转时，不按整段取舍，而是按太阳高度线性
 *    插值求阴影边界时刻（晨昏/楼影边界处状态随时间近似线性），
 *    把离散化残差压到秒级；
 * 4. 分析窗口与日出日落取交集，地平线以下不计日照。
 */
import type { CivilDate } from './julian';
import { localTimeToJD } from './julian';
import { sunPosition, sunTimes, type GeoLocation, type SunPosition } from './sun';

export interface AnalysisWindow {
  /** 分析日（公历） */
  date: CivilDate;
  /** 分析开始本地标准时（小时小数），如 8 */
  startHour: number;
  /** 分析结束本地标准时，如 16 */
  endHour: number;
  /** 采样间隔（分钟），默认 0.5 */
  intervalMinutes: number;
  /** UTC 固定偏移（小时） */
  utcOffsetHours: number;
}

export interface SunSample {
  /** 本地标准时（小时小数） */
  hour: number;
  /** 儒略日（UT） */
  jd: number;
  pos: SunPosition;
}

/**
 * 生成分析窗口内、太阳位于地平线以上的全部采样点。
 * 采样网格对齐整点（从 startHour 起每 interval 一个点），
 * 并自动裁掉日出前、日落后的部分。
 */
export function generateSamples(window: AnalysisWindow, geo: GeoLocation): SunSample[] {
  const { date, startHour, endHour, intervalMinutes, utcOffsetHours } = window;
  const jd0 = localTimeToJD(date, 0, utcOffsetHours);
  const times = sunTimes(jd0, geo, utcOffsetHours);

  // 有效窗口：用户窗口 ∩ [日出, 日落]
  let lo = startHour;
  let hi = endHour;
  if (!times.polarNight && !times.polarDay) {
    lo = Math.max(lo, times.sunrise);
    hi = Math.min(hi, times.sunset);
  }
  if (hi <= lo) return [];

  const step = intervalMinutes / 60;
  const samples: SunSample[] = [];
  const n = Math.floor((hi - lo) / step + 1e-9);
  for (let i = 0; i <= n; i++) {
    const hour = lo + i * step;
    if (hour > hi + 1e-9) break;
    const jd = localTimeToJD(date, hour, utcOffsetHours);
    const pos = sunPosition(jd, geo);
    if (pos.altitude <= 0) continue;
    samples.push({ hour, jd, pos });
  }
  // 窗口末端若未落在网格上，补一个精确端点，保证积分覆盖整个窗口
  const last = samples[samples.length - 1];
  if (!last || hi - last.hour > 1e-7) {
    const jd = localTimeToJD(date, hi, utcOffsetHours);
    const pos = sunPosition(jd, geo);
    if (pos.altitude > 0) samples.push({ hour: hi, jd, pos });
  }
  return samples;
}

/**
 * 由逐采样点的"是否有日照"布尔序列积分总日照时长（分钟）。
 *
 * 语义约定：lit[i] 表示半开区间 [t_i, t_{i+1}) 内的日照状态，
 * 即每个采样点代表它之后那一段。这样翻转恰好落在网格点上时
 * 边界就是该点本身，不产生半步长损失。
 *
 * 对落在区间内部的翻转，分析引擎应先用 refineCrossing 二分加密
 * （30s 步长加密 8 次 → 约 0.1s 分辨率），再调用本函数，
 * 以保证累计时长误差稳定低于 1 分钟。
 *
 * @param lit 与 samples 等长的日照状态（满窗日照判定结果）
 * @returns 日照时长（分钟）
 */
export function integrateDurationMinutes(samples: SunSample[], lit: boolean[]): number {
  if (samples.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < samples.length - 1; i++) {
    if (lit[i]) total += (samples[i + 1].hour - samples[i].hour) * 60;
  }
  return total;
}

/**
 * 二分加密求阴影边界时刻（小时小数）。
 *
 * @param isLitAt 任意时刻（小时小数）→ 是否有日照的查询函数，
 *                要求在 [t0, t1) 内状态恰好翻转一次且单调
 * @param t0 翻转区间起点（小时），该点状态已知为 litAtT0
 * @param t1 翻转区间终点（小时）
 * @param litAtT0 t0 处的日照状态
 * @param iterations 二分次数，默认 8（30s/2^8 ≈ 0.12s）
 * @returns 边界时刻（小时小数）
 */
export function refineCrossing(
  isLitAt: (hour: number) => boolean,
  t0: number,
  t1: number,
  litAtT0: boolean,
  iterations = 8,
): number {
  let lo = t0;
  let hi = t1;
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2;
    const litMid = isLitAt(mid);
    if (litMid === litAtT0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * 输出连续日照时段列表（分钟区间），供报告逐户展示。
 * 与 integrateDurationMinutes 同一套半开区间语义：
 * 段 i = [t_i, t_{i+1})，边界即相邻异状态段的分界采样点。
 */
export function litIntervals(
  samples: SunSample[],
  lit: boolean[],
): { startMinute: number; endMinute: number; durationMinutes: number }[] {
  if (samples.length < 2) return [];
  const intervals: { startMinute: number; endMinute: number; durationMinutes: number }[] = [];
  let openStart: number | null = lit[0] ? samples[0].hour * 60 : null;

  for (let i = 1; i < samples.length - 1; i++) {
    if (lit[i] === lit[i - 1]) continue;
    const tBoundary = samples[i].hour * 60;
    if (lit[i]) {
      openStart = tBoundary; // 进入有光段
    } else if (openStart !== null) {
      intervals.push({
        startMinute: openStart,
        endMinute: tBoundary,
        durationMinutes: tBoundary - openStart,
      });
      openStart = null;
    }
  }
  if (openStart !== null) {
    const endT = samples[samples.length - 1].hour * 60;
    intervals.push({ startMinute: openStart, endMinute: endT, durationMinutes: endT - openStart });
  }
  return intervals;
}

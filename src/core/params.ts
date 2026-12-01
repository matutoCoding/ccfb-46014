import { SOLAR_TERMS } from './solar';
import type { SolarParams } from './types';
import { uid } from './math-utils';

/** 大寒日默认参数(GB 50180 住宅大寒日满窗 2 小时) */
export function defaultSolarParams(projectId: string): SolarParams {
  const dahan = SOLAR_TERMS.find((t) => t.name === '大寒')!;
  return {
    id: uid('sp'),
    projectId,
    termKey: 'dahan',
    customDate: { year: new Date().getFullYear(), month: dahan.month, day: dahan.day },
    startHour: 8,
    endHour: 16,
    intervalMinutes: 1,
    targetMinutes: 120,
    useRefraction: false,
    minElevationDeg: 0,
  };
}

/** 冬至日参数(部分城市/旧区改造用 1 小时标准) */
export function winterSolsticeParams(projectId: string, year: number): SolarParams {
  return {
    ...defaultSolarParams(projectId),
    termKey: 'dongzhi',
    customDate: { year, month: 12, day: 22 },
    targetMinutes: 60,
  };
}

/** 由参数解析出实际分析日期 */
export function resolveAnalysisDate(p: SolarParams): { year: number; month: number; day: number } {
  if (p.termKey === 'custom') return p.customDate;
  const name = p.termKey === 'dahan' ? '大寒' : '冬至';
  const term = SOLAR_TERMS.find((t) => t.name === name)!;
  const year = p.customDate.year;
  return { year, month: term.month, day: term.day };
}

/** 生成全天采样时刻(钟表分钟数组),并做高度角预筛由调用方处理 */
export function sampleMinutes(p: SolarParams): number[] {
  const out: number[] = [];
  const start = p.startHour * 60;
  const end = p.endHour * 60;
  for (let m = start; m <= end; m += p.intervalMinutes) out.push(m);
  return out;
}

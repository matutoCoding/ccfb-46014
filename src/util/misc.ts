/** 轻量 id 生成（无需外部依赖） */
let counter = 0;
export function uid(prefix = 'id'): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

/** 数字限幅 */
export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** 分钟数 -> HH:MM */
export function minutesToHHMM(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** 小时小数 -> HH:MM */
export function hourToHHMM(hour: number): string {
  return minutesToHHMM(hour * 60);
}

/** 简单深拷贝（结构化数据，无函数） */
export function deepClone<T>(v: T): T {
  return structuredClone(v);
}

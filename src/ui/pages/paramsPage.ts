/** 日照参数页：大寒/冬至/自定义日期、时间段、采样间隔、达标线、加密设置 */
import { h } from '../dom';
import { toast } from '../dom';
import { store } from '../../state/store';
import { resolveAnalysisDate } from '../../solar/terms';
import { localTimeToJD } from '../../solar/julian';
import { sunTimes } from '../../solar/sun';
import { hourToHHMM } from '../../util/misc';
import type { AnalysisPreset } from '../../model/types';

export function renderParamsPage(): HTMLElement {
  const s = store.getState();
  const st = s.settings;
  const root = h('div', {});

  const presetSel = h('select', { id: 'p-preset' },
    h('option', { value: 'majorCold' }, '大寒日（住宅满窗 2 小时标准）'),
    h('option', { value: 'winterSolstice' }, '冬至日'),
    h('option', { value: 'custom' }, '自定义日期'),
  ) as HTMLSelectElement;
  presetSel.value = st.preset;

  const card = h('div', { class: 'card' },
    h('h2', {}, '分析日与时间窗口'),
    h('div', { class: 'grid-2' },
      fld('分析日', presetSel),
      fld('年份（节气反求用）', numInput('p-year', st.year, 1)),
      fld('开始时间（小时，24h 制）', numInput('p-start', st.startHour, 0.25)),
      fld('结束时间（小时）', numInput('p-end', st.endHour, 0.25)),
      fld('采样间隔（分钟，越小越精确）', numInput('p-interval', st.intervalMinutes, 0.5)),
      fld('满窗达标线（分钟，国标 120）', numInput('p-threshold', st.thresholdMinutes, 1)),
      fld('边界二分加密次数（8 ≈ 0.1 秒精度）', numInput('p-refine', st.refinementIterations, 1)),
      fld('自定义日期（preset=自定义 时生效）', (() => {
        const d = st.customDate ?? { year: st.year, month: 1, day: 20 };
        const i = h('input', { id: 'p-custom' }) as HTMLInputElement;
        i.type = 'date';
        i.value = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
        return i;
      })()),
    ),
    h('div', { class: 'row', style: 'margin-top:14px' },
      h('button', { onclick: save }, '保存参数'),
      h('span', { class: 'muted', id: 'p-info' }),
    ),
  );
  root.append(card);

  // 天文信息卡
  const astro = h('div', { class: 'card' }, h('h2', {}, '当日天文参数（Meeus/NOAA 算法实时计算）'), h('div', { id: 'astro' }));
  root.append(astro);

  function refreshAstro() {
    const el = document.getElementById('astro')!;
    if (!s.project) {
      el.replaceChildren(h('div', { class: 'muted' }, '请先打开项目'));
      return;
    }
    const preset = (document.getElementById('p-preset') as HTMLSelectElement).value as AnalysisPreset;
    const year = parseFloat((document.getElementById('p-year') as HTMLInputElement).value);
    let date;
    if (preset === 'custom') {
      const v = (document.getElementById('p-custom') as HTMLInputElement).value;
      const [y, m, d] = v.split('-').map(Number);
      date = { year: y, month: m, day: d };
    } else {
      date = resolveAnalysisDate(preset === 'winterSolstice' ? 'winterSolstice' : 'majorCold', year, s.project!.utcOffset);
    }
    const jd0 = localTimeToJD(date, 0, s.project.utcOffset);
    const t = sunTimes(jd0, { latitude: s.project.latitude, longitude: s.project.longitude }, s.project.utcOffset);
    const rows: [string, string][] = [
      ['分析日期', `${date.year} 年 ${date.month} 月 ${date.day} 日`],
      ['日出（本地标准时）', t.polarNight ? '极夜' : hourToHHMM(t.sunrise)],
      ['太阳正午', t.polarNight || t.polarDay ? '—' : hourToHHMM(t.solarNoon)],
      ['日落', t.polarNight ? '极夜' : hourToHHMM(t.sunset)],
      ['可照时长（日出→日落）', t.polarNight ? '0' : `${Math.round((t.sunset - t.sunrise) * 60)} 分钟`],
    ];
    el.replaceChildren(
      h('table', {}, h('tbody', {}, ...rows.map(([k, v]) =>
        h('tr', {}, h('td', { style: 'width:240px;color:var(--ink-soft)' }, k), h('td', { class: 'num' }, v))))),
    );
    document.getElementById('p-info')!.textContent =
      `采样间隔 ${st.intervalMinutes} 分钟，窗口 ${hourToHHMM(st.startHour)}–${hourToHHMM(st.endHour)}`;
  }
  presetSel.addEventListener('change', refreshAstro);
  queueMicrotask(refreshAstro);

  function save() {
    const customVal = (document.getElementById('p-custom') as HTMLInputElement).value;
    const [cy, cm, cd] = customVal.split('-').map(Number);
    store.updateSettings({
      preset: (document.getElementById('p-preset') as HTMLSelectElement).value as AnalysisPreset,
      year: num('p-year'),
      startHour: num('p-start'),
      endHour: num('p-end'),
      intervalMinutes: num('p-interval'),
      thresholdMinutes: num('p-threshold'),
      refinementIterations: Math.round(num('p-refine')),
      customDate: { year: cy, month: cm, day: cd },
    });
    toast('日照参数已保存');
    refreshAstro();
  }

  return root;
}

function fld(label: string, control: HTMLElement) {
  return h('div', { class: 'field' }, h('label', {}, label), control);
}
function numInput(id: string, value: number, step: number) {
  const el = h('input', { id, value: String(value) }) as HTMLInputElement;
  el.type = 'number';
  el.step = String(step);
  return el;
}
function num(id: string) {
  return parseFloat((document.getElementById(id) as HTMLInputElement).value);
}

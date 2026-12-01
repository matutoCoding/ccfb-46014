/** 极简 DOM 构建 helper(支持 SVG 命名空间、事件、ref) */
export type Child = Node | string | number | false | null | undefined;

interface HOptions {
  class?: string;
  style?: string | Record<string, string>;
  attrs?: Record<string, string | number | boolean>;
  on?: Record<string, EventListener>;
  ref?: (el: HTMLElement) => void;
  dataset?: Record<string, string>;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: HOptions | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  applyOpts(el, opts);
  appendChildren(el, children);
  return el;
}

export function svg(tag: string, opts: HOptions | null, ...children: Child[]): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  applyOpts(el as unknown as HTMLElement, opts);
  appendChildren(el as unknown as HTMLElement, children);
  return el;
}

function applyOpts(el: HTMLElement, opts: HOptions | null) {
  if (!opts) return;
  if (opts.class) el.className = opts.class;
  if (typeof opts.style === 'string') el.setAttribute('style', opts.style);
  else if (opts.style) Object.assign(el.style, opts.style);
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      if (v === false) continue;
      el.setAttribute(k, String(v));
    }
  }
  if (opts.on) {
    for (const [evt, fn] of Object.entries(opts.on)) el.addEventListener(evt, fn);
  }
  if (opts.dataset) Object.assign(el.dataset, opts.dataset);
  opts.ref?.(el);
}

function appendChildren(el: HTMLElement, children: Child[]) {
  for (const c of children) {
    if (c === false || c === null || c === undefined) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el: HTMLElement) {
  el.replaceChildren();
}

export function mount(el: HTMLElement, node: Node) {
  el.replaceChildren(node);
}

export function label(text: string, forId?: string) {
  return h('label', { class: 'field-label', attrs: forId ? { for: forId } : {} }, text);
}

export function numberInput(value: number, onInput: (v: number) => void, step = 1, min?: number, max?: number) {
  return h('input', {
    class: 'input',
    attrs: { type: 'number', value, step, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) },
    on: {
      input: (e) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(v)) onInput(v);
      },
    },
  });
}

export function textInput(value: string, onInput: (v: string) => void) {
  return h('input', {
    class: 'input',
    attrs: { type: 'text', value },
    on: { input: (e) => onInput((e.target as HTMLInputElement).value) },
  });
}

export function selectInput<T extends string>(
  value: T,
  options: ReadonlyArray<{ value: T; label: string }>,
  onChange: (v: T) => void,
) {
  const sel = h('select', {
    class: 'input',
    on: { change: (e) => onChange((e.target as HTMLSelectElement).value as T) },
  });
  for (const o of options) {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.label;
    if (o.value === value) opt.selected = true;
    sel.append(opt);
  }
  return sel;
}

export function button(text: string, onClick: () => void, kind: 'primary' | 'ghost' | 'danger' = 'ghost') {
  return h('button', { class: `btn btn-${kind}`, on: { click: onClick } }, text);
}

export function fieldRow(labelText: string, control: Node, hint?: string) {
  return h('div', { class: 'field-row' },
    label(labelText),
    control,
    hint ? h('div', { class: 'field-hint' }, hint) : null,
  );
}

/** 轻量 toast 提示 */
let timer: number | undefined;
export function toast(message: string, duration = 2600) {
  let el = document.querySelector<HTMLElement>('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.append(el);
  }
  el.textContent = message;
  el.style.opacity = '1';
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (el) el.style.opacity = '0';
  }, duration);
}

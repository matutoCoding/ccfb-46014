/** 哈希路由：六个页面对应六个渲染模块 */
import { clear, h } from './dom';
import { store } from '../state/store';
import { renderProjectPage } from './pages/projectPage';
import { renderBuildingPage } from './pages/buildingPage';
import { renderParamsPage } from './pages/paramsPage';
import { renderShadowPage } from './pages/shadowPage';
import { renderWindowPage } from './pages/windowPage';
import { renderReportPage } from './pages/reportPage';

export interface PageDef {
  hash: string;
  title: string;
  icon: string;
  render: () => Promise<HTMLElement> | HTMLElement;
}

export const PAGES: PageDef[] = [
  { hash: '#/project', title: '项目', icon: '🏗', render: renderProjectPage },
  { hash: '#/building', title: '建筑建模', icon: '🏢', render: renderBuildingPage },
  { hash: '#/params', title: '日照参数', icon: '🕐', render: renderParamsPage },
  { hash: '#/shadow', title: '阴影推演', icon: '🌓', render: renderShadowPage },
  { hash: '#/window', title: '窗户分析', icon: '🪟', render: renderWindowPage },
  { hash: '#/report', title: '审查报告', icon: '📋', render: renderReportPage },
];

export function currentHash(): string {
  return location.hash || PAGES[0].hash;
}

export async function navigate() {
  const hash = currentHash();
  const page = PAGES.find((p) => p.hash === hash) ?? PAGES[0];

  // 导航高亮
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === page.hash));
  document.getElementById('page-title')!.textContent = page.title;

  const root = document.getElementById('page')!;
  clear(root);
  const loading = h('div', { class: 'empty' }, '加载中…');
  root.append(loading);
  try {
    const node = await page.render();
    clear(root);
    root.append(node);
  } catch (err) {
    clear(root);
    root.append(h('div', { class: 'empty' }, `页面错误：${(err as Error).message}`));
  }
}

export function initNav() {
  const nav = document.getElementById('nav')!;
  clear(nav);
  for (const p of PAGES) {
    nav.append(
      h('a', { href: p.hash }, h('span', { class: 'nav-ico' }, p.icon), h('span', {}, p.title)),
    );
  }
  window.addEventListener('hashchange', navigate);
}

export function refreshProjectChip() {
  store.subscribe((s) => {
    const chip = document.getElementById('project-chip')!;
    chip.textContent = s.project
      ? `${s.project.name}　|　${s.buildings.length} 栋楼 · ${s.windows.length} 扇窗`
      : '未打开项目';
  });
}

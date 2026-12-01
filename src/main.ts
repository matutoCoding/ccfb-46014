import './ui/styles.css';
import { h, mount } from './ui/dom';
import { store } from './state/store';
import { renderProjectPage } from './pages/project-page';
import { renderBuildingPage } from './pages/building-page';
import { renderSolarPage } from './pages/solar-page';
import { renderShadowPage } from './pages/shadow-page';
import { renderWindowPage } from './pages/window-page';
import { renderReportPage } from './pages/report-page';

type Route = 'project' | 'building' | 'solar' | 'shadow' | 'window' | 'report';

const NAV: Array<{ key: Route; label: string; needProject: boolean }> = [
  { key: 'project', label: '项目', needProject: false },
  { key: 'building', label: '建筑建模', needProject: true },
  { key: 'solar', label: '日照参数', needProject: true },
  { key: 'shadow', label: '阴影推演', needProject: true },
  { key: 'window', label: '窗户分析', needProject: true },
  { key: 'report', label: '审查报告', needProject: true },
];

let currentRoute: Route = 'project';
let disposePage: (() => void) | null = null;
let headerMetaEl: HTMLElement | null = null;

function navigate(route: Route, updateHash = true) {
  if (route === currentRoute && disposePage) return;
  const s = store.state;
  const navDef = NAV.find((n) => n.key === route)!;
  if (navDef.needProject && !s.currentProjectId) return;

  // 严格生命周期:先销毁旧页(释放 WebGL 上下文),再挂载新页
  disposePage?.();
  disposePage = null;
  currentRoute = route;
  if (updateHash) history.replaceState(null, '', '#' + route);
  renderApp();
}

function renderApp() {
  const app = document.getElementById('app')!;
  const s = store.state;
  const project = s.projects.find((p) => p.id === s.currentProjectId);

  const nav = h('nav', { class: 'nav' },
    ...NAV.map((n) => h('div', {
      class: `nav-item ${currentRoute === n.key ? 'active' : ''} ${n.needProject && !project ? 'disabled' : ''}`,
      on: { click: () => navigate(n.key) },
    }, n.label)),
  );

  const header = h('header', { class: 'app-header' },
    h('div', { class: 'app-title' }, '住宅日照分析系统',
      h('small', null, 'WebGL2 · Shadow Map · NOAA SPA')),
    nav,
    h('div', { class: 'header-spacer' }),
    h('div', {
      class: 'header-meta',
      ref: (el) => { headerMetaEl = el; },
    }, project ? `当前:${project.name}` : '未打开项目'),
  );

  const pageRoot = h('div', { style: { flex: '1', display: 'flex', minHeight: '0' } });
  mount(app, h('div', { style: { display: 'contents' } }, header, pageRoot));

  switch (currentRoute) {
    case 'project': renderProjectPage(pageRoot); break;
    case 'building': renderBuildingPage(pageRoot); break;
    case 'solar': renderSolarPage(pageRoot); break;
    case 'shadow': renderShadowPage(pageRoot); break;
    case 'window': renderWindowPage(pageRoot); break;
    case 'report': renderReportPage(pageRoot); break;
  }
  disposePage = (pageRoot as unknown as { __disposePage?: () => void }).__disposePage ?? null;
}

async function bootstrap() {
  await store.loadProjects();
  // 项目开关时只刷新 header 文案
  let lastProjectId = store.state.currentProjectId;
  store.subscribe((st) => {
    if (st.currentProjectId !== lastProjectId) {
      lastProjectId = st.currentProjectId;
      const proj = st.projects.find((p) => p.id === st.currentProjectId);
      if (headerMetaEl) headerMetaEl.textContent = proj ? `当前:${proj.name}` : '未打开项目';
    }
  });

  const hash = location.hash.replace('#', '') as Route;
  const initial = NAV.some((n) => n.key === hash) ? hash : 'project';
  window.addEventListener('hashchange', () => {
    const r = location.hash.replace('#', '') as Route;
    if (NAV.some((n) => n.key === r)) navigate(r, false);
  });
  navigate(initial, false);
}

bootstrap();

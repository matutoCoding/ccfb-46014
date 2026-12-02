/** 应用入口：初始化导航、项目状态芯片与首屏路由 */
import { initNav, navigate, refreshProjectChip } from './router';

initNav();
refreshProjectChip();
if (!location.hash) location.hash = '#/project';
navigate();

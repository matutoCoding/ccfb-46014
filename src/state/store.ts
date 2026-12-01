/** 极简响应式 store:订阅-发布,持久化由调用方配合 storage 完成 */
import type {
  Project,
  Building,
  SolarParams,
  WindowSettings,
  WindowRecord,
  AnalysisSnapshot,
} from '../core/types';
import { idbGetAll, idbGetAllByIndex, idbPut, idbDelete, idbClear, idbBulkPut } from '../core/storage';
import { defaultSolarParams } from '../core/params';
import { defaultWindowSettings } from '../core/windows';
import { uid } from '../core/math-utils';

export interface AppState {
  projects: Project[];
  currentProjectId: string | null;
  buildings: Building[];
  params: SolarParams | null;
  windowSettings: WindowSettings | null;
  windows: WindowRecord[];
  snapshots: AnalysisSnapshot[];
  selectedBuildingId: string | null;
  /** 当前查看的快照(窗户分析/报告页用) */
  currentSnapshotId: string | null;
}

type Listener = (s: AppState) => void;

class Store {
  state: AppState = {
    projects: [],
    currentProjectId: null,
    buildings: [],
    params: null,
    windowSettings: null,
    windows: [],
    snapshots: [],
    selectedBuildingId: null,
    currentSnapshotId: null,
  };
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn(this.state);
  }

  /** 不可变更新 */
  update(patch: Partial<AppState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  async loadProjects() {
    const projects = await idbGetAll<Project>('projects');
    projects.sort((a, b) => b.updatedAt - a.updatedAt);
    this.update({ projects });
  }

  async createProject(
    input: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>,
  ): Promise<Project> {
    const now = Date.now();
    const project: Project = {
      ...input,
      id: uid('proj'),
      createdAt: now,
      updatedAt: now,
    };
    await idbPut('projects', project);
    await idbPut('solarParams', defaultSolarParams(project.id));
    await idbPut('windowSettings', defaultWindowSettings(project.id));
    await this.loadProjects();
    await this.openProject(project.id);
    return project;
  }

  async saveProject(project: Project) {
    const next = { ...project, updatedAt: Date.now() };
    await idbPut('projects', next);
    this.update({
      projects: this.state.projects.map((p) => (p.id === next.id ? next : p)),
    });
  }

  async deleteProject(id: string) {
    await idbDelete('projects', id);
    const buildings = await idbGetAllByIndex<Building>('buildings', id);
    for (const b of buildings) await idbDelete('buildings', b.id);
    if (this.state.currentProjectId === id) {
      this.update({ currentProjectId: null, buildings: [], windows: [], params: null, snapshots: [] });
    }
    await this.loadProjects();
  }

  async openProject(id: string) {
    const [buildings, paramsList, settingsList, snapshots] = await Promise.all([
      idbGetAllByIndex<Building>('buildings', id),
      idbGetAllByIndex<SolarParams>('solarParams', id),
      idbGetAllByIndex<WindowSettings>('windowSettings', id),
      idbGetAllByIndex<AnalysisSnapshot>('snapshots', id),
    ]);
    buildings.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
    snapshots.sort((a, b) => b.computedAt - a.computedAt);
    const windows = await this.loadWindows(id);
    this.update({
      currentProjectId: id,
      buildings,
      params: paramsList[0] ?? defaultSolarParams(id),
      windowSettings: settingsList[0] ?? defaultWindowSettings(id),
      snapshots,
      windows,
      selectedBuildingId: null,
      currentSnapshotId: snapshots[0]?.id ?? null,
    });
  }

  private async loadWindows(projectId: string): Promise<WindowRecord[]> {
    const all = await idbGetAll<WindowRecord & { projectId?: string }>('windowRecords');
    return all.filter((w) => w.projectId === projectId) as WindowRecord[];
  }

  async saveBuilding(building: Building) {
    const next = { ...building, updatedAt: Date.now() };
    await idbPut('buildings', next);
    const buildings = this.state.buildings.some((b) => b.id === next.id)
      ? this.state.buildings.map((b) => (b.id === next.id ? next : b))
      : [...this.state.buildings, next];
    this.update({ buildings, selectedBuildingId: next.id });
  }

  async deleteBuilding(id: string) {
    await idbDelete('buildings', id);
    this.update({
      buildings: this.state.buildings.filter((b) => b.id !== id),
      selectedBuildingId: this.state.selectedBuildingId === id ? null : this.state.selectedBuildingId,
    });
  }

  async saveParams(params: SolarParams) {
    await idbPut('solarParams', params);
    this.update({ params });
  }

  async saveWindowSettings(s: WindowSettings) {
    await idbPut('windowSettings', s);
    this.update({ windowSettings: s });
  }

  async replaceWindows(windows: WindowRecord[], projectId: string) {
    // 简化:全量替换(项目规模下成本可忽略)
    await idbClear('windowRecords');
    const tagged = windows.map((w) => ({ ...w, projectId }));
    if (tagged.length) await idbBulkPut('windowRecords', tagged);
    this.update({ windows });
  }

  async saveSnapshot(snapshot: AnalysisSnapshot) {
    await idbPut('snapshots', snapshot);
    const snapshots = [snapshot, ...this.state.snapshots.filter((s) => s.id !== snapshot.id)];
    this.update({ snapshots, currentSnapshotId: snapshot.id });
  }

  selectBuilding(id: string | null) {
    this.update({ selectedBuildingId: id });
  }
}

export const store = new Store();

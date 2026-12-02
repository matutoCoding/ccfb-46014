/**
 * 集中式应用状态仓库：单例 + 订阅通知 + IndexedDB 持久化。
 * UI 各页面只读快照、通过 action 修改，修改后自动落库。
 */
import type {
  AnalysisResult,
  AnalysisSettings,
  Building,
  Project,
  WindowSpec,
} from '../model/types';
import { DEFAULT_ANALYSIS } from '../model/types';
import { storage } from '../storage/db';
import { deepClone } from '../util/misc';

export interface AppState {
  project: Project | null;
  buildings: Building[];
  windows: WindowSpec[];
  settings: AnalysisSettings;
  latestResult: AnalysisResult | null;
  /** 当前选中建筑/窗户 id */
  selectedBuildingId: string | null;
  loading: boolean;
}

type Listener = (state: AppState) => void;

const initialState: AppState = {
  project: null,
  buildings: [],
  windows: [],
  settings: { ...DEFAULT_ANALYSIS },
  latestResult: null,
  selectedBuildingId: null,
  loading: false,
};

class Store {
  private state: AppState = { ...initialState };
  private listeners = new Set<Listener>();

  getState(): AppState {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn(this.state);
  }

  /** 批量更新，只触发一次通知与一次回调 */
  private patch(partial: Partial<AppState>) {
    this.state = { ...this.state, ...partial };
    this.emit();
  }

  // ---------- 项目 ----------
  async createProject(project: Project) {
    await storage.putProject(project);
    this.patch({ project, buildings: [], windows: [], latestResult: null });
  }

  async loadProject(id: string) {
    this.patch({ loading: true });
    const project = await storage.getProject(id);
    if (!project) {
      this.patch({ loading: false });
      return;
    }
    const buildings = await storage.listBuildings(id);
    const windows = await storage.listWindows(id);
    const results = await storage.listResults(id);
    const latestResult = results.sort((a, b) => b.computedAt - a.computedAt)[0] ?? null;
    this.patch({ project, buildings, windows, latestResult, loading: false });
  }

  async listProjects() {
    return storage.listProjects();
  }

  // ---------- 建筑 ----------
  async addBuilding(b: Building) {
    await storage.putBuilding(b);
    this.patch({ buildings: [...this.state.buildings, b], selectedBuildingId: b.id });
  }

  async updateBuilding(id: string, patch: Partial<Building>) {
    const buildings = this.state.buildings.map((b) =>
      b.id === id ? { ...b, ...patch, id: b.id } : b,
    );
    const updated = buildings.find((b) => b.id === id)!;
    await storage.putBuilding(updated);
    this.patch({ buildings });
  }

  async removeBuilding(id: string) {
    await storage.deleteBuilding(id);
    this.patch({
      buildings: this.state.buildings.filter((b) => b.id !== id),
      windows: this.state.windows.filter((w) => w.buildingId !== id),
      selectedBuildingId: this.state.selectedBuildingId === id ? null : this.state.selectedBuildingId,
    });
  }

  selectBuilding(id: string | null) {
    this.patch({ selectedBuildingId: id });
  }

  // ---------- 窗户 ----------
  async replaceWindows(ws: WindowSpec[]) {
    await storage.putWindows(ws);
    this.patch({ windows: ws });
  }

  async addWindows(ws: WindowSpec[]) {
    const all = [...this.state.windows, ...ws];
    await storage.putWindows(all);
    this.patch({ windows: all });
  }

  // ---------- 参数 ----------
  updateSettings(patch: Partial<AnalysisSettings>) {
    this.patch({ settings: { ...this.state.settings, ...patch } });
  }

  // ---------- 结果 ----------
  async saveResult(result: AnalysisResult) {
    const withProject = { ...result, projectId: this.state.project?.id ?? result.projectId };
    await storage.putResult(withProject);
    this.patch({ latestResult: withProject });
  }

  setResult(result: AnalysisResult | null) {
    this.patch({ latestResult: result });
  }

  /** 载入演示数据 */
  hydrateDemo(project: Project, buildings: Building[], windows: WindowSpec[]) {
    this.patch({ project, buildings, windows, latestResult: null, selectedBuildingId: null });
  }

  snapshot(): AppState {
    return deepClone(this.state);
  }
}

export const store = new Store();

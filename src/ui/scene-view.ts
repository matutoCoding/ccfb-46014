/** 3D 场景装配:建筑/地面/红线 -> Renderer 渲染对象,以及射线拾取 */
import type { Building, Project, Vec2 } from '../core/types';
import { buildingHeight } from '../core/windows';
import { buildingAABB, rayAABB, type AABB } from '../core/math-utils';
import { extrudeFootprint, groundMesh, redLinePositions, type Mesh } from '../gl/meshes';
import { mat4Identity, type Mat4 } from '../gl/mat4';
import type { RenderObject } from '../gl/renderer';

const PALETTE: Array<[number, number, number]> = [
  [0.62, 0.68, 0.74],
  [0.7, 0.62, 0.55],
  [0.55, 0.66, 0.72],
  [0.68, 0.7, 0.6],
  [0.72, 0.6, 0.62],
];

export interface SceneBuild {
  objects: RenderObject[];
  boxes: Array<{ building: Building; box: AABB }>;
  redLineMesh: { positions: Float32Array } | null;
}

export function buildScene(project: Project, buildings: Building[], selectedId: string | null): SceneBuild {
  const objects: RenderObject[] = [];
  const boxes: Array<{ building: Building; box: AABB }> = [];

  // 地面
  const size = Math.max(
    400,
    project.siteBounds.maxX - project.siteBounds.minX,
    project.siteBounds.maxY - project.siteBounds.minY,
  ) * 1.4;
  objects.push({
    mesh: groundMesh(size),
    model: mat4Identity(),
    color: [0.16, 0.19, 0.22],
    mode: 3,
  });

  buildings.forEach((b, i) => {
    const h = buildingHeight(b);
    const mesh = extrudeFootprint(b.footprint, b.baseElevation, b.baseElevation + h);
    const color = b.kind === 'existing' ? ([0.45, 0.48, 0.52] as [number, number, number]) : PALETTE[i % PALETTE.length];
    objects.push({
      mesh,
      model: mat4Identity(),
      color,
      mode: b.id === selectedId ? 1 : b.kind === 'existing' ? 0 : 0,
    });
    boxes.push({ building: b, box: buildingAABB(b.footprint, b.baseElevation, h) });
  });

  let redLineMesh: { positions: Float32Array } | null = null;
  if (project.redLine.length >= 3) {
    redLineMesh = { positions: redLinePositions(project.redLine) };
  }
  return { objects, boxes, redLineMesh };
}

/** 射线拾取建筑(取最近相交) */
export function pickBuilding(
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
  boxes: Array<{ building: Building; box: AABB }>,
): Building | null {
  let best: { t: number; b: Building } | null = null;
  for (const { building, box } of boxes) {
    const hit = rayAABB(origin, dir, box.min, box.max);
    if (hit && hit.tmax > 0) {
      const t = Math.max(0, hit.tmin);
      if (!best || t < best.t) best = { t, b: building };
    }
  }
  return best?.b ?? null;
}

/** 射线与地面(z=0)交点 */
export function pickGround(
  origin: { x: number; y: number; z: number },
  dir: { x: number; y: number; z: number },
): Vec2 | null {
  if (Math.abs(dir.z) < 1e-9) return null;
  const t = -origin.z / dir.z;
  if (t < 0) return null;
  return { x: origin.x + dir.x * t, y: origin.y + dir.y * t };
}

export function sceneExtent(buildings: Building[], project: Project) {
  let maxH = 30;
  let radius = 150;
  const center = { x: 0, y: 0 };
  for (const b of buildings) {
    maxH = Math.max(maxH, buildingHeight(b));
    for (const p of b.footprint) radius = Math.max(radius, Math.hypot(p.x, p.y) + 40);
  }
  if (buildings.length === 0) {
    radius = Math.max(
      Math.abs(project.siteBounds.minX), Math.abs(project.siteBounds.maxX),
      Math.abs(project.siteBounds.minY), Math.abs(project.siteBounds.maxY),
    );
  }
  return { center, radius, maxH };
}

export type { Mesh, Mat4 };

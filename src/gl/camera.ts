/** 轨道相机:鼠标左键旋转、右键平移、滚轮缩放;触摸单指旋转双指缩放 */
import { mat4LookAt, mat4Perspective } from './mat4';
import type { Mat4 } from './mat4';

export class OrbitCamera {
  target = { x: 0, y: 0, z: 15 };
  distance = 220;
  azimuth = -Math.PI * 0.25; // 绕 z 轴
  elevation = Math.PI * 0.32; // 仰角
  fov = (50 * Math.PI) / 180;
  near = 0.5;
  far = 5000;
  aspect = 1;

  private el: HTMLElement;
  private dragging: 'rotate' | 'pan' | null = null;
  private last = { x: 0, y: 0 };
  private pinchDist = 0;

  constructor(el: HTMLElement) {
    this.el = el;
    this.bind();
  }

  setAspect(w: number, h: number) {
    this.aspect = w / h;
  }

  eye() {
    const ce = Math.cos(this.elevation);
    return {
      x: this.target.x + this.distance * ce * Math.cos(this.azimuth),
      y: this.target.y + this.distance * ce * Math.sin(this.azimuth),
      z: this.target.z + this.distance * Math.sin(this.elevation),
    };
  }

  viewProj(): Mat4 {
    const view = mat4LookAt(this.eye(), this.target, { x: 0, y: 0, z: 1 });
    return mat4Multiply2(mat4Perspective(this.fov, this.aspect, this.near, this.far), view);
  }

  /** 屏幕像素 -> 世界射线 */
  screenRay(px: number, py: number): { origin: { x: number; y: number; z: number }; dir: { x: number; y: number; z: number } } {
    const rect = this.el.getBoundingClientRect();
    const nx = ((px - rect.left) / rect.width) * 2 - 1;
    const ny = 1 - ((py - rect.top) / rect.height) * 2;
    const eye = this.eye();
    const forward = norm({ x: this.target.x - eye.x, y: this.target.y - eye.y, z: this.target.z - eye.z });
    const right = norm(cross(forward, { x: 0, y: 0, z: 1 }));
    const up = cross(right, forward);
    const tanFov = Math.tan(this.fov / 2);
    const dx = nx * tanFov * this.aspect;
    const dy = ny * tanFov;
    const dir = norm({
      x: forward.x + right.x * dx + up.x * dy,
      y: forward.y + right.y * dx + up.y * dy,
      z: forward.z + right.z * dx + up.z * dy,
    });
    return { origin: eye, dir };
  }

  private bind() {
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    this.el.addEventListener('pointerdown', (e) => {
      this.dragging = e.button === 2 ? 'pan' : 'rotate';
      this.last = { x: e.clientX, y: e.clientY };
      this.el.setPointerCapture(e.pointerId);
    });
    this.el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.last.x;
      const dy = e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      if (this.dragging === 'rotate') {
        this.azimuth -= dx * 0.008;
        this.elevation = Math.min(Math.PI * 0.495, Math.max(0.05, this.elevation - dy * 0.008));
      } else {
        const scale = this.distance * 0.0012;
        const right = this.rightVec();
        const fwd = this.forwardFlat();
        this.target.x -= right.x * dx * scale + fwd.x * dy * scale;
        this.target.y -= right.y * dx * scale + fwd.y * dy * scale;
      }
    });
    const end = () => (this.dragging = null);
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
    this.el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.distance = Math.min(1500, Math.max(15, this.distance * Math.exp(e.deltaY * 0.001)));
    }, { passive: false });
    this.el.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2) {
        const d = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY,
        );
        if (this.pinchDist > 0) this.distance = Math.min(1500, Math.max(15, this.distance * this.pinchDist / d));
        this.pinchDist = d;
      }
    }, { passive: true });
    this.el.addEventListener('touchend', () => (this.pinchDist = 0));
  }

  private rightVec() {
    const f = this.forwardFlat();
    return norm({ x: -f.y, y: f.x, z: 0 });
  }
  private forwardFlat() {
    return norm({ x: Math.cos(this.azimuth), y: Math.sin(this.azimuth), z: 0 });
  }
}

function mat4Multiply2(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}
function norm(v: { x: number; y: number; z: number }) {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}
function cross(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

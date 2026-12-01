/**
 * 场地等时线 GPU 分析(单 FBO 架构):
 * 对每个太阳样本,在同一个 2048 帧缓冲里先渲染建筑写深度,再用加性混合渲染场地网格,
 * 未被遮挡的格点 R 通道 +1。所有样本累积后,按网格世界范围从纹理读回,
 * 值 × 采样间隔 = 该格点日照分钟数。
 *
 * 关键:颜色(R32F)与深度(renderbuffer)尺寸一致且仅绑定一个 FBO,
 * 避免跨 FBO/跨视口复用深度附件导致的状态污染。
 */
import type { Building } from '../core/types';
import { buildingHeight } from '../core/windows';
import { extrudeFootprint, isoGridMesh, type Mesh } from './meshes';
import { mat4Identity, mat4Multiply, mat4Ortho, mat4LookAt, type Mat4 } from './mat4';
import { ISO_VS, ISO_FS } from './shaders';
import type { SampleSun } from '../core/analysis';

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? '着色器编译失败');
  return sh;
}

export interface IsoConfig {
  minX: number;
  minY: number;
  cellSize: number;
  cols: number;
  rows: number;
}

export class IsoLineAnalyzer {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private fbo: WebGLFramebuffer;
  private accumTex: WebGLTexture;
  private size: number;
  private buildingMeshes: Array<{ mesh: Mesh; model: Mat4 }> = [];
  private gridMesh: Mesh;
  private gridVao: WebGLVertexArrayObject;
  private meshVaos = new WeakMap<Mesh, WebGLVertexArrayObject>();
  private cfg: IsoConfig;
  private gridWorldW: number;
  private gridWorldH: number;

  constructor(gl: WebGL2RenderingContext, buildings: Building[], cfg: IsoConfig, size = 2048) {
    this.gl = gl;
    this.cfg = cfg;
    this.size = size;
    this.gridWorldW = cfg.cols * cfg.cellSize;
    this.gridWorldH = cfg.rows * cfg.cellSize;
    if (!gl.getExtension('EXT_color_buffer_float')) {
      throw new Error('需要 EXT_color_buffer_float 支持');
    }
    this.prog = this.link();
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);

    // R32F 颜色累积纹理
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, size, size, 0, gl.RED, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

    // 同尺寸独立深度 renderbuffer(不与其它 FBO 共享)
    const depth = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT32F, size, size);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('等时线 FBO 不完整: ' + status);
    this.fbo = fbo;
    this.accumTex = tex;

    for (const b of buildings) {
      this.buildingMeshes.push({
        mesh: extrudeFootprint(b.footprint, b.baseElevation, b.baseElevation + buildingHeight(b)),
        model: mat4Identity(),
      });
    }
    this.gridMesh = isoGridMesh(cfg.minX, cfg.minY, cfg.cellSize, cfg.cols, cfg.rows);
    this.gridVao = this.makeVao(this.gridMesh);
  }

  private link(): WebGLProgram {
    const gl = this.gl;
    const p = gl.createProgram()!;
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, ISO_VS));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, ISO_FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? '程序链接失败');
    return p;
  }

  private makeVao(mesh: Mesh): WebGLVertexArrayObject {
    const cached = this.meshVaos.get(mesh);
    if (cached) return cached;
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const ebo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.meshVaos.set(mesh, vao);
    return vao;
  }

  /** 正交光相机:near/far 覆盖眼睛到地面再越过楼顶的完整深度 */
  private lightVP(sunDir: { x: number; y: number; z: number }, center: { x: number; y: number }, radius: number, height: number): Mat4 {
    const dist = radius * 2 + height;
    const eye = {
      x: center.x - sunDir.x * dist,
      y: center.y - sunDir.y * dist,
      z: height - sunDir.z * dist,
    };
    const view = mat4LookAt(eye, { x: center.x, y: center.y, z: height / 2 }, { x: 0, y: 0, z: 1 });
    const near = 1;
    const far = dist * 2 + height + radius;
    const proj = mat4Ortho(-radius, radius, -radius, radius, near, far);
    return mat4Multiply(proj, view);
  }

  /** 跑完所有太阳样本,返回网格各顶点命中次数(行优先,尺寸 (cols+1)*(rows+1)) */
  run(samples: SampleSun[]): Float32Array {
    const gl = this.gl;
    const { cols, rows, minX, minY } = this.cfg;
    const gw = cols + 1;
    const gh = rows + 1;
    const center = { x: minX + this.gridWorldW / 2, y: minY + this.gridWorldH / 2 };
    const radius = Math.hypot(this.gridWorldW, this.gridWorldH) / 2 + 20;
    const height = Math.max(
      120,
      ...this.buildingMeshes.map((b) => b.mesh.positions.filter((_, i) => i % 3 === 2).reduce((m, z) => Math.max(m, z), 0)),
    );

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.size, this.size);
    gl.useProgram(this.prog);
    const uVP = gl.getUniformLocation(this.prog, 'uLightVP');
    const uModel = gl.getUniformLocation(this.prog, 'uModel');
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);

    for (const s of samples) {
      const vp = this.lightVP(s.dir, center, radius, height);
      gl.uniformMatrix4fv(uVP, false, vp);

      // 每个样本:只清深度,保留颜色累积;先建筑写深度(不写颜色)
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      gl.disable(gl.BLEND);
      for (const bm of this.buildingMeshes) {
        gl.bindVertexArray(this.makeVao(bm.mesh));
        gl.uniformMatrix4fv(uModel, false, bm.model);
        gl.drawElements(gl.TRIANGLES, bm.mesh.indices.length, gl.UNSIGNED_INT, 0);
      }

      // 场地网格:深度测试通过(未被建筑挡)的片元加性 +1
      gl.colorMask(true, true, true, true);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.bindVertexArray(this.gridVao);
      gl.uniformMatrix4fv(uModel, false, mat4Identity());
      gl.drawElements(gl.TRIANGLES, this.gridMesh.indices.length, gl.UNSIGNED_INT, 0);
    }

    gl.disable(gl.BLEND);

    // 把网格世界范围映射到 2048 纹理的子区域读回
    const half = radius;
    const u0 = (minX - (center.x - half)) / (2 * half);
    const u1 = (minX + this.gridWorldW - (center.x - half)) / (2 * half);
    const v0 = (minY - (center.y - half)) / (2 * half);
    const v1 = (minY + this.gridWorldH - (center.y - half)) / (2 * half);
    const px0 = Math.max(0, Math.floor(u0 * this.size));
    const px1 = Math.min(this.size, Math.ceil(u1 * this.size));
    const py0 = Math.max(0, Math.floor(v0 * this.size));
    const py1 = Math.min(this.size, Math.ceil(v1 * this.size));
    const rw = px1 - px0;
    const rh = py1 - py0;
    const region = new Float32Array(rw * rh);
    gl.readPixels(px0, py0, rw, rh, gl.RED, gl.FLOAT, region);

    // 重采样到规则网格(双线性最近邻),并翻转 Y(readPixels 原点在左下)
    const out = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) {
      const vy = 1 - (j + 0.5) / gh; // 翻转到北向上
      const srcY = Math.min(rh - 1, Math.max(0, Math.floor(vy * rh)));
      for (let i = 0; i < gw; i++) {
        const ux = (i + 0.5) / gw;
        const srcX = Math.min(rw - 1, Math.max(0, Math.floor(ux * rw)));
        out[j * gw + i] = region[srcY * rw + srcX];
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return out;
  }

  get accumulationTexture(): WebGLTexture {
    return this.accumTex;
  }

  dispose() {
    const gl = this.gl;
    gl.deleteTexture(this.accumTex);
    gl.deleteFramebuffer(this.fbo);
    gl.deleteProgram(this.prog);
  }
}

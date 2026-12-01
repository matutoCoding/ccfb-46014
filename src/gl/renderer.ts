/** WebGL2 渲染器:shadow map 深度 pass + 场景 pass,支持窗口/等时线可视化 */
import { mat4Identity, mat4Multiply, mat4Ortho, mat4LookAt, type Mat4 } from './mat4';
import { OrbitCamera } from './camera';
import { DEPTH_VS, DEPTH_FS, SCENE_VS, SCENE_FS, WINDOW_VS, WINDOW_FS } from './shaders';
import type { Mesh } from './meshes';
import type { Vec3 } from '../core/types';

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('着色器编译失败: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string, transformVaryings?: string[]): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  if (transformVaryings) gl.transformFeedbackVaryings(p, transformVaryings, gl.SEPARATE_ATTRIBS);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('程序链接失败: ' + gl.getProgramInfoLog(p));
  }
  return p;
}

export interface RenderObject {
  mesh: Mesh;
  model: Mat4;
  color: [number, number, number];
  mode: number; // 见 SCENE_FS uMode
}

export interface ShadowMapConfig {
  size: number;
  bias: number;
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  readonly camera: OrbitCamera;
  private depthProg: WebGLProgram;
  private sceneProg: WebGLProgram;
  private windowProg: WebGLProgram;
  private shadowTex: WebGLTexture;
  private shadowFbo: WebGLFramebuffer;
  private shadowSize: number;
  private vaoCache = new WeakMap<Mesh, WebGLVertexArrayObject>();
  private emptyVao: WebGLVertexArrayObject;
  sunDir: Vec3 = { x: 0.3, y: -0.4, z: 0.86 };
  lightVP: Mat4 = mat4Identity();
  sceneCenter = { x: 0, y: 0, z: 0 };
  sceneRadius = 200;
  sceneHeight = 120;
  bias = 0.0008;
  showShadow = true;

  constructor(canvas: HTMLCanvasElement, cfg: ShadowMapConfig = { size: 2048, bias: 0.0008 }) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.shadowSize = cfg.size;
    this.bias = cfg.bias;
    this.camera = new OrbitCamera(canvas);
    this.depthProg = program(gl, DEPTH_VS, DEPTH_FS);
    this.sceneProg = program(gl, SCENE_VS, SCENE_FS);
    this.windowProg = program(gl, WINDOW_VS, WINDOW_FS);
    const { tex, fbo } = this.createShadowTarget(cfg.size);
    this.shadowTex = tex;
    this.shadowFbo = fbo;
    this.emptyVao = gl.createVertexArray()!;
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  private createShadowTarget(size: number) {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, size, size, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo };
  }

  private vaoFor(mesh: Mesh): WebGLVertexArrayObject {
    const cached = this.vaoCache.get(mesh);
    if (cached) return cached;
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (mesh.normals.length === mesh.positions.length) {
      const nbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, nbo);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    }
    const ebo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.vaoCache.set(mesh, vao);
    return vao;
  }

  /** 更新光源正交 VP(以场景中心为目标) */
  updateLight(sunDir: Vec3) {
    this.sunDir = sunDir;
    const r = this.sceneRadius;
    const dist = r * 2 + this.sceneHeight;
    const eye = {
      x: this.sceneCenter.x - sunDir.x * dist,
      y: this.sceneCenter.y - sunDir.y * dist,
      z: this.sceneCenter.z - sunDir.z * dist,
    };
    const view = mat4LookAt(eye, this.sceneCenter, { x: 0, y: 0, z: 1 });
    const proj = mat4Ortho(-r, r, -r, r, 0.1, dist * 2 + this.sceneHeight);
    this.lightVP = mat4Multiply(proj, view);
  }

  /** 仅渲染深度(用于分析 pass,不交换屏幕) */
  renderDepth(objects: RenderObject[]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.cullFace(gl.FRONT); // 阴影 acne 缓解
    gl.useProgram(this.depthProg);
    const uVP = gl.getUniformLocation(this.depthProg, 'uLightVP');
    const uModel = gl.getUniformLocation(this.depthProg, 'uModel');
    gl.uniformMatrix4fv(uVP, false, this.lightVP);
    for (const o of objects) {
      gl.bindVertexArray(this.vaoFor(o.mesh));
      gl.uniformMatrix4fv(uModel, false, o.model);
      gl.drawElements(gl.TRIANGLES, o.mesh.indices.length, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(this.emptyVao);
    gl.cullFace(gl.BACK);
  }

  /** 屏幕渲染 */
  render(objects: RenderObject[], windowObjs: Array<{ mesh: Mesh; pass: boolean }>) {
    const gl = this.gl;
    this.renderDepth(objects);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(0.11, 0.13, 0.16, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.cullFace(gl.BACK);

    const vp = this.camera.viewProj();
    const eye = this.camera.eye();

    // 场景物体
    gl.useProgram(this.sceneProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.sceneProg, 'uViewProj'), false, vp);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.sceneProg, 'uLightVP'), false, this.lightVP);
    gl.uniform3f(gl.getUniformLocation(this.sceneProg, 'uSunDir'), this.sunDir.x, this.sunDir.y, this.sunDir.z);
    gl.uniform3f(gl.getUniformLocation(this.sceneProg, 'uCameraPos'), eye.x, eye.y, eye.z);
    gl.uniform1f(gl.getUniformLocation(this.sceneProg, 'uShadowBias'), this.bias);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(gl.getUniformLocation(this.sceneProg, 'uShadowMap'), 0);
    for (const o of objects) {
      gl.bindVertexArray(this.vaoFor(o.mesh));
      gl.uniformMatrix4fv(gl.getUniformLocation(this.sceneProg, 'uModel'), false, o.model);
      gl.uniform3f(gl.getUniformLocation(this.sceneProg, 'uBaseColor'), ...o.color);
      gl.uniform1i(gl.getUniformLocation(this.sceneProg, 'uMode'), o.mode);
      gl.drawElements(gl.TRIANGLES, o.mesh.indices.length, gl.UNSIGNED_INT, 0);
    }

    // 窗面片
    if (windowObjs.length > 0) {
      gl.useProgram(this.windowProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.windowProg, 'uViewProj'), false, vp);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.windowProg, 'uLightVP'), false, this.lightVP);
      gl.uniform1f(gl.getUniformLocation(this.windowProg, 'uShadowBias'), this.bias);
      gl.uniform3f(gl.getUniformLocation(this.windowProg, 'uColorPass'), 0.25, 0.85, 0.4);
      gl.uniform3f(gl.getUniformLocation(this.windowProg, 'uColorFail'), 0.95, 0.25, 0.2);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
      gl.uniform1i(gl.getUniformLocation(this.windowProg, 'uShadowMap'), 0);
      for (const w of windowObjs) {
        gl.bindVertexArray(this.vaoFor(w.mesh));
        gl.uniform1f(gl.getUniformLocation(this.windowProg, 'uPass'), w.pass ? 1 : 0);
        gl.drawElements(gl.TRIANGLES, w.mesh.indices.length, gl.UNSIGNED_INT, 0);
      }
    }
    gl.bindVertexArray(this.emptyVao);
  }

  get shadowTexture(): WebGLTexture {
    return this.shadowTex;
  }

  resize() {
    const c = this.gl.canvas as HTMLCanvasElement;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.floor(c.clientWidth * dpr);
    const h = Math.floor(c.clientHeight * dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      this.camera.setAspect(c.clientWidth, c.clientHeight);
    }
  }
}

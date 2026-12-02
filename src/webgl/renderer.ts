/**
 * WebGL2 阴影渲染器。
 *
 * 两遍渲染：
 * 1. 深度通道：以太阳为视点（正交投影）把场景渲染到 depth texture（shadow map）；
 * 2. 主通道：正常相机渲染，片元着色器把片元变换到太阳空间，
 *    与 shadow map 深度比较判定是否在阴影中，带 3×3 PCF 软化边缘。
 *
 * 分析计算（CPU 精确射线）与可视化（GPU shadow map）共用同一太阳方向，
 * 保证"看到的阴影"和"算出来的遮挡"一致。
 */
import type { Building, Vec3 } from '../model/types';
import { toPrism } from '../geometry/geometry';
import { buildGroundMesh, buildLineLoop, buildPrismMesh, type Mesh } from './mesh';
import {
  mat4Identity,
  mat4LookAt,
  mat4Multiply,
  mat4Ortho,
  mat4Perspective,
  mat4RotX,
  mat4RotY,
  type Mat4,
} from './mat4';

const DEPTH_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uLightSpace;
void main(){ gl_Position = uLightSpace * vec4(aPos, 1.0); }
`;

const DEPTH_FS = `#version 300 es
precision highp float;
void main(){}
`;

const SCENE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
uniform mat4 uViewProj;
uniform mat4 uLightSpace;
out vec3 vNormal;
out vec4 vLightPos;
void main(){
  vNormal = aNormal;
  vLightPos = uLightSpace * vec4(aPos, 1.0);
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

const SCENE_FS = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec4 vLightPos;
uniform sampler2D uShadowMap;
uniform vec3 uBaseColor;
uniform vec3 uSunDir;
uniform float uReceiveShadow;
out vec4 frag;

float shadowFactor(vec4 lightPos){
  vec3 ndc = lightPos.xyz / lightPos.w;
  ndc = ndc * 0.5 + 0.5;
  if(ndc.x<0.0 || ndc.x>1.0 || ndc.y<0.0 || ndc.y>1.0 || ndc.z>1.0) return 1.0;
  float current = ndc.z;
  // 3×3 PCF
  vec2 texel = 1.0 / vec2(textureSize(uShadowMap, 0));
  float lit = 0.0;
  for(int x=-1;x<=1;x++){
    for(int y=-1;y<=1;y++){
      float closest = texture(uShadowMap, ndc.xy + vec2(float(x),float(y))*texel).r;
      lit += current - 0.0015 > closest ? 0.0 : 1.0;
    }
  }
  return lit / 9.0;
}

void main(){
  vec3 n = normalize(vNormal);
  float diff = max(dot(n, normalize(uSunDir)), 0.0);
  vec3 ambient = uBaseColor * 0.45;
  vec3 direct = uBaseColor * (0.55 * diff + 0.25);
  float s = uReceiveShadow > 0.5 ? shadowFactor(vLightPos) : 1.0;
  vec3 color = ambient + direct * s;
  frag = vec4(color, 1.0);
}
`;

const LINE_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
void main(){ gl_Position = uViewProj * vec4(aPos,1.0); }
`;
const LINE_FS = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 frag;
void main(){ frag = uColor; }
`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('着色器编译失败: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error('程序链接失败: ' + gl.getProgramInfoLog(p));
  }
  return p;
}

interface RenderObject {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  vertexCount: number;
  color: [number, number, number];
  receiveShadow: boolean;
}

export interface CameraState {
  target: Vec3;
  distance: number;
  yaw: number;
  pitch: number;
}

export class ShadowRenderer {
  private gl: WebGL2RenderingContext;
  private depthProgram: WebGLProgram;
  private sceneProgram: WebGLProgram;
  private lineProgram: WebGLProgram;
  private depthFBO!: WebGLFramebuffer;
  private shadowTex!: WebGLTexture;
  private shadowSize = 2048;
  private objects: RenderObject[] = [];
  private ground?: RenderObject;
  private lineVBO?: WebGLBuffer;
  private lineVAO?: WebGLVertexArrayObject;
  private lineCount = 0;
  private sceneCenter: Vec3 = { x: 0, y: 0, z: 0 };
  private sceneRadius = 200;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: true });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.depthProgram = program(gl, DEPTH_VS, DEPTH_FS);
    this.sceneProgram = program(gl, SCENE_VS, SCENE_FS);
    this.lineProgram = program(gl, LINE_VS, LINE_FS);
    this.initShadowTarget();
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
  }

  private initShadowTarget() {
    const gl = this.gl;
    this.shadowTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.depthFBO = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthFBO);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private uploadMesh(mesh: Mesh, color: [number, number, number], receiveShadow: boolean): RenderObject {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    const stride = 6 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.bindVertexArray(null);
    return { vao, vbo, vertexCount: mesh.vertexCount, color, receiveShadow };
  }

  /** 装载场景：建筑 + 地面 + 红线 */
  setScene(buildings: Building[], boundary: { x: number; y: number }[], groundSize: { w: number; d: number }, center: Vec3) {
    const gl = this.gl;
    this.disposeObjects();
    this.sceneCenter = center;
    this.sceneRadius = Math.max(groundSize.w, groundSize.d) * 0.8;

    for (const b of buildings) {
      const prism = toPrism(b);
      const mesh = buildPrismMesh(prism);
      const color = hexToRgb(b.color ?? '#8aa6c1');
      this.objects.push(this.uploadMesh(mesh, color, true));
    }

    const ground = buildGroundMesh(groundSize.w, groundSize.d, { x: center.x, y: center.y });
    this.ground = this.uploadMesh(ground, [0.82, 0.85, 0.78], true);

    // 红线
    const lineData = buildLineLoop(boundary, 0.05);
    this.lineVAO = gl.createVertexArray()!;
    this.lineVBO = gl.createBuffer()!;
    gl.bindVertexArray(this.lineVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineVBO);
    gl.bufferData(gl.ARRAY_BUFFER, lineData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
    this.lineCount = lineData.length / 3;
  }

  /** 更新某栋建筑（改楼高后增量重建该网格） */
  updateBuilding(index: number, b: Building) {
    const gl = this.gl;
    const old = this.objects[index];
    if (old) {
      gl.deleteVertexArray(old.vao);
      gl.deleteBuffer(old.vbo);
    }
    const mesh = buildPrismMesh(toPrism(b));
    const color = hexToRgb(b.color ?? '#8aa6c1');
    this.objects[index] = this.uploadMesh(mesh, color, true);
  }

  /** 计算太阳空间矩阵（正交，覆盖整个场景） */
  private lightSpaceMatrix(sunDir: Vec3): Mat4 {
    const c = this.sceneCenter;
    const r = this.sceneRadius;
    const eye = {
      x: c.x + sunDir.x * r * 2,
      y: c.y + sunDir.y * r * 2,
      z: c.z + sunDir.z * r * 2 + r * 0.5,
    };
    const view = mat4LookAt(eye, c, { x: 0, y: 0, z: 1 });
    const proj = mat4Ortho(-r, r, -r, r, 0.1, r * 5);
    return mat4Multiply(proj, view);
  }

  private cameraViewProj(cam: CameraState): Mat4 {
    const gl = this.gl;
    const aspect = gl.canvas.width / Math.max(1, gl.canvas.height);
    const proj = mat4Perspective((50 * Math.PI) / 180, aspect, 0.1, 5000);
    // 轨道相机：先平移到目标，再按 yaw/pitch 环绕
    const eye = this.orbitEye(cam);
    const view = mat4LookAt(eye, cam.target, { x: 0, y: 0, z: 1 });
    return mat4Multiply(proj, view);
  }

  orbitEye(cam: CameraState): Vec3 {
    const cp = Math.cos(cam.pitch);
    return {
      x: cam.target.x + cam.distance * cp * Math.sin(cam.yaw),
      y: cam.target.y - cam.distance * cp * Math.cos(cam.yaw),
      z: cam.target.z + cam.distance * Math.sin(cam.pitch),
    };
  }

  /** 渲染一帧。sunDir 为测点->太阳单位向量 */
  render(sunDir: Vec3, cam: CameraState) {
    const gl = this.gl;
    const lightSpace = this.lightSpaceMatrix(sunDir);
    const viewProj = this.cameraViewProj(cam);

    // ---- Pass 1：阴影深度 ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.depthFBO);
    gl.viewport(0, 0, this.shadowSize, this.shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(this.depthProgram);
    const uLightDepth = gl.getUniformLocation(this.depthProgram, 'uLightSpace');
    gl.uniformMatrix4fv(uLightDepth, false, lightSpace);
    for (const o of this.objects) this.drawObject(o);
    if (this.ground) this.drawObject(this.ground);

    // ---- Pass 2：主场景 ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.clearColor(0.93, 0.95, 0.97, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.sceneProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(gl.getUniformLocation(this.sceneProgram, 'uShadowMap'), 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.sceneProgram, 'uViewProj'), false, viewProj);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.sceneProgram, 'uLightSpace'), false, lightSpace);
    gl.uniform3fv(gl.getUniformLocation(this.sceneProgram, 'uSunDir'), [sunDir.x, sunDir.y, sunDir.z]);

    if (this.ground) {
      gl.uniform3fv(gl.getUniformLocation(this.sceneProgram, 'uBaseColor'), this.ground.color);
      gl.uniform1f(gl.getUniformLocation(this.sceneProgram, 'uReceiveShadow'), 1);
      this.drawObject(this.ground);
    }
    for (const o of this.objects) {
      gl.uniform3fv(gl.getUniformLocation(this.sceneProgram, 'uBaseColor'), o.color);
      gl.uniform1f(gl.getUniformLocation(this.sceneProgram, 'uReceiveShadow'), o.receiveShadow ? 1 : 0);
      this.drawObject(o);
    }

    // 红线
    if (this.lineVAO && this.lineCount > 0) {
      gl.useProgram(this.lineProgram);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.lineProgram, 'uViewProj'), false, viewProj);
      gl.uniform4fv(gl.getUniformLocation(this.lineProgram, 'uColor'), [0.85, 0.2, 0.2, 1]);
      gl.bindVertexArray(this.lineVAO);
      gl.drawArrays(gl.LINES, 0, this.lineCount);
      gl.bindVertexArray(null);
    }
  }

  private drawObject(o: RenderObject) {
    const gl = this.gl;
    gl.bindVertexArray(o.vao);
    gl.drawArrays(gl.TRIANGLES, 0, o.vertexCount);
    gl.bindVertexArray(null);
  }

  private disposeObjects() {
    const gl = this.gl;
    for (const o of this.objects) {
      gl.deleteVertexArray(o.vao);
      gl.deleteBuffer(o.vbo);
    }
    this.objects = [];
  }

  dispose() {
    this.disposeObjects();
    const gl = this.gl;
    gl.deleteTexture(this.shadowTex);
    gl.deleteFramebuffer(this.depthFBO);
    gl.deleteProgram(this.depthProgram);
    gl.deleteProgram(this.sceneProgram);
    gl.deleteProgram(this.lineProgram);
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// 保留导入给未来视图变换扩展
void mat4Identity;
void mat4RotX;
void mat4RotY;

/** GLSL ES 3.00 着色器源码 */

export const DEPTH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uLightVP;
uniform mat4 uModel;
void main() {
  gl_Position = uLightVP * uModel * vec4(aPos, 1.0);
}`;

export const DEPTH_FS = `#version 300 es
precision highp float;
void main() { }`;

export const SCENE_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform mat4 uLightVP;
out vec3 vWorldPos;
out vec3 vNormal;
out vec4 vLightClip;
void main() {
  vec4 world = uModel * vec4(aPos, 1.0);
  vWorldPos = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vLightClip = uLightVP * world;
  gl_Position = uViewProj * world;
}`;

export const SCENE_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec4 vLightClip;
uniform highp sampler2DShadow uShadowMap;
uniform vec3 uSunDir;       // 指向太阳
uniform vec3 uBaseColor;
uniform vec3 uCameraPos;
uniform float uShadowBias;
uniform int uMode;          // 0=普通建筑 1=选中 2=红线 3=地面 4=窗 5=被遮挡楼
out vec4 fragColor;

float shadowFactor(vec4 lightClip) {
  vec3 ndc = lightClip.xyz / lightClip.w;
  vec3 uv = ndc * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || uv.z > 1.0) return 1.0;
  // 4-tap PCF
  vec2 texel = 1.0 / vec2(textureSize(uShadowMap, 0));
  float sum = 0.0;
  sum += texture(uShadowMap, uv + vec3(vec2(-1, -1) * texel, -uShadowBias));
  sum += texture(uShadowMap, uv + vec3(vec2( 1, -1) * texel, -uShadowBias));
  sum += texture(uShadowMap, uv + vec3(vec2(-1,  1) * texel, -uShadowBias));
  sum += texture(uShadowMap, uv + vec3(vec2( 1,  1) * texel, -uShadowBias));
  return sum * 0.25;
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(uSunDir);
  float ndl = max(dot(N, L), 0.0);
  float sh = shadowFactor(vLightClip);
  vec3 color;
  if (uMode == 2) {              // 红线
    color = uBaseColor;
  } else if (uMode == 3) {       // 地面
    float grid = 0.0;
    vec2 g = abs(fract(vWorldPos.xy / 10.0) - 0.5);
    if (g.x < 0.03 || g.y < 0.03) grid = 0.08;
    color = uBaseColor + vec3(grid);
    color *= (0.55 + 0.45 * sh);
  } else {
    vec3 ambient = uBaseColor * 0.32;
    vec3 diffuse = uBaseColor * ndl * 0.78;
    vec3 lit = ambient + diffuse;
    vec3 shadowed = ambient + uBaseColor * 0.12;
    color = mix(shadowed, lit, sh);
    if (uMode == 1) color = mix(color, vec3(0.25, 0.55, 0.95), 0.35);
    if (uMode == 5) color = mix(color, vec3(0.85, 0.25, 0.2), 0.45);
    // 简单边缘高光
    vec3 V = normalize(uCameraPos - vWorldPos);
    float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.12;
    color += vec3(rim);
  }
  fragColor = vec4(color, 1.0);
}`;

/** 窗户分析可视化:按达标/不达标着色的小面片 */
export const WINDOW_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uViewProj;
uniform mat4 uLightVP;
out vec4 vLightClip;
void main() {
  vLightClip = uLightVP * vec4(aPos, 1.0);
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

export const WINDOW_FS = `#version 300 es
precision highp float;
in vec4 vLightClip;
uniform highp sampler2DShadow uShadowMap;
uniform vec3 uColorPass;
uniform vec3 uColorFail;
uniform float uPass;       // 1 达标 / 0 不达标
uniform float uShadowBias;
out vec4 fragColor;
void main() {
  vec3 ndc = vLightClip.xyz / vLightClip.w;
  vec3 uv = ndc * 0.5 + 0.5;
  vec3 base = mix(uColorFail, uColorPass, uPass);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    fragColor = vec4(base, 1.0);
    return;
  }
  float lit = texture(uShadowMap, uv + vec3(0.0, 0.0, -uShadowBias));
  fragColor = vec4(base * (0.4 + 0.6 * lit), 1.0);
}`;

/** 等时线网格:R32F 累积(每个采样时刻向地面格点写入 1) */
export const ISO_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
uniform mat4 uLightVP;
uniform mat4 uModel;
void main() {
  gl_Position = uLightVP * uModel * vec4(aPos, 1.0);
}`;

export const ISO_FS = `#version 300 es
precision highp float;
out vec4 fragColor;
void main() {
  fragColor = vec4(1.0, 0.0, 0.0, 0.0);  // R 通道累积命中次数
}`;

/** 等时线结果着色:把 R32F 纹理按色带渲染 */
export const ISO_DISPLAY_VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const ISO_DISPLAY_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform highp sampler2D uIsoTex;
uniform float uMaxCount;
uniform float uIntervalMin;
out vec4 fragColor;
vec3 ramp(float t) {
  // 蓝(0h) -> 青 -> 绿 -> 黄 -> 红(满)
  vec3 c0 = vec3(0.18, 0.23, 0.55);
  vec3 c1 = vec3(0.20, 0.65, 0.75);
  vec3 c2 = vec3(0.35, 0.75, 0.40);
  vec3 c3 = vec3(0.95, 0.80, 0.30);
  vec3 c4 = vec3(0.85, 0.25, 0.20);
  if (t < 0.25) return mix(c0, c1, t / 0.25);
  if (t < 0.5) return mix(c1, c2, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(c2, c3, (t - 0.5) / 0.25);
  return mix(c3, c4, (t - 0.75) / 0.25);
}
void main() {
  float counts = texture(uIsoTex, vUv).r;
  float minutes = counts * uIntervalMin;
  if (uMaxCount < 0.5) {
    fragColor = vec4(0.2, 0.2, 0.2, 1.0);
    return;
  }
  float t = clamp(counts / uMaxCount, 0.0, 1.0);
  vec3 col = ramp(t);
  // 等时线:每 60 分钟画等值线
  float hr = minutes / 60.0;
  float line = abs(fract(hr + 0.5) - 0.5) / max(fwidth(hr), 1e-4);
  float contour = 1.0 - min(line, 1.0);
  col = mix(col, vec3(0.05), contour * 0.55);
  if (minutes < 0.5) col = vec3(0.12, 0.10, 0.14);  // 全天无日照
  fragColor = vec4(col, 1.0);
}`;

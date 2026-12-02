import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * WebGL2 着色器无法在 Node 无 GL 上下文环境编译，
 * 这里做静态结构校验（版本指令、括号配平、声明/引用一致），
 * 把语法级错误挡在 CI；真正的链接验证在浏览器首次渲染时进行。
 */
const rendererSrc = readFileSync(join(__dirname, '../src/webgl/renderer.ts'), 'utf8');

function extractShader(name: string): string {
  const marker = `const ${name} = \``;
  const start = rendererSrc.indexOf(marker);
  if (start < 0) throw new Error(`找不到着色器 ${name}`);
  const bodyStart = rendererSrc.indexOf('`', start) + 1;
  const bodyEnd = rendererSrc.indexOf('`', bodyStart);
  return rendererSrc.slice(bodyStart, bodyEnd);
}

const shaders = ['DEPTH_VS', 'DEPTH_FS', 'SCENE_VS', 'SCENE_FS', 'LINE_VS', 'LINE_FS'];

describe('WebGL2 着色器静态校验', () => {
  for (const name of shaders) {
    const src = extractShader(name);

    it(`${name} 以 GLSL ES 3.00 版本指令开头`, () => {
      expect(src.trimStart().startsWith('#version 300 es')).toBe(true);
    });

    it(`${name} 圆括号/花括号配平`, () => {
      const count = (ch: string) => src.split(ch).length - 1;
      expect(count('(')).toBe(count(')'));
      expect(count('{')).toBe(count('}'));
    });

    it(`${name} 无残留未定义占位符`, () => {
      expect(src).not.toContain('TODO');
      expect(src).not.toContain('undefined');
    });
  }

  it('片元着色器都声明了 precision', () => {
    expect(extractShader('DEPTH_FS')).toContain('precision highp float');
    expect(extractShader('SCENE_FS')).toContain('precision highp float');
  });

  it('场景片元着色器引用的 uniform 都在顶点/片元中声明', () => {
    const fs = extractShader('SCENE_FS');
    for (const u of ['uShadowMap', 'uBaseColor', 'uSunDir', 'uReceiveShadow']) {
      expect(fs).toContain(`uniform ${u === 'uShadowMap' ? 'sampler2D' : u === 'uReceiveShadow' ? 'float' : u === 'uBaseColor' || u === 'uSunDir' ? 'vec3' : ''} ${u}`);
    }
    const vs = extractShader('SCENE_VS');
    expect(vs).toContain('uniform mat4 uViewProj');
    expect(vs).toContain('uniform mat4 uLightSpace');
  });

  it('渲染器创建了 shadow map 纹理与 FBO', () => {
    expect(rendererSrc).toContain('DEPTH_COMPONENT24');
    expect(rendererSrc).toContain('createFramebuffer');
    expect(rendererSrc).toContain('FRAMEBUFFER');
    // 两遍渲染
    expect(rendererSrc).toContain('uLightSpace');
  });

  it('PCF 软阴影采样为 3×3（9 次采样）', () => {
    expect(extractShader('SCENE_FS')).toContain('lit / 9.0');
  });
});

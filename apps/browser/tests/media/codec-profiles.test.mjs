// 核对各产品实际使用的 GN 模板，避免只在某一个平台修复 MP4 播放。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

for (const profile of ['aegis.gn', 'aegis-release.gn', 'aegis-android.gn', 'aegis-windows.gn']) {
  test(`${profile} 为网页播放器同时启用 H.264/AAC 格式与解码器`, () => {
    const source = readFileSync(new URL(`../../args/${profile}`, import.meta.url), 'utf8');
    // 每个开关都应有唯一的明确取值，后续的重复赋值也可能使能力探测与解码不一致。
    const settings = [...source.matchAll(/^\s*(proprietary_codecs|ffmpeg_branding)\s*=\s*([^#\r\n]+)/gm)]
      .map(([, key, value]) => [key, value.trim()]).sort();
    assert.deepEqual(settings, [['ffmpeg_branding', '"Chrome"'], ['proprietary_codecs', 'true']]);
  });
}

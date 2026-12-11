// 网页能够探测 H.264/AAC，还要确认构建使用了该平台对应的解码路径。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const systemCodecs = {
  aegis_prefer_platform_decoders: 'true',
  enable_ffmpeg_video_decoders: 'false',
  ffmpeg_branding: '"Chromium"',
  media_use_openh264: 'false',
  proprietary_codecs: 'true',
};

function readProfile(name) {
  return readFileSync(new URL(`../../args/${name}`, import.meta.url), 'utf8');
}

function codecSettings(source) {
  const entries = [...source.matchAll(/^\s*(\w+)\s*=\s*([^#\r\n]+)/gm)]
    .filter(([, key]) => Object.hasOwn(systemCodecs, key))
    .map(([, key, value]) => [key, value.trim()]);
  const settings = Object.fromEntries(entries);
  assert.equal(Object.keys(settings).length, entries.length, '同一生效路径中重复设置了解码选项');
  return settings;
}

for (const profile of ['aegis-windows.gn', 'aegis-mac-local-media.gn']) {
  test(`${profile} 为 H.264/AAC 启用系统解码器`, () => {
    assert.deepEqual(codecSettings(readProfile(profile)), systemCodecs);
  });
}

for (const profile of ['aegis.gn', 'aegis-release.gn']) {
  test(`${profile} 在 macOS 使用系统解码，在 Linux 保留已有的 FFmpeg 支持`, () => {
    const source = readProfile(profile);
    const hostCondition = /if \(path_exists\("\/System\/Library\/Frameworks\/VideoToolbox\.framework"\)\) \{([^{}]*)\} else \{([^{}]*)\}/;
    assert.match(source, hostCondition);
    assert.deepEqual(codecSettings(source.replace(hostCondition, '$1')), systemCodecs);
    assert.deepEqual(codecSettings(source.replace(hostCondition, '$2')), {
      ffmpeg_branding: '"Chrome"',
      proprietary_codecs: 'true',
    });
  });
}

test('安卓 392 的网页播放器启用 H.264 和 AAC', () => {
  assert.deepEqual(codecSettings(readProfile('aegis-android.gn')), {
    proprietary_codecs: 'true',
    ffmpeg_branding: '"Chrome"',
  });
});

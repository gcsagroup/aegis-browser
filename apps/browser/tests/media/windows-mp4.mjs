// Windows 播放回归：node windows-mp4.mjs <Chromium src> [待测 chrome.exe]
// 使用同一 checkout 的浏览器驱动与明文 H.264/AAC 样片，在临时资料目录中离线播放。
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

assert.ok(process.argv[2], '请指定 Chromium src 目录');
const src = resolve(process.argv[2]);
const binary = resolve(process.argv[3] ?? join(src, 'out/AegisRelease/chrome.exe'));
const devtools = createRequire(join(src, 'third_party/devtools-frontend/src/package.json'));
const {default: puppeteer} = await import(pathToFileURL(devtools.resolve('puppeteer-core')));
const sample = await readFile(join(src, 'media/test/data/bear-1280x720-av_frag.mp4'), 'base64');
// 首次运行可能先显示原生欢迎窗口；显式创建测试页，避免等待默认标签页。
const browser = await puppeteer.launch({
  executablePath: binary,
  headless: true,
  pipe: true,
  args: ['--no-startup-window'],
  ignoreDefaultArgs: ['about:blank'],
  waitForInitialPage: false,
});
try {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.bringToFront();
  // 在线播放器会先探测格式。即使探测通过，仍需让真实的分段 MP4 走完整个解码流程。
  await page.evaluate(async (base64) => {
    const type = 'video/mp4; codecs="mp4a.40.2, avc1.64001E"';
    const video = document.createElement('video');
    if (!video.canPlayType(type) || !MediaSource.isTypeSupported(type)) {
      throw new Error('浏览器缺少 H.264/AAC MP4 播放支持');
    }
    document.body.append(video);
    video.muted = true;
    const media = new MediaSource();
    const opened = new Promise(resolve => media.addEventListener('sourceopen', resolve, {once: true}));
    video.src = URL.createObjectURL(media);
    await opened;
    const buffer = media.addSourceBuffer(type);
    buffer.addEventListener('updateend', () => {
      if (!video.error && media.readyState === 'open') media.endOfStream();
    }, {once: true});
    buffer.appendBuffer(Uint8Array.fromBase64(base64));
    await video.play();
  }, sample);

  // 后台或无窗口运行时动画帧可能暂停；媒体结束状态按时钟观察。
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return video.ended || Boolean(video.error);
  }, {polling: 100});
  const result = await page.$eval('video', video => ({
    error: video.error?.message,
    width: video.videoWidth,
    frames: video.getVideoPlaybackQuality().totalVideoFrames,
    audioBytes: video.webkitAudioDecodedByteCount,
  }));
  assert.equal(result.error, undefined);
  assert.equal(result.width, 1280);
  assert.ok(result.frames > 0 && result.audioBytes > 0, JSON.stringify(result));
  console.log('H.264/AAC 分段 MP4 已播放至结尾', result);
} finally {
  await browser.close();
}

"""在临时目录重放 APK 的网页资源，再用静态导入运行设置页测试。"""
from pathlib import Path
import shutil
import tempfile

from ci.candidate import BROWSER, git, run, series

RESOURCES = ('chrome/browser/resources/aegis/aegis.html',
             'chrome/browser/resources/aegis/account_proxy.js')
FIXTURE = Path(__file__).with_name('android-website-acceleration.fixture.mjs')


def main():
    patches = BROWSER / 'patches-android'
    markers = [f'diff --git a/{name} b/{name}\n'.encode() for name in RESOURCES]
    selected = []
    for name in series(patches):
        patch = patches / name
        contents = patch.read_bytes()
        if any(marker in contents for marker in markers):
            selected.append(str(patch))
    # jsdom 与产品工作区共用依赖，两个 Chromium 资源仅在本次独立目录内生成。
    with tempfile.TemporaryDirectory(prefix='.android-webui-', dir=BROWSER) as temp:
        git(temp, 'init', '-q')
        git(temp, 'apply', *('--include=' + path for path in RESOURCES), *selected)
        (Path(temp) / 'package.json').write_text('{"type":"module"}\n')
        shutil.copyfile(FIXTURE, Path(temp) / FIXTURE.name)
        # 复用候选验收的进程执行器，退出时把测试报告输出到 CI 日志。
        log = Path(temp) / 'node-test.log'
        try:
            run(['node', '--test', '--test-timeout=60000', FIXTURE.name],
                Path(temp), log, BROWSER, minimum=0)
        finally:
            if log.is_file():
                print(log.read_text(encoding='utf-8'), end='')


if __name__ == '__main__':
    main()

"""在临时目录重放 APK 的网页资源，再用静态导入运行设置页测试。"""
from pathlib import Path
import shutil
import subprocess
import tempfile

from ci.candidate import BROWSER, git, series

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
    node = shutil.which('node')
    if not node:
        raise RuntimeError('设置页测试需要 Node.js')
    # jsdom 与产品工作区共用依赖，两个 Chromium 资源仅在本次独立目录内生成。
    with tempfile.TemporaryDirectory(prefix='.android-webui-', dir=BROWSER) as temp:
        git(temp, 'init', '-q')
        git(temp, 'apply', *('--include=' + path for path in RESOURCES), *selected)
        (Path(temp) / 'package.json').write_text('{"type":"module"}\n')
        shutil.copyfile(FIXTURE, Path(temp) / FIXTURE.name)
        subprocess.run([str(Path(node).resolve(strict=True)), '--test', FIXTURE.name],
                       cwd=temp, check=True, timeout=60)


if __name__ == '__main__':
    main()

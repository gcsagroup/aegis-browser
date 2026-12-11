"""在临时目录重放 APK 的网页资源，再用静态导入运行设置页测试。"""
from pathlib import Path
import shutil
# 仅用参数数组启动本机 Node，测试文件名固定，不执行 shell。
import subprocess  # nosec B404
import tempfile

from ci.candidate import BROWSER, git, series, system_tool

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
        # executable 固定实际启动的绝对路径，argv 不接受工作区名称或命令行输入。
        subprocess.run(['node', '--test', 'android-website-acceleration.fixture.mjs'],
                       executable=system_tool('node'), cwd=temp, shell=False,
                       check=True, timeout=60)


if __name__ == '__main__':
    main()

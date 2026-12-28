# 移动端 BT 下载组件

Android 和 iOS 使用桌面版选定的 libtorrent、Boost 和编译单元。C++ 桥接代码只处理解析、限额、校验与传输。应用负责取得用户确认、检查当前会话与网络、选择应用私有目录、暂停、导出以及管理完成记录。Android 通过 JNI 传值，iOS 通过桥接头调用。耗时操作放在工作线程。

## 构建

在仓库根目录使用 Python 3.11 或更新版本、CMake 3.22 或更新版本以及相应平台工具链。首次运行会获取固定依赖并核对摘要。再次运行可加 `--offline`，源码已存在但与归档不同会中止。并行构建多个目标时先准备依赖，或指定不同的 `--cache` 目录。

- Android 使用完整的 NDK，设置 `ANDROID_NDK_HOME`。项目的 `build-android.sh` 会调用 `scripts/build-android-torrent.sh`，按 GN 输出目录放入 arm64 库和第三方声明。单独生成可运行 `python3 -B apps/browser/mobile-torrent/build.py android .artifacts/mobile-torrent/android`。
- iOS 使用 Xcode 的 arm64 工具链。项目的 `scripts/release/prepare-ios-package-core.sh` 会在嵌入式核心产物旁生成 `AegisTorrent` 目录。单独生成可运行 `python3 -B apps/browser/mobile-torrent/build.py ios .artifacts/mobile-torrent/AegisTorrent`。只编一种架构时用 `iphoneos` 或 `iphonesimulator` 作为目标。
- iOS 无签名归档在作业临时目录中下载并核对 Kitware CMake 4.1.2 的 SHA-256，只解出命令行程序和模块，使用系统 Make。任务结束后随临时目录清理，不向构建机安装工具。
- `host` 仅生成供本机测试的动态库，不用于桌面产品打包。

## 受控传输测试

在第一个终端启动测试页、Tracker 和发送固定样本的本机节点。仅监听 127.0.0.1 的 18765 和 18766 端口。用完按 Ctrl+C 关闭。

```sh
python3 -B apps/browser/mobile-torrent/tests/loopback.py
```

第二个终端在 macOS 运行下列命令。Linux 的动态库扩展名为 `.so`。

```sh
python3 -B apps/browser/mobile-torrent/build.py host .artifacts/mobile-torrent/host
python3 -B apps/browser/mobile-torrent/tests/transfer.py .artifacts/mobile-torrent/host/libAegisTorrent.dylib -v
```

测试覆盖离线解析、路径拒绝、配额、文件选择、暂停恢复、种子与磁力传输及字节校验。手机界面验证使用 `http://127.0.0.1:18765/` 的合成样本，Android 模拟器需把两个端口转发到本机。下载前关闭 DHT 和 PEX。iOS 测试进程仅在设置 `AEGIS_BT_LOOPBACK=1` 后运行本地传输用例，不在日常资料中执行。

## 已知边界

- 预览阶段不启动传输。开始后 BT 节点可见直连地址，下载过程中可能上传分片。普通网页的代理设置不等于 BT 流量已走代理。
- 种子可预选文件。磁力先取元数据，检查路径、总量和可用空间后才允许传输正文。拒绝符号链接及不安全路径。未启用外部 Web Seed、来自输入的自定义节点或 TLS Tracker 支持。
- 移动端按前台任务处理，退出前台时暂停。进程终止后不能依赖自动续传。完成后停止传输，不提供常驻做种。真机网络切换、系统杀进程和真实公网互操作要分别验证。

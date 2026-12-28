# Windows 安装流程

## Windows 助手交付边界

Windows x64 发行包使用仓库的 `args/aegis-windows.gn` 和原来的 `mini_installer` 目标。补丁 0876 将 #401 的助手放进 `Chrome-bin/<Chromium 版本>/AegisAssistant`。安装后，浏览器从当前版本目录启动 Host，使用 stdio-v2，部署配置保存在相应的用户资料目录。无需 PowerShell 快捷方式。显式指定开发运行时时仍走开发入口。

### 构建机首次准备

- 发布维护者先用 `python apps/assistant/installer/freeze_runtime.py <405载荷目录> <inventory.json>` 生成组件。脚本只读取核准清单中的助手、工具、服务和无凭据模板，逐文件验证。缺少清单、清单变化或文件不匹配时停止。更新组件需重新审核清单和 SHA-256。
- 在合入打包改动之前，将核准的 `assistant-401-x64.zip` 放入内部构建缓存或在仓库的 `assistant-runtime-401-x64` Release 上提供同名资产。此步骤需由有发布权限的维护者完成。组件 SHA-256 为 `257697cf7bd0e63bf25dd2cb9d5981f190f579b576d29ad05cc85e8c2236a02f`。
- 构建默认从 `%LOCALAPPDATA%\AegisBuild` 取件，缺少时用已登录的 GitHub CLI 获取并校验。离线机可设置 `AEGIS_BUILD_CACHE` 指向已备好文件的目录，不再联网。可先运行 `python -B apps/browser/overlay/chrome/tools/build/win/aegis_assistant.py` 验证。CI 在构建前自动执行。
- 组件 ZIP 仅用作构建输入。安装器将其展开后与浏览器一起压缩，包内不再嵌入 ZIP 或内测 EXE。#403 的 `lzma2/normal` 仅适用于 [Inno 内测包](../apps/assistant/installer/README.zh-CN.md)。Chromium 发行配置显式关闭快速压缩，保留上游发行压缩算法。

### 交付检查

构建核对内层归档中的助手路径与 CRC。Windows 候选流程还会核对 EXE 中嵌入的压缩包与当前构建输出逐字节一致，解出内层归档重新核对。校验失败不复制候选文件。此检查不代替签名或安装验收。

在干净 Windows 和旧版升级环境安装同一候选文件。用普通用户分别从桌面、开始菜单和外部链接启动，确认侧栏、Host 握手、实际对话、重启和卸载。发布时绑定最终签名文件哈希、源码提交和验收记录。

Windows x64 安装包将 Aegis Link 使用的 Xray 核心和许可证装入浏览器版本目录的
`AegisLink` 子目录。在线打包先核验 XTLS v26.11.9 官方 Windows x64 ZIP 的 SHA-256，再提取并分别校验
`xray.exe` 和 `LICENSE`。浏览器启动订阅核心时再次校验可执行文件。离线构建可把 GN 参数 `aegis_link_windows_core_dir`
指向包含这两个原始文件的目录。用户登录后从门户获取当前订阅节点。归档摘要可对照发布者的校验文件和 GitHub 资产记录。
[XTLS v26.11.9 发行页](https://github.com/XTLS/Xray-core/releases/tag/v26.11.9) · [Windows x64 校验文件](https://github.com/XTLS/Xray-core/releases/download/v26.11.9/Xray-windows-64.zip.dgst)

双击 Aegis Browser 安装包后，窗口仅展示品牌、进度条和一行当前状态。
界面使用无系统边框的居中白色窗口，不显示标题栏、关闭或最小化图标，顶部留白可拖动。
安装期间不能关闭以免中断文件提交；成功后窗口自动收起，失败时才显示“关闭”按钮。

界面采用居中品牌图标、深色标题、青蓝色细进度条与简短阶段提示。
成功时显示完成状态，失败时隐藏活动条、保留错误码并显示关闭按钮。
关闭按钮使用系统 GDI+ 抗锯齿圆角，无外围描边；悬停、按下与键盘焦点使用内部反馈。
保留原生按钮的 Tab、空格和回车操作，图形资源不足时退回系统 GDI 绘制。
文字、图标和间距随所在屏幕 DPI 同步缩放；高对比度和关闭动画遵循 Windows 设置。
保留原生文本、进度控件及失败时可键盘操作的关闭按钮，供辅助功能读取。

百分比表示整个安装过程的预估完成量，保持单调、不因切换步骤而清零：

- 准备、解压、展开文件、安装事务、配置及收尾分别占据固定进度区间。
  解压与安装是主要权重；阶段实测字节数和已成功执行的事务数用于校准整体预估。
- 没有可靠分母时按耗时保守推进，不越过当前步骤的预算；进度不用于推算剩余秒数。
- 显示值平滑接近估计值，迟到或倒退的阶段消息不能让进度倒退。
  回滚时停止推进，失败结果不能被迟到的消息覆盖。

安装期间统一显示“正在安装”和整体百分比，最多显示 99%；
只有 setup 的真实成功退出码才能令窗口显示“安装完成”和满进度条。
解码完成不代表校验、文件提交或整次安装成功，失败不能被进度消息覆盖。
进度条背景、轨道和前景先在内存中合成后一次提交；进度更新只使进度条和变化的
状态文字重绘，父窗口擦除排除子控件，避免整页及进度条闪烁。

解压文件存放在 Windows 指定的临时目录中（普通用户通常为 `%TEMP%`），
每次安装使用独立的随机子目录，不在安装包旁边生成临时文件。
默认在安装结束后清理本次释放的文件；临时目录不可用时明确报错，不回退到安装包目录。

首次安装、同版本修复及升级成功后，安装器自动打开浏览器，完成窗口随后收起。
普通桌面通过 Explorer 打开实际安装目录中的浏览器。同一交互用户的 Explorer
以高完整性运行时，setup 通过 Windows SAFER 派生普通用户令牌，核对会话、
中等完整性、管理员组仅用于拒绝访问以及剩余特权，再启动浏览器。
如果无法安全启动，安装窗口在 setup 成功退出后显示满进度和手动打开提示，等待关闭。
安装失败则保留错误代码和关闭按钮；不会自动打开浏览器。
setup 返回 3（已打开现有版本）时显示“已打开现有版本（本次未执行安装）”，
隐藏进度条并自动收起，不显示安装成功、100% 或错误；窗口不可用时也不弹错误框。
自动收起计时器创建失败时直接关闭窗口，避免安装线程永久等待。
成功后自动打开的交互与 [Chrome 的 Windows 安装流程](https://support.google.com/chrome/answer/95346?hl=zh-Hans)一致。

自动部署使用 `--silent` 或 `--unattended`：不显示安装窗口，也不打开浏览器。
兼容 `/silent`、`/S`；`--update` 与卸载模式也不显示交互安装窗口。
`--do-not-launch-chrome` 和安装首选项中的禁止启动设置始终优先。

## 卸载确认

从 Windows 发起交互卸载时，确认窗口沿用安装器的白底、居中 80 DIP 品牌图标、
深色标题、青蓝色主按钮与圆角样式。图标使用与安装器 ICO 相同的蓝底应用图标，
由 setup 自身的图标资源绘制。
正文询问“确定要卸载 Aegis Browser 吗？”，
下方保留删除浏览数据选项和居中的“卸载”“取消”按钮。窗口隐藏标题栏和系统关闭按钮，
顶部留白可拖动。确认文案沿用安装器语言对应的浏览器译文，控件随屏幕 DPI 缩放。

打开确认窗口时，两个按钮都没有初始焦点或蓝色外圈。可以用 Tab 移动到控件，
用空格或回车操作，按 Esc 取消。删除浏览数据默认未勾选，只有明确勾选并确认
卸载才会清理资料。高对比度使用系统色。
浏览器仍在运行时，现有提示会要求先关闭所有 Aegis Browser 窗口。

确认、进度和最终结果共用同一个 setup 窗口。点击卸载后，原窗口收起复选框和按钮并显示进度条。进度条随快捷方式与注册信息、
程序文件、可选的浏览数据清理以及最终目录清理推进。实际卸载成功后显示
“卸载完成”并自动关闭。需要重启或卸载失败时，窗口保留提示供用户关闭，
失败时显示错误代码。强制卸载和静默部署不会打开这个进度窗口。

以下原生回归只操作测试窗口，用于验证确认和进度切换、保留或删除资料的选择以及取消。

```powershell
autoninja -C out/AegisRelease setup_unittests aegis_uninstall_view_unittests
out/AegisRelease/setup_unittests.exe --gtest_filter=AegisInstallUiTest.* --test-launcher-jobs=1
out/AegisRelease/aegis_uninstall_view_unittests.exe --test-launcher-jobs=1
```

测试覆盖保留资料、主动勾选删除、取消/关闭、异常销毁、默认焦点、拖动命中、
居中按钮、长文案与高对比度切换；仍需在目标设备检查实际窗口和缩放效果。

在产品仓库根目录检查同次构建的图标资源：

```powershell
python apps/browser/scripts/windows-uninstall-branding_test.py <Chromium-src> <Windows-out>
```

构建 Windows 语言包后，在产品仓库根目录运行以下回归。它读取浏览器使用的英文、简体中文及繁体中文 `.pak` 文件。

```powershell
$src = Join-Path $env:CHROMIUM_ROOT 'src'
python -B apps/browser/scripts/windows-uninstall-locales_test.py $src (Join-Path $src 'out/AegisRelease')
```

## 开发验证

实现位于 `chrome/installer/mini_installer/aegis_install_ui.*`，窗口仅负责展示状态；
安装流程和退出码继续由 Chromium setup 管理。启动策略位于
`chrome/installer/setup/aegis_launch_policy.h`，通过补丁系列应用到 Chromium 源码。
跨进程进度协议位于 `chrome/installer/aegis_install_progress.h`：每次安装使用独立的
128 位随机名称、当前会话命名空间和默认 DACL，句柄不继承，不在磁盘写进度文件。
共享数据只有原子的阶段与百分比，不携带命令、路径或成功判定；连接不可用时保留状态展示。

在已配置的 Windows 构建区构建 `mini_installer`、`setup_unittests` 与
`installer_util_unittests`，执行：

```powershell
out/AegisRelease/setup_unittests.exe --gtest_filter="AegisInstallUiTest.*:AegisOverallProgressTest.*:AegisInstallProgressTest.*:AegisLaunchPolicyTest.*:MiniInstallerConfigurationTest.*:MiniInstallerTest.WorkDir*:*SetupUnpackArchive*" --test-launcher-jobs=1
out/AegisRelease/installer_util_unittests.exe --gtest_filter="LzmaUtilTest.*:WorkItemListTest.*" --test-launcher-jobs=1
```

回归覆盖静默、安装窗口阶段、成功自动关闭、失败等待确认、同版本修复后的启动、
禁止启动参数与失败状态。还需检查真实窗口、安装包哈希和签名状态。
构建、夹具和策略测试通过不等于在目标用户设备完成安装验收。

界面回归还覆盖 100%、125%、150%、200% DPI 下的控件边界与最长错误码文字，
以及无边框/无标题区按钮、拖动命中、整体进度跨步骤不清零、未知耗时预算、
回滚冻结、时钟倒退和无效数据处理。重绘观察器验证连续进度更新不会擦除整窗或重画品牌区域。
进度回归覆盖子进程传递、名称碰撞和损坏数据、文件及内存解包、坏包失败、事务完成量与回滚。
最终结果不会被迟到的安装阶段消息覆盖。视觉预览直接链接产品窗口实现，
不执行安装；完成状态的截图停留时间仅由独立预览夹具控制。

临时目录回归使用 `MiniInstallerTest.WorkDir*`，覆盖中文/空格路径、独立目录、
私有 ACL、清理边界及目录缺失、路径为文件、路径过长的失败场景。
目录选择优先动态调用 [GetTempPath2W](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-gettemppath2w)，
仅在旧系统没有该 API 时兼容 GetTempPathW；保留 Windows 对 SYSTEM 临时目录的权限选择。

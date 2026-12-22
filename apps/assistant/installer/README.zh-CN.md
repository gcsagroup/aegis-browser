# 内网试用 EXE 安装包

`aegis-pilot.iss` 使用 Inno Setup 6，将核验过的独立试用目录安装到当前用户目录。它与[Windows x64 正式包](../../../docs/windows-installer.zh-CN.md)使用的 Chromium `mini_installer` 是不同交付入口；助手需要的 Node、Host 和本地抓取服务必须一起进入核验清单。

## 输入与输出

- 输入为已构建、冻结并扫描的 `PayloadDir`，包含 `browser`、`assistant`、`tools`、`services`、启动脚本和不含模型凭据的部署模板。不得直接对开发工作树使用递归打包。
- 编译时明确传入 `PayloadDir`、`InstallerOutputDir`、`PilotVersion`、`InstallerBaseName` 四个参数。编译器签名、安装器哈希、源码与 Native 构建收据、完整载荷清单应记入该次交付收据。
- 输出为单个可双击安装的 EXE。默认位置是 `%LOCALAPPDATA%\Programs\GCSA Aegis Internal`，无需管理员权限；不注册为默认浏览器。
- 快捷方式调用安装目录的 `Start-Aegis.ps1`，由该入口配置助手运行时和本地抓取服务，不能直接指向不带运行参数的 `chrome.exe`。
- 冻结载荷前，用 `scripts/prepare-vision-crt.ps1 -Destination <PayloadDir>\tools\node` 放入经过哈希和微软签名核验的 x64 VC 运行库及说明。只从获许可的 Visual Studio Redist 取原文件，不从 System32 拷贝。缺少三个依赖时安装器拒绝编译，避免模型下载完整但运行器无法启动。依赖随应用更新维护，不需要管理员安装运行库，也不改用户模型目录。

- 生成清单前，在安装器目录运行 PowerShell 命令 `.\prepare-firecrawl.ps1 -PayloadDir <PayloadDir>`。它仅调整本地抓取服务子进程的 PATH。firecrawl-local 仍以 `mcp --public-only` 启动，分配本机端口后由专用入口直接启动随包版本。系统及其他应用的 npm、npx 不变。升级抓取工具时先核对命令参数、版本和入口，验证失败时禁止回退到联网安装。
- 安装后在新环境首次打开侧栏，分别记录点击至服务就绪、点击至模型入口可用的时间。检查进程中存在 firecrawl-local 和 run.cjs，确认没有启动 npx-cli.js。用实际 MCP 握手验证工具可用和访问限制仍然生效。

## 数据边界

模型配置和会话保留在 `%LOCALAPPDATA%\AegisPilot\Internal`，与安装目录分离。安装器不打包任何人的 Profile、Key、会话或模型权重。卸载仅按 Inno 的安装文件日志删除程序，不递归删除用户数据。

安装版本与预览版使用相同的试用 Profile；使用安装版前先退出旧预览，避免 Chromium 将新启动转交给旧进程。

## 交付验证

使用交付的确切 EXE 在中文及空格路径中进行隔离验证：安装、全部载荷哈希、实际快捷方式目标与参数、Windows PowerShell 5.1 启动检查、包内真实 Node/Host/MCP、无界面浏览器启动、同版本重装后全部载荷哈希、卸载后全部安装成员移除，以及外置用户数据和未托管文件保留。

静默验证必须显式使用 `/NOCLOSEAPPLICATIONS /NORESTARTAPPLICATIONS /NORESTART`，防止 Inno 的应用关闭机制影响用户正在运行的预览。验证用独立 Profile 和空模型配置；它不等于真实侧栏、真实模型或复杂网页操作全部验收。

安装 EXE 和其提取后的文件均需实际运行。只核对编译成功或 `--version` 不足以证明可用；发行文件的 Windows 安全元数据也需要检查，不修改整个仓库或系统的权限和缓解策略。

中文界面通过 `[LangOptions]` 同时指定正文和欢迎/完成页标题使用系统自带的 `Microsoft YaHei UI`，卸载界面共用该语言设置。干净 Windows 沙盒可能有中文字体但没有 Segoe UI 的 GDI 字体回退表，依赖默认字体会显示方框。验证时应检查正文、标题和按钮；不安装字体或修改系统回退表来掩盖此问题。字体配置参考 [Inno 语言选项](https://jrsoftware.org/inno-setup/documentation/topic_langoptionssection.htm)。

Inno 参考：[编译参数](https://jrsoftware.org/inno-setup/documentation/topic_compilercmdline.htm)、[最低权限安装](https://jrsoftware.org/is6help/topic_setup_privilegesrequired.htm)、[应用关闭行为](https://jrsoftware.org/inno-setup/documentation/topic_setup_closeapplications.htm)、[卸载删除规则](https://jrsoftware.org/ishelp/topic_uninstalldeletesection.htm)。

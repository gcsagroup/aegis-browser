# Aegis browser

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/final/svg/gcsa-aegis-logo-reversed.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/final/svg/gcsa-aegis-logo-color.svg">
    <img src="assets/brand/final/svg/gcsa-aegis-logo-color.svg" alt="Aegis 标志" width="112">
  </picture>
</p>

[English](README.md) | **简体中文** | [繁體中文](README.zh-TW.md)

[![CI](https://github.com/gcsagroup/aegis-browser/actions/workflows/quality.yml/badge.svg?branch=main&event=push)](https://github.com/gcsagroup/aegis-browser/actions/workflows/quality.yml) [![C++ 单元测试](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml/badge.svg?branch=main&event=push)](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml) [![Codacy Grade](https://app.codacy.com/project/badge/Grade/7b3008e649154ca0a7d5906c514488cc?branch=main)](https://app.codacy.com/gh/gcsagroup/aegis-browser/dashboard?branch=main) [![License: Apache-2.0](assets/badges/license.svg)](LICENSE) [![App Store (HK) 1.0.3](https://img.shields.io/badge/App_Store_HK-1.0.3-007AFF?logo=apple&logoColor=white)](https://apps.apple.com/hk/app/gcsa-aegis/id6827988433)

**一个本地优先的隐私与安全浏览器，内置可控的 AI Agent。**

[开始参与](#开始参与) · [平台进度](#平台进度) · [路线图](docs/roadmap.zh-CN.md) · [文档](docs/README.zh-CN.md)

Aegis Browser 1.0.3 已在 App Store 上架，支持 iPhone 和 iPad。本次维护更新调整了「设置 → 关于」中的网站、技术支持和隐私政策链接。开源许可与鸣谢也可在此离线查看。[发布说明](https://github.com/gcsagroup/aegis-browser/releases/tag/ios/1.0.3-release.20)

## 桌面账号与同步

首次启动时，在独立欢迎窗点「登录 Aegis Link」，完成认证后会显示浏览器的新标签页。如果是点击外部网址启动浏览器，欢迎窗结束后会继续打开该网址。选「暂不登录」可直接开始浏览。

从头像菜单、盾牌菜单或「Aegis Link」「代理设置」详情页登录时，浏览器会在当前窗口新开一个登录标签页，保留原页面。再次点击登录会切回已有的登录页，已填写的内容会保留。

Windows x64 普通窗口的盾牌菜单会在未登录时显示「当前直连」，点「登录 Aegis Link」打开登录标签。登录后，菜单右上角的齿轮可打开代理设置。

登录后点右上角头像可查看账号名称和邮箱。「管理您的 Aegis Link 账号」直接打开门户的账号概览（`/account`）。头像菜单和账号设置页都提供「在 Aegis Browser 中退出账号」，点击后在当前标签打开同一确认窗口。默认保留本机扩展，有可清理的账号扩展时可查看名单并勾选移除。「您在 Aegis Browser 中的账号」可以选择历史记录、书签、阅读清单、地址、设置、应用、扩展程序和主题。登录后自动同步，开关即时生效。新账号默认开启全部八项，历史记录同步浏览器仍保存的访问，不另设日期或条数限制，不采集打开的标签页。已有开关选择保持不变。换号或重新登录时，归属不明的旧访问留在本机，新访问继续按开关同步。正常同步在后台完成。

在两台设备登录同一账号并开启「书签」。个人资料首次登录时，会自动合并本机和账号的书签栏、其他书签、移动设备书签及子文件夹，随后同步新增、移动、改名和删除。其他已开启的类别也会在首次关联时自动同步。换号或升级前已标记为本机专用的条目保留在设备上。升级后，旧版自动创建的账号目录中的收藏会移回书签栏。两端修改同一条目发生冲突，或旧资料需要解锁时，在浏览器账号页点「处理同步问题」。

Windows 与 Android 联调时，将两端的 `AEGIS_LINK_DEV_PORTAL` 设为相同的局域网来源，例如 `https://192.168.1.20:5276`。详见[本机中继配置](docs/acceptance/android-link-sync.zh-CN.md)。打包时用 GN 参数 `aegis_link_environment` 选择 `development`、`testing` 或 `production`，用 `aegis_link_portal` 指定来源。测试和正式包必须提供 HTTPS 域名。Windows 和 macOS 的正式预设在 GN 生成阶段读取 `AEGIS_LINK_PRODUCTION_PORTAL`。

## 核心能力

| 能力 | 用途 | 平台与当前阶段 |
| --- | --- | --- |
| 隐私浏览 | 在 macOS 上通过链接、Cookie、钓鱼及部分指纹保护减少追踪与高风险导航；原生 App 隔离普通与私密配置。 | macOS：源码已包含，运行验收待完成。iOS/iPadOS：支持私密浏览，使用独立会话，保存内容或发送给模型前需要确认。 |
| 可控 Agent | 展示计划，由浏览器策略约束操作，并在敏感操作前请求确认。 | macOS：源码已包含，运行验收待完成。iOS/iPadOS：支持确认后的网页模型请求，以及对已保存收藏的单独授权整理。 |
| 原生下载 | 使用 Chromium 浏览器下载界面及受限的下载路径。 | macOS：源码已包含，运行验收待完成。 |
| 访问策略 | 通过原生代理组件路由选定流量；必要路径不可用时按 fail-closed 处理。 | macOS：源码已包含，集成与真实网络验收待完成。 |

## 开始参与

### 桌面账号与同步

首次启动时，在独立欢迎窗点「登录」，完成门户认证后进入浏览器。选「保持未登录状态」可直接开始浏览。

登录后点右上角头像可查看账号名称和邮箱。「管理您的 Aegis Link 账号」直接打开门户的账号概览。「您在 Aegis Browser 中的账号」可以选择书签和阅读字号。点「立即同步」后会直接打开浏览器首页，所选资料在后台同步。

将要同步的书签保存在书签栏的「Aegis Link · 邮箱」文件夹。字号包括默认字号和最小字号。请在另一台设备上登录同一账号。两端都有修改或旧资料需要解锁时，在浏览器账号页点「处理同步问题」选择副本或输入原口令。

### 准备开发环境

安装 Git、[mise](https://mise.jdx.dev/)、ripgrep（`rg`）和 C++20 编译器（默认 `clang++`）。macOS 可用 `xcode-select --install` 安装 Command Line Tools，Homebrew 用户可用 `brew install ripgrep`。信任工具链配置前，请先查看 [`.mise.toml`](.mise.toml)。

```bash
git clone https://github.com/gcsagroup/aegis-browser.git
cd aegis-browser
mise trust .mise.toml
mise install
mise exec -- pnpm install --frozen-lockfile
mise exec -- pnpm run quality:fast
```

这组命令执行共享 workspace 检查，不获取 Chromium，也不构建两端原生 App。

### 从源码启动 Windows 浏览器

在已配置 Chromium Windows x64 源码和工具链的机器上，从项目根目录运行以下命令。

```powershell
.\Start-Aegis.ps1
```

脚本从 `CHROMIUM_ROOT` 或 `apps/browser/.chromium-root` 定位包含 `src` 的目录，也可用 `-ChromiumRoot` 指定。它同步桌面 Chromium 和 V8 补丁、当前工作区的 `apps/browser/overlay` 和 Windows GN 参数，复用 `out/AegisRelease` 增量编译。成功后以 `%LOCALAPPDATA%\Aegis-Dev` 作为独立开发资料目录启动。再次编译前请关闭从该输出目录运行的浏览器。

运行 `.\Start-Aegis.ps1 -CheckOnly` 可预览同步数量并定位编译树中的本地修改冲突。默认使用 4 个编译任务，可通过 `-Jobs` 调整。

在仓库根目录运行以下命令会同步当前工作区的源码、增量编译并打开中文预览。预览和开发入口共用 `out/AegisRelease`，可使用相同的 `-ChromiumRoot`、`-Jobs` 和 `-CheckOnly` 参数。

```powershell
.\preview.ps1
```

预览沿用独立资料目录 `%LOCALAPPDATA%\AegisBrowserTest\ShieldLinksPreview`。运行前请退出正在使用这份资料的旧预览，以免已有进程接管新窗口。要直接打开现成的预览包，可运行 `.\preview.ps1 -BrowserExecutable .\.artifacts\browser-preview\chrome.exe`。

Chromium 基线由 `apps/browser/CHROMIUM_COMMIT` 固定。即使源码版本相同，Visual Studio 工具集更新也会改变编译命令，Ninja 会重新编译受影响的目标。

Windows Access 的本地核心只接收 Windows API 返回的 `SystemRoot`，用于初始化 Winsock；不会继承父进程中的 `PATH`、代理变量或密钥。完全清空环境会导致核心报 `The requested service provider could not be loaded or initialized`。本地核心回归测试目标为 `access_local_core_manager_unittests`，其中环境隔离用例会实际创建套接字。Windows x64 普通窗口登录并取得可用订阅后，浏览器默认按 Link 的域名规则在本地分流。工具栏盾牌用三个功能块分别展示代理、本站防护与网站增强。顶部「代理模式」分组可切换普通资料的模式和节点。节点以独立的整行按钮显示，勾选标识当前节点。点击节点列表右上方的闪电图标即可测速，悬停时显示「测速」。浏览器通过各节点独立请求固定的 HTTPS 检测地址，证书校验通过且返回 204 才显示毫秒数。切换连接时，目标节点左侧的勾号变成向外扩散的光圈，连接成功后恢复勾号。测速中的节点在闪电图标正下方显示细圈，结果只保留在当前资料内存中，不自动换线。齿轮打开设置中心的代理分区，与网站规则和用户脚本管理器共用左侧菜单。工具栏用绿色空心盾牌表示防护开启且本页尚无处理记录。有记录时改为蓝色实心盾牌，内部显示数量，超过 99 项显示 99+。防护暂停、跟踪拦截或钓鱼保护关闭、挖矿风险提醒使用黄色，当前安全警告页或本页钓鱼拦截使用红色。风险优先于普通计数，颜色不代表网站可信度。系统强制配色时以符号和状态文字为准。自动模式在代理分组底部显示域名和分流结果，直连和全局代理模式收起这一行。「本站防护」标题右侧的开关控制当前站点的防护，下方三项统计可分别点击查看防护详情。普通窗口记住该站点的选择，停止后需手动开启；钓鱼防护继续遵循浏览器设置。「网站增强」标题右侧的开关控制本站增强，关闭后保留已选规则。打开开关即显示四项设置，关闭即收起。增强标题行的「网站规则」始终可用，打开全部网站的增强规则。有适用脚本时，「本页脚本」单独显示。新建脚本请进入用户脚本管理器。在线 Markdown 原文页的右键菜单提供「用 Markdown 阅读」。防护详情按类型、域名、来源和重复次数展示本次浏览记录，可展开技术详情进行检测。代理设置在未登录时显示直连说明与登录入口，切回页面后自动核验账号和订阅。修改本站规则、脚本启用状态或暂停、恢复保护后，当前页自动重载。未提交的输入可能丢失。切换标签、导航中或需要重发表单时跳过自动刷新。节点接口附带版本，首次使用或版本变化时下载并校验完整快照。下载失败沿用当前门户的本机缓存，无缓存时沿用内置表。直连例外优先，切换节点不改变模式。直连时仅预选节点，全局代理需单独选择。无有效订阅时直连。验收需同时检查规则命中、未命中、切换节点和退出后的实际出口。

### 从源码构建 macOS 浏览器

[Browser 指南](apps/browser/README.zh-CN.md)包含主机依赖、`depot_tools`、独立 Chromium 源码、补丁重放、构建与验证步骤。

### 为桌面构建配置 Aegis Link

Windows 与 Android 联调时，将两端的 `AEGIS_LINK_DEV_PORTAL` 设为相同的局域网来源，例如 `https://192.168.1.20:5276`。详见[本机中继配置](docs/acceptance/android-link-sync.zh-CN.md)。打包时用 GN 参数 `aegis_link_environment` 选择 `development`、`testing` 或 `production`，用 `aegis_link_portal` 指定来源。测试和正式包必须提供 HTTPS 域名。Windows 和 macOS 的正式预设在 GN 生成阶段读取 `AEGIS_LINK_PRODUCTION_PORTAL`。

### 打开 iOS 工程

打开 `apps/ios/Aegis.xcodeproj`；Xcode 和 iPhone/iPad Simulator 配置见 [iOS 指南](apps/ios/README.zh-CN.md)。仅重新生成工程时需要 XcodeGen。

## 平台进度

| 平台 | 阶段 | 状态 |
| --- | --- | --- |
| iOS / iPadOS | 已上架维护 | GeoSite 规则恢复与地址栏修复已合入上游 main。[源码变更](https://github.com/gcsagroup/aegis-browser/pull/287) · [美区 App Store](https://apps.apple.com/us/app/gcsa-aegis/id6827988433) · [港区 App Store](https://apps.apple.com/hk/app/gcsa-aegis/id6827988433) |
| macOS | 发布验收 | 三段 Bot 渠道已退役，旧测试包 [0.8.0 ad-hoc.1](https://github.com/gcsagroup/aegis-browser/releases/tag/candidate/macos/0.8.0-ad-hoc.1) 仅保留下载。当前试跑走四段 `macos-stable` 的 `ad-hoc`，不导入 Developer ID。正式签名、公证和 Sparkle 发布仍待完成。[稳定更新](docs/development/macos-stable.zh-CN.md) |
| Windows | 同事负责 · 原生验收暂停 | 同事负责 Windows 源码移植和原生验收。runner 准入及原生构建、测试、浏览器和安装器验收按既有决定保持暂停。这条线不阻塞 iOS 或 macOS。 |
| Android | 打包验证 | 交付流程已将 Chromium 编译与签名拆开。Alpha 0.8.0（构建 1）的打包尝试[于 2026 年 12 月 1 日失败](https://github.com/gcsagroup/aegis-browser/actions/runs/46476949318)。12 月 2 日的[重试失败](https://github.com/gcsagroup/aegis-browser/actions/runs/46828744951)，[随后一次尝试被取消](https://github.com/gcsagroup/aegis-browser/actions/runs/46881472053)。截至 12 月 4 日，上游尚未发布此构建的打包产物。 [交付流程变更](https://github.com/gcsagroup/aegis-browser/pull/310) |
| Linux | 评估 | 已有源码和评估入口。 |

iOS 维护与 macOS 发行资格并行。Windows 保持在负责该轨道的同事手上。Access 顺序和完成标准见[路线图](docs/roadmap.zh-CN.md)。

## 隐私与 AI

网页摘要使用有界页面快照，并由浏览器再次校验和脱敏；敏感页面会退回设备端启发式处理。远程摘要请求可能将经过裁剪和脱敏的页面内容发送给用户选择的兼容模型端点；使用非 loopback 目的地前，需要明确选择并确认。Browser Agent 的操作受浏览器策略约束，敏感操作还需要单独确认。iOS 网页助手可在预览脱敏内容并确认目的地后请求用户配置的模型；合成模型验收不代表外部服务质量，模型不能调用网页操作工具。这些控制不构成通用的数据防泄漏边界，详见[架构与隐私边界](docs/architecture.zh-CN.md)。

## 架构

| 目录 | 职责 |
| --- | --- |
| [`packages/core`](packages/core) | 共享 TypeScript 策略、生成资源和 Agent 契约。 |
| [`apps/browser`](apps/browser) | Chromium fork、原生服务、构建和桌面打包。 |
| [`apps/ios`](apps/ios) | 原生 SwiftUI/WKWebView App 与内嵌扩展。 |

## 贡献与文档

### 参与贡献

Fork [`gcsagroup/aegis-browser`](https://github.com/gcsagroup/aegis-browser)，向上游 `main` 提交范围聚焦的 PR，附上验证结果和已知限制。

### 文档导航

[文档索引](docs/README.zh-CN.md) · [架构](docs/architecture.zh-CN.md) · [研究](docs/research-map.zh-CN.md) · [历史审计](docs/audit/README.zh-CN.md) · [变更记录](CHANGELOG.zh-CN.md)

### 许可证与鸣谢

GCSA 原创源码采用 [Apache-2.0](LICENSE)。第三方组件保留各自许可证，见[第三方声明](THIRD_PARTY_NOTICES.md)。

<details>
<summary>徽章说明</summary>

- **CI：**公开 `main` 分支的质量检查。
- **C++ 单元测试：**standalone Access 测试、Chromium GoogleTest 接线与补丁检查。
- **Codacy Grade：**上游 `main` 的静态分析，不是测试覆盖率。
- **App Store** 显示 iOS/iPadOS 公开版本。

CI 和静态分析徽章反映源码检查结果。

</details>

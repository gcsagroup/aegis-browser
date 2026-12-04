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

登录后点右上角头像可查看账号名称和邮箱。「管理您的 Aegis Link 账号」打开门户个人资料。「您在 Aegis Browser 中的账号」可以选择书签和阅读字号。点「立即同步」后会直接打开浏览器首页，所选资料在后台同步。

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

Chromium 基线由 `apps/browser/CHROMIUM_COMMIT` 固定。即使源码版本相同，Visual Studio 工具集更新也会改变编译命令，Ninja 会重新编译受影响的目标。

Windows Access 的本地核心只接收 Windows API 返回的 `SystemRoot`，用于初始化 Winsock；不会继承父进程中的 `PATH`、代理变量或密钥。完全清空环境会导致核心报 `The requested service provider could not be loaded or initialized`。本地核心回归测试目标为 `access_local_core_manager_unittests`，其中环境隔离用例会实际创建套接字。节点连通性仍需单独验证，并在浏览器中比较关闭、开启、再关闭本站代理后的出口 IP。

### 从源码构建 macOS 浏览器

[Browser 指南](apps/browser/README.zh-CN.md)包含主机依赖、`depot_tools`、独立 Chromium 源码、补丁重放、构建与验证步骤。

### 为桌面构建配置 Aegis Link

开发包内置 `http://localhost:5176`。打包时用 GN 参数 `aegis_link_environment` 选择 `development`、`testing` 或 `production`，用 `aegis_link_portal` 指定来源。测试和正式包必须提供 HTTPS 域名。Windows 和 macOS 的正式预设在 GN 生成阶段读取 `AEGIS_LINK_PRODUCTION_PORTAL`。

### 打开 iOS 工程

打开 `apps/ios/Aegis.xcodeproj`；Xcode 和 iPhone/iPad Simulator 配置见 [iOS 指南](apps/ios/README.zh-CN.md)。仅重新生成工程时需要 XcodeGen。

## 平台进度

| 平台 | 阶段 | 状态 |
| --- | --- | --- |
| iOS / iPadOS | 已上架维护 | GeoSite 规则恢复与地址栏修复已合入上游 main。[源码变更](https://github.com/gcsagroup/aegis-browser/pull/287) · [美区 App Store](https://apps.apple.com/us/app/gcsa-aegis/id6827988433) · [港区 App Store](https://apps.apple.com/hk/app/gcsa-aegis/id6827988433) |
| macOS | 发布验收 | Apple Silicon 测试 DMG 0.8.0（构建 1）已发布，采用临时签名。应用内更新已通过本地 Sparkle 更新源验证。正式 Developer ID 签名和公证发行仍待完成。[测试 DMG](https://github.com/gcsagroup/aegis-browser/releases/tag/candidate/macos/0.8.0-ad-hoc.1) · [更新验收](https://github.com/gcsagroup/aegis-browser/pull/309) |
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

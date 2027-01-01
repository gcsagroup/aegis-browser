> **2026-11-24 · 安全更新源码候选**　桌面 `158.0.8127.89`、Android `158.0.8127.92`。包含官方 Variations 输入校验修复 CVE-2026-134401；未标注已被利用。原 Ver 7.5 (344) 产物仍对应旧内核及原构建提交，不作为本候选验收。新版本编译、三平台签名和实机升级验收尚未完成；下次真实编译前递增产品构建号。

[English](./README.md) | [**简体中文**](./README.zh-CN.md) | [繁體中文](./README.zh-TW.md)


> **Windows x64 打包**　使用仓库发行参数构建 `mini_installer`，自动校验并包含 #401 助手。首次准备构建机和交付验收见[安装说明](../../docs/windows-installer.zh-CN.md)。

# GCSA-aegis Browser

[![C++ 单元测试](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml/badge.svg?branch=main)](https://github.com/gcsagroup/aegis-browser/actions/workflows/cpp-unit-tests.yml)

GCSA-aegis Browser 将隐私与安全能力直接集成到 Chromium 浏览器及其引擎。

策略逻辑以 `packages/core` 为来源，通过生成的规则快照、内嵌 policy worker、Chromium browser service 以及 Blink/V8 接入点落地。

> **2026-10-09 · Chromium 155 与 Quinn 改动整合：** 本次源码更新统一纳入原生鼠标手势、Quinn 的 W2 双节点租约/双 relay 与 SM-00 离线预检、Agent 修复及 iOS 下载恢复修复。Mac 候选为 Ver 2.2 (144)，桌面基线 `155.0.8059.40`；整合范围、验收和保留边界见[整合记录](../../docs/audit/main-quinn-integration-2026-10-09.zh-CN.md)，合入路径为 [#32](https://github.com/gcsagroup/aegis-browser/pull/32)。网络计量仍是本地原型，正式跨平台发行尚未完成。

> **历史证据（2026-09-22）：** macOS Ver 2.0 (061) 的 539 项原生回归等结果，仅属于[原审计记录](../../docs/audit/p1-p2-followup-2026-09-22.zh-CN.md)绑定的候选，不代表当前源码已通过验收。

当前聚焦 macOS，运行、真实网络与分发验收仍待完成。其他平台按[路线图](../../docs/roadmap.zh-CN.md)推进。

[2026-09-10 审计](../../docs/audit/main-consolidation-2026-09-10.md)保留历史补丁重放和测试结果，不代表当前源码已通过验收。

## Chromium 固定基线

| 文件 | 含义 |
|---|---|
| [CHROMIUM_VERSION](./CHROMIUM_VERSION) | 当前桌面源码使用的 Chromium 版本 |
| [CHROMIUM_COMMIT](./CHROMIUM_COMMIT) | 补丁所基于的精确 Chromium commit |

该版本是固定快照，不会自动跟随更新的 Stable 版本。

## 文档

- [Fork 架构](./docs/fork-architecture.zh-CN.md)
- [Android 构建与验收状态](./docs/android.zh-CN.md)
- [Play Store 准备草案](./docs/play-store.zh-CN.md)

- [Overlay 同步规则](./docs/overlay.zh-CN.md)
- [Chromium 目录布局](./docs/tree-layout.zh-CN.md)
- [补丁维护说明](./patches/README.zh-CN.md)

## 仓库布局

```text
apps/browser/
  args/                 GN 配置
  overlay/              期望的集成源码
  patches/series        有序 Chromium 补丁列表
  patches/v8/series     有序嵌套 V8 补丁列表
  scripts/              拉取、重放、构建、运行、验证和打包工具
  docs/                 公开与开发文档
```

Chromium 源码放在本仓库之外。典型本地配置为：

```bash
export REPO_ROOT="$HOME/Projects/GCSA-aegis"
export CHROMIUM_ROOT="$HOME/Projects/GCSA-aegis-build/macos"
```

也可把 Chromium 根目录写入已被 Git 忽略的 `apps/browser/.chromium-root`。

平台工作区统一放在同级 `GCSA-aegis-build` 中，分别为 `macos`、`android` 和既有共享源码的 `shared/chromium`。下面的命令描述首次搭建；已有的 Mac 链接工作树如果没有独立 `.gclient`，不要重新 fetch。共享依赖更新明确选择 `shared/chromium`，Android 操作明确选择 `android`。固定验收 App 路径与历史证据保留，移动源码目录不等于重新构建或发布。

## 本地流程

先完成[工作区配置](../../README.zh-CN.md#开始参与)。以下命令从仓库根目录执行，并使用 mise 工具链（需要时加 `mise exec -- <command>` 前缀）。Bootstrap、fetch、sync 和依赖下载会访问网络。

```bash
# 准备 depot_tools。
pnpm --filter @gcsa-aegis/browser bootstrap

# 拉取固定 Chromium 源码，需要数十 GB 空间。
pnpm --filter @gcsa-aegis/browser run fetch

# 按顺序重放 Chromium 和嵌套 V8 补丁。
pnpm --filter @gcsa-aegis/browser apply-patches

# 准备用于本地 BT 构建的固定 libtorrent 源码。
pnpm --filter @gcsa-aegis/browser bootstrap:libtorrent

# 构建并运行 component 开发版。
pnpm --filter @gcsa-aegis/browser build
pnpm run browser:run

# 生成 non-component Release build-tree 输入。
pnpm --filter @gcsa-aegis/browser build:release
pnpm --filter @gcsa-aegis/browser run:release

# 检查 checkout、补丁、overlay 和输出状态。
pnpm --filter @gcsa-aegis/browser status

# 运行仓库和 Browser 脚本门禁。
pnpm run quality:fast
pnpm --filter @gcsa-aegis/browser test:scripts

# 可选：预检无密钥本地模型的 Agent 原生工具调用协议。
node apps/browser/scripts/verify-agent-local-model.mjs \
  --base-url http://127.0.0.1:8000/v1 --model MODEL --rounds 2
```

本地模型预检不会保存完整提示词或原始响应。它会重复检查模型发现、目标路由、计划和执行
调用，但不能替代在真实浏览器里的端到端运行。

Windows 界面验收使用共享的 [验收脚本](./scripts/windows-agent-ui-acceptance.ps1)，不要继续维护服务器上的独立副本。
运行前先执行 [脚本自测](./scripts/windows-agent-ui-acceptance_test.ps1)，传入 Windows Node 的 `-NodePath` 和全新的 `-EvidenceDir`；
该自测只验证启动参数与窗口辅助代码编译，不算界面通过。实际验收须在已解锁桌面运行，不能自动批准其他程序的防火墙弹窗。

常用输出目录：

- `$CHROMIUM_ROOT/src/out/AegisLocalDev`：component 开发输出。
- `$CHROMIUM_ROOT/src/out/AegisRelease`：non-component Release build-tree 输入。
- `apps/browser/dist`：仅在身份和发布门通过后生成的打包输出。

构建成功不会自动把产物升级为 RC 或发行版。

## 补丁与 Overlay 模型

`overlay/` 保存期望的集成源码。改动须导出到有序的 [Chromium](./patches/series) 和 [V8](./patches/v8/series) 补丁列表，再在固定基线上重放。当前清单以这两份文件为准；历史数量与源码树哈希见[审计记录](../../docs/audit/README.zh-CN.md)。

列入补丁列表不代表重放、构建或运行验证通过。

## 产品边界

当前桌面源码包括：

- tracker、链接、Cookie、bounce 和钓鱼防护；
- 针对部分 Canvas、Audio、WebGL、WebGPU 表面的 Blink 指纹扰动；
- 原生 HTTP(S)、Metalink、Torrent 和 Magnet 下载；
- 本地启发式摘要，以及用户配置的 OpenAI、Claude（Anthropic）或 Gemini 兼容 API；
- Browser Agent v2：包含模型优先目标路由、可见计划、浏览器掌控的执行/观察/验证循环、常用任务按钮、定时自动化、有范围约束的书签/URL/页面/下载工具、精确审批，以及最终购买前的强制用户接管；
- 仅观察的 MinerGuard 信号；以及
- 默认关闭、需显式启用的 V8 bytecode-shadow 研究路径。

必须保留以下边界：

- MinerGuard 只观察和报告，不会停止脚本、Worker 或网络连接。
- 指纹扰动只降低部分稳定表面，不能让浏览器“不可识别”。
- 远程摘要需用户确认并先在 browser 侧脱敏。允许 HTTPS；明文 HTTP 仅允许数值 loopback 地址。
- API Key 可选，通过操作系统加密保存在当前浏览器配置中，不回显明文。
- v2 源码已实现 Android 页面采集和当前页面绑定；是否运行合格取决于当前 APK 的真机验收。

下载功能位于 Chromium 原生 `chrome://downloads` 和 `chrome://settings/downloads`。视频提取、媒体转换、FFmpeg 和预装下载扩展不属于产品范围。

### macOS 网站内容语言

打开网站后，点击地址栏盾牌，在「网站内容语言」中为当前主机选择语言，然后刷新页面。浏览器在主文档请求中发送这项语言偏好，页面脚本也能通过 `navigator.language` 和 `navigator.languages` 读取它。网站自行决定提供哪些语言的内容。

跨站跳转和内嵌页面分别按目标主机取值。选择「跟随浏览器」并刷新，可以恢复浏览器默认语言。此设置不更改 macOS 的语言、后台 Worker 的语言或 `Intl` 的默认格式语言。

### macOS 本站指定代理

在普通窗口打开要保护的网站，点地址栏盾牌，在「本站代理」下点「指定 HTTPS 代理」，填入无需密码、证书受浏览器信任的 HTTPS CONNECT 节点地址，然后点「保存并用于本站」。盾牌显示「此站必须使用指定代理」已开启。开关按地址栏中的完整主机名保存，其他子域可单独设置。

受保护页面加载第三方脚本、图片、内嵌页面或建立 WebSocket 时，沿用本站指定的节点。单独打开另一个普通网站，即使它访问同一第三方，也使用自己的网络设置。节点断开、证书校验失败或节点尚未就绪时，受保护请求会失败。盾牌会显示节点绑定状态和最近的连接失败提示。

### macOS 盾牌里的四项网站隐私设置

在「设置 → 隐私防护 → 指纹防护」中可选择「按站点隔离（推荐）」或「关闭」。升级后保留原来的开关选择。此设置控制画布、音频等部分设备特征的站点隔离。

如果某个网站在防护开启时无法正常工作，可以在盾牌的「指纹防护」里只为当前主机关闭它。选回「跟随全局」即可移除这条例外。这样不会暂停广告拦截、放开定位或改变其他网站的设置。更改后可在同一面板重新加载本站。

在同一处打开「网站定位权限」，可以选择「询问」「阻止」或「使用默认设置」。选「询问」后，网站仍须通过浏览器的定位授权流程。选「阻止」后，网站申请设备定位会收到权限错误。定位权限按来源保存，协议、域名或端口变化都会区分处理。企业策略和操作系统的权限限制仍然有效。

「时区」显示当前系统时区的名称，在此面板只读。上述选择不会更改 macOS 或浏览器界面的语言，也不会更改时区或设备位置。拒绝定位后，网站仍可能根据连接的公网 IP 估计大致地区。

macOS 默认阻止未分区的第三方 Cookie。已明确保存的用户选择与企业策略优先。嵌入登录或内容需要例外时，可在 `chrome://settings/aegisPrivacy` 打开「第三方 Cookie 与网站例外」，使用 Chromium 自带的站点设置。

从 Ver 7.7（353）起，macOS 的「指纹防护」也限制网页读取设备电量和充电状态。保护开启时，网页调用 `navigator.getBattery()` 会收到 `NotAllowedError`。嵌入页面遵循地址栏中顶层站点的保护设置。需要使用电池信息的网站可从盾牌菜单选择「暂停本站保护 10 分钟」并重新加载。此操作会暂停该站的其他相关保护。

本机验收使用两个独立站点嵌入同一来源，另由回环服务器读取跨站跳转每一跳的实际语言。下列命令使用临时浏览器资料。将参数替换为本次候选的实际路径。

```sh
pnpm browser:verify:storage-partition --chromium "/path/to/Aegis Browser.app" --headless
pnpm browser:verify:storage-partition --chromium "/path/to/Aegis Browser.app" --headless --existing-cookie-allow
pnpm browser:verify:site-language --executable "/path/to/Aegis Browser.app/Contents/MacOS/Aegis Browser"
pnpm browser:verify:web-battery --executable "/path/to/Aegis Browser.app/Contents/MacOS/Aegis Browser"
```

## 发布边界

桌面发布前，同一候选必须完成：

1. 从固定基线干净重放；
2. 清单绑定根仓库 commit、Chromium commit、两套补丁序列、GN 参数和产物哈希；
3. 受影响的原生、脚本和运行测试通过；
4. 产品身份、签名、公证与打包；
5. 代表系统上的全新安装和升级验收；以及
6. 明确的发布决定。

## Android

Android 使用[独立的 Chromium 版本和提交](./ci-pins/android.json)，并从干净的 x86-64 Linux checkout 构建。只有完成 APK 精确身份和真机运行记录后才可接受该构建；macOS 和 Windows 不能作为 Chromium Android 构建主机。

参见 [Android 构建与验收状态](./docs/android.zh-CN.md) 和 [Play Store 准备草案](./docs/play-store.zh-CN.md)。以下是构建入口，本身不构成验收证据：

```bash
pnpm --filter @gcsa-aegis/browser build:android
pnpm --filter @gcsa-aegis/browser package:android
```

## 网络边界

本地检查、补丁重放和多数仓库测试不需要 GitHub。Bootstrap、fetch、sync、EasyList 更新和缺失的 Chromium 依赖可能访问外部服务；运行中的 Chromium 也可能产生与 Git 操作无关的网络流量。

使用网络、签名、打包或发布凭据前，必须再次确认精确命令和候选身份。

### 浏览器自身更新

Windows x64 正式构建内置发行公钥，安装版使用 [Chromium 原生更新器](../../docs/windows-native-updater.zh-CN.md)。沿用 GitHub Releases 的版本下载并校验安装包后，仍需手动安装。见[更新流程](../../docs/github-browser-updates.zh-CN.md)及[Ver 1.1 (018) 本地验收](../../docs/ui-copy-acceptance.zh-CN.md)。

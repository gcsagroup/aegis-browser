# 站点设置的四端验收

以下记录对应指定候选版本。Windows 的既有原生结果来自合入记录，本次运行的 iOS 设备为模拟器。

## Android

Pixel 9 Pro Fold 上的 Ver 9.3 (383) 通过普通菜单进入「网站控制 → 权限 → 网站内容语言」。A 站原来跟随浏览器，选德语后，服务器收到的文档语言从 `zh-CN,zh;q=0.9` 变为 `de`，网页和专用 Worker 的语言及默认 Intl 仍为 `zh-CN`。B 站保持中文。恢复 A 站默认后，文档请求重新带中文。此次使用两个本地来源，已恢复测试前的站点选择。

Ver 9.4 将设置放在「网站控制 → 本站设置与权限」。区域格式可以从城市选择，也可以分别选语言、时区。手选位置独立保存，只有当前网页经过定位授权时才使用。Android 使用自己的 Chromium 和 V8 补丁清单。

384 在模拟器复现了两处问题。给 A 站选柏林后，保持运行的同一个 Service Worker 读到的首选语言为德语，但语言列表仍以英语开头。紧接着强制停止应用再打开，刚选的语言与时区可能丢失。385 分开处理单个语言和冻结语言列表的缓存，并在保存普通站点偏好时立即提交写入。

在 384 模拟器上通过正常界面搜索并选择东京，网页读到 Asia/Tokyo，冬夏 UTC 偏移均为 +9 小时。另一个临时测试站点在网站和系统均单次允许后读到了地图选点，拒绝时返回错误码 1。切回设备定位后，原文档的监听回报错误码 1。

<!-- Android385 验收起点 -->

385 在 Pixel 9 Pro Fold 与模拟器通过 13 项格式检查。A 站选柏林后，主文档请求、网页、专用、共享与持续运行的 Service Worker 均读到德语。网页和 Worker 均使用柏林时区，重启后保留选择。单独改为法语保留柏林时区，再改为东京保留法语，冬夏均为 UTC+9。另一个站点、跨源子框架、重定向、显式 UTC、显式语言请求和恢复默认均通过。

385 模拟器通过定位拒绝、单次允许、切回设备定位后同一文档旧监听终止，以及系统权限恢复。

Pixel 9 Pro Fold 已从 383 覆盖升级到 Ver 9.4 (385)。安装后从手机读回的 APK SHA-256 为 c81f60106f7edcf8dd23cc940573cd412315b864a15eb29407602c7fe0adce26。

Pixel 真机拒绝临时测试站点定位时，网页收到错误码 1，系统原有定位权限在前后相同。

Pixel 实播 H.264 + AAC，宽 1920 像素，返回 60 帧。对应系统组件为 c2.android.aac.decoder、c2.exynos.h264.decoder。

Pixel 实播 HEVC，宽 1920 像素，返回 60 帧。对应系统组件为 c2.exynos.hevc.decoder。

<!-- Android385 验收终点 -->

## macOS 与 Windows

Mac 381 的本地网页对照中，A 站选择法语后，服务器和网页均读到法语，另设为德语的子框架收到德语。Windows x64 测试包基于 Chromium 158.0.8127.108。#369 记录了法语、德语、默认语言、站点时区和显式 UTC 的三个本机站点对照。新的地图定位权限处理仍需用对应 Windows 安装包检查允许、拒绝、撤销和跨框架请求。[Windows 安装包构建与三个站点的测试记录](https://github.com/gcsagroup/aegis-browser/pull/369)

本次仍缺 Windows 机器上的新测试结果。上次使用项目保存的凭据时，构建机返回账户锁定。仓库的在线自托管运行器为 macOS 和 Linux，公开 Release 和最近 100 份 Actions 产物中也未找到可核对的同版 Windows 安装包。

## iOS

在 iOS 26.5 的 iPhone 17 模拟器运行测试宿主 1.2（173 至 177），按测试名称去重，8 项通过，1 项需要 iOS 27 而跳过。

| 普通网页操作 | 服务器收到的主文档语言 | 网页默认语言、时区 | 专用 Worker 默认语言、时区 |
| --- | --- | --- | --- |
| A 站选择巴黎 | zh-SG,zh-CN;q=0.9,zh-Hans;q=0.8 | fr · Europe/Paris | zh-SG · Asia/Shanghai |
| 打开 B 站，再把 A 站恢复默认 | 两站均与各自基线一致 | 两站均与各自基线一致 | 两站均与各自基线一致 |

普通标签从「当前网站 → 隐私保护 → 本站环境」能选巴黎并恢复「跟随本机」。网页显式指定 UTC 时得到 UTC。私密标签隐藏城市选项，使用非持久存储，并且不写历史。已覆盖顶层与子来源的定位屏蔽规则，以及权限变化后旧网页视图终止且不重放定位请求。[界面测试](../../apps/ios/Tests/AegisUITests/WebsiteEnhancementUITests.swift) · [网页与权限测试](../../apps/ios/Tests/AegisTests/AccessHostRecoveryWebKitTests.swift)

在模拟器系统中拒绝 Aegis 定位后，选巴黎的网页仍为法语，调用定位收到错误码 1，没有得到坐标。完成后已将模拟器权限恢复至待询问。iOS 27 专属的按网站拒绝回调及 iPhone 真机上的授权和撤销仍待验收。

## 为什么 Pixel 385 的本站菜单没有指纹选项

Pixel 385 的全局入口是「Aegis 设置 → 隐私与防护 → 防护设置 → 指纹防护」。地址栏也可直接打开 `chrome://aegis/#privacy`。Pixel 的复选框实测已勾选。专用模拟器中，关闭并重新进入页面后仍显示关闭，恢复后显示开启。

在 Pixel 9 Pro Fold 的普通网页打开「网站控制 → 本站设置与权限」，页面列出城市、内容语言、时区、分享位置和重置权限。385 使用的 Android 补丁注册了默认开启的全局指纹防护，支持暂停站点保护。Android 的本站面板没有指纹专用设置，其浏览器服务也没有桌面版保存本站指纹模式的接口。[Android 基础防护](../../apps/browser/patches-android/0052-feat-aegis-harden-fingerprint-protection.patch) · [本站面板的现行实现](../../apps/browser/patches-android/0395-integrate-validated-site-settings.patch)

Mac 的盾牌列出「跟随全局、本站固定、每次启动随机、本站关闭」。Windows 共用这段界面，本轮没有 Windows 实机四档验证。iOS 有「严格指纹限制（实验）」和独立的指纹资源拦截；当前城市预设会停用页面的严格限制脚本。网站调用系统通行密钥登录是另一项能力。[桌面盾牌](../../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc) · [iOS 设置](../../apps/ios/AegisApp/BrowserSettings.swift) · [iOS 网页设置](../../apps/ios/BrowserKit/BrowserSession.swift)

### Pixel 的网页指纹登录能力

在同一部 Pixel 9 Pro Fold，用同一回环来源和测试页查询公开 WebAuthn 接口。Aegis 385 和 Chrome 158.0.8127.107 均提供 `PublicKeyCredential`。对于本机用户验证器可用性和通行密钥自动填充，Aegis 两项均返回 false，Chrome 两项均返回 true。本次只查询可用性，注册、签名和实际按指纹登录尚待单独验证。这项差异与防追踪复选框分别记录。

## 仍待移植或取证

上面的 Pixel 385 记录是移植前的基线。Android 后续版本的四档与通行密钥详见[Pixel 同机验收](android-site-fingerprint-passkeys-2026-12-10.zh-CN.md)。iOS 的桌面四档模式仍待移植。站点自定义 UA、子域继承，以及与站点格式无关的桌面功能也未列入本轮已完成项。

## 12 月 11 日的 Android 网站加速基线

Android 16 arm64 模拟器安装 Ver 10.0 (392)，APK 的 SHA-256 为 `3ce2a7122b6a4dc37e25408f3567f210f1ce2605c321c6705262e76b53be1c4e`。通过网站控制面板切换路由，9 个正常账户或未登录场景按预期直连或经过账户节点，覆盖手动选择、清除选择、智能规则和站点直连覆盖。测试端和节点共用公网出口，通过目标站响应与受控节点同次请求的连接和收发记录核实实际路径。

另测有剩余额度但节点目录为空的账户，命中规则的网站被阻断，其他网站仍可直连。节点目录返回 HTTP 503 后，恢复目录服务并在同一浏览器进程重新取得节点。上述记录对应提交 `941a5a23`。

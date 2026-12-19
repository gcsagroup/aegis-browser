# Android 用户脚本与四端差异复核

本文保留当时的验收结果。Mac 423 启动及 iOS 指纹、任务管理、PDF 批注的后续进展见[最新复验记录](local-parity-2026-12-14.zh-CN.md)。

> 本页保留 413 构建的历史记录。新增的文件查看等 11 项和后续实测见[跨会话复核](cross-session-parity-2026-12-14.zh-CN.md)。

2026 年 12 月 14 日核对了[四端清单](../platform-features.zh-CN.md)的 69 项记录，重点回查网站设置、脚本、阅读、代理和下载的源码与构建条件。清单含平台专属项，不能把所有「未移植」相加当作缺失功能数量。未逐项重跑四端原生验收。

## 需要对齐的功能

| 功能 | Mac 与 Windows | Android | iOS |
| --- | --- | --- | --- |
| UserJS | 共用桌面实现，Windows 本次未原生运行 | 新增独立管理页、原生执行和 AI 编写 | 已有 SwiftUI、WKWebView 及 AI 编写。注入、执行时机和隔离方式由 WebKit 提供 |
| 本站指纹和城市 | 四档，选城市时联动关闭本站指纹 | 与桌面同为四档 | 三档，选城市不联动。普通会话与另三端同为 14 个城市，页面与网络请求的语言覆盖范围不同 |
| User Agent | 支持自定义字符串 | 手机和桌面模式切换 | 手机和桌面模式切换 |
| 网站增强 | 按站保存，支持子域继承 | 提供复制、桌面版、阅读、深色等快捷工具，缺少完整规则编辑与子域继承 | 支持长按菜单、选择和子域规则，范围与桌面有差异 |
| Markdown | 专用阅读器 | 本地文件查看器可打开 .md 和 .markdown，缺专用阅读器的完整目录、外部图片授权和 AI 阅读操作 | 已有专用阅读，受 WebKit 与文件授权范围约束 |
| 本站代理 | 有各自的账号、节点与诊断实现 | 支持跟随、服务、直连及详情 | 有独立 AccessKit 路径。未将各端入口等同于 Mac 严格代理、预连接隔离和故障恢复 |
| 桌面同步与操作 | 已接入 Aegis Link 桌面资料同步、右键手势 | 未接入同一套桌面同步和手势 | 未接入同一套桌面同步和手势 |
| BT / 磁力链接 | 仅 Mac 启用客户端，Windows 未启用 | 未启用 | 未移植 |
| 安装第三方扩展 | 桌面支持 | 当前构建关闭 | 仅产品自带扩展，未提供通用安装 |
| 网络与 AI 工作流 | Chromium 实现 | Chromium 实现，工具集合仍需分端验收 | 无 V8 字节码检查、Chromium 网络层 CNAME 识别。页面操作、浏览器工具与后台工作流范围更小 |

优先补齐移动端的网站增强规则、UA 和 Android 专用 Markdown 阅读器。代理要按实际请求路径和失败场景逐端验收。指纹和网络层差异涉及内核能力，界面应只显示各端真实可用的选项。阅读翻译与 PDF 批注在原清单四端都标为部分实现，不能作为已经完全对齐的依据。

## 复核依据

- [桌面工具栏](../../apps/browser/overlay/chrome/browser/ui/views/toolbar/aegis_toolbar_button.cc)、[Android 面板](https://github.com/gcsagroup/aegis-browser/blob/1720631c466f318fbda1e4a3a657dab285d7e6f5/apps/browser/patches-android/0410-site-controls-tabs.patch)、[iOS 网站增强](../../apps/ios/AegisApp/WebsiteEnhancementsView.swift)及 [iOS 城市配置](../../apps/ios/BrowserKit/BrowserPreferences.swift)。
- [脚本补丁](https://github.com/gcsagroup/aegis-browser/blob/1720631c466f318fbda1e4a3a657dab285d7e6f5/apps/browser/patches-android/0411-android-userjs.patch)和[回归用例](../../apps/browser/tests/enhancements/android-userjs.test.mjs)直接比较桌面和 Android 的规则解析、脚本存储和运行时。支持与 Mac 相同的五项 GM 接口，不承诺兼容任意第三方脚本管理器的全部 API。
- [桌面构建条件](../../apps/browser/overlay/chrome/browser/aegis/BUILD.gn)只在 `is_mac` 时纳入 `aegis_torrent_client.cc`。[状态返回逻辑](../../apps/browser/overlay/chrome/browser/ui/webui/aegis/aegis_ui_handler.cc)对其他平台返回 `torrentSupported = false`。Android 补丁回放后的同名构建文件也仅在 Mac 编入客户端。
- 根据[本次 Android 参数](../../apps/browser/args/aegis-android.gn)生成的 `gen/extensions/buildflags/buildflags.h` 中，`ENABLE_EXTENSIONS`、`ENABLE_EXTENSIONS_CORE`、`ENABLE_DESKTOP_ANDROID_EXTENSIONS` 均为 0。[文件路由](https://github.com/gcsagroup/aegis-browser/blob/1720631c466f318fbda1e4a3a657dab285d7e6f5/apps/browser/patches-android/0403-finish-file-routing-399.patch)已覆盖 Markdown。

## Android 运行证据与限制

在 Android 16 API 36 ARM64 模拟器上，从 10.2 (410) 覆盖升级，使用本机合成网页、系统文件选择器与本机 oMLX 服务。下列操作分别在对应版本上完成，未用模拟回复充当真实模型结果。

- 10.3 (411) 通过直接入口使用 Qwen 3.5 9B 生成草稿并试运行，脚本改变了网页，但文字与需求有偏差。此版底栏缺少按钮，后续已修正。
- 10.3 (412) 从盾牌自动选中源标签。9B 生成过不支持的权限、缺失元数据和未声明的 GM 调用，校验或试运行拒绝后未自动授权。保留出错的源码，改用 Qwen 3.6 35B 修复。试运行成功，确认启用后访问同站第二个网址，标题由 Original 变为 Aegis AI OK。导出文件与模型返回内容逐字节一致。回退为草稿后重载页面保持 Original。
- 412 从系统文件选择器导入测试脚本。试运行计数为 1，授权后第一次访问计数仍为 1，再刷新为 2。无痕标签访问相同站点的另一条匹配路径只收到 Original。脚本菜单、按站暂停和恢复分别得到 Menu OK、Original 和计数 3。切换应用语言并重新打开后计数为 4。全停重载后页面恢复 Original。
- 412 发生过模拟器 Skia Vulkan 图形进程异常及触摸序列断言，管理页一度崩溃，重载后可继续操作。尚不能据此确定真机表现。未重跑 Mac、Windows、iOS 原生验收，未在 Android 真机或外部模型服务验收，未发布。
- 10.3 (413) 复验了两个入口、查看页面结构、向本机 Qwen 3.6 35B 发起生成、试运行、确认启用和重新加载。试运行与重载后标题均为 Aegis OK。全停后恢复 Original，重载提示未再被旧文档连接错误覆盖。设置入口等待手动选页，盾牌入口选中来源标签。模拟器原有 37 个标签保留，模型及应用语言已复原。

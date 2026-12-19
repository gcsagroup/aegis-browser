# 站点请求、前台检查与文档查看复验

本文保留当时的验收结果。Mac 423 启动及 iOS 指纹、任务管理、PDF 批注的后续进展见[最新复验记录](local-parity-2026-12-14.zh-CN.md)。

2026 年 12 月 14 日，接续[跨会话复核](cross-session-parity-2026-12-14.zh-CN.md)。本次复查的是原先分开实现的网页语言、脚本请求、检查任务及阅读器控件。其它项目仍按[四端清单](../platform-features.zh-CN.md)跟踪。

## 站点语言与 User Agent

测试站选巴黎，设置标识 AegisQA421。对照站未设置例外。在同一 Android 16 模拟器记录本机 HTTP 请求，版本升级保留应用数据。先检查脚本实际下载，再检查脚本运行时读数。

| 观察面 | 420 | 421 |
| --- | --- | --- |
| 主文档、页面 fetch | fr-FR、自定义标识 | fr-FR、自定义标识 |
| 页面、专用和共享 Worker 内部读数 | fr-FR、Europe/Paris、自定义标识 | 相同 |
| 专用、共享、Service Worker 脚本下载 | en-US,en;q=0.9、设备标识 | fr-FR、自定义标识 |
| 专用 Worker 同源跳转后的脚本 | en-US,en;q=0.9、设备标识 | fr-FR、自定义标识 |
| 主文档跨站后在对照页加载上述脚本 | 未对比 | 恢复默认 |

改动在[桌面 0729](https://github.com/gcsagroup/aegis-browser/blob/1720631c466f318fbda1e4a3a657dab285d7e6f5/apps/browser/patches/0729-worker-site-headers.patch)和[Android 0413](https://github.com/gcsagroup/aegis-browser/blob/1720631c466f318fbda1e4a3a657dab285d7e6f5/apps/browser/patches-android/0413-worker-site-headers.patch)。按脚本自身地址取值。脚本跨源重定向会清除前站标识并按新目标重新选择。浏览器可能直接拒绝跨源 Worker，实测完成的是同源脚本跳转及主文档跨站后重新加载，不能推断任意跨源脚本都能运行。也未将初始脚本请求测试扩大为所有 Worker 内发起的网络访问。

[复验工具](../../apps/browser/scripts/verify-worker-site-headers.py)只使用模拟器、本机临时端口和 .localhost 测试站。先在测试域名选择与设备不同的语言和标识，保持对照域 aegis-control.localhost 未设置例外。执行后关闭测试标签并恢复本站设置。

```sh
python3 apps/browser/scripts/verify-worker-site-headers.py --device emulator-5582 --site region419.localhost --language fr-FR --user-agent AegisQA421
```

## iOS 网页更新检查

在网页助手的浏览器操作中打开“检查当前网页更新”。选择正文变化、降价、到货或链接状态，确认开始后可立即检查。停止、切换标签、切换配置、退出面板或转入后台均会停止检查。只保留本次比较所需的值，未新增外部服务调用。

- 降价只在同币种、金额下降时触发。遇到多种价格或币种、无可靠金额、正文截断时停止并提示核对。
- 到货要求由缺货变为有货。否定语句、预售信息和冲突状态单独处理。测试以实际 WKWebView 打开的本地商品页面做两次比较，模拟降价和到货。
- 链接状态记录主文档 HTTP 状态码。由正常响应变为 4xx 或 5xx 时提示失效。网络失败沿用读取失败提示。状态转换做了逻辑测试，模拟器主文档实测为 HTTP 200。
- 重载仍使用浏览器已有保护，不自动重交表单。正文、价格和库存检查沿用敏感表单拒读。测试覆盖停止、手动提前检查、原页面变化及不同币种。

相关代码见[前台检查](../../apps/ios/BrowserKit/ForegroundPageWatch.swift)和[界面](../../apps/ios/AegisApp/BrowserOperationsView.swift)。

## 文件阅读器

[桌面 0730](https://github.com/gcsagroup/aegis-browser/blob/1720631c466f318fbda1e4a3a657dab285d7e6f5/apps/browser/patches/0730-file-viewer-language.patch)、[Android 0414](https://github.com/gcsagroup/aegis-browser/blob/1720631c466f318fbda1e4a3a657dab285d7e6f5/apps/browser/patches-android/0414-file-viewer-language.patch)与 [iOS](../../apps/ios/AegisApp/FilePreviewView.swift)使用同一份阅读器。语言取应用界面偏好，与网页按站点语言分开。提供简中、繁中及英文控件，其它界面语言回退到英文。只翻译预设标签和提示，保留文件名、正文、工作表名称及单元格原文。

## 成品与测试

- Android 10.4 (423) 已核对签名、34 份包内资源和升级安装后的哈希。APK 的 SHA-256 为 `8d22a6dd8d7061b337c66de84fc8b7166a28fc35ed17b6df31b04068efea299a`。421、423 均通过上述请求复验。423 在 Android 16 模拟器通过九步跨站存储隔离测试。已恢复测试站设置，关闭临时标签，保留原有 37 个标签页。
- Android 423 从系统文件入口打开本地 Word、Excel、TXT、Markdown、双页 PDF 和损坏的 DOCX。已逐张核对正文、表格前导零、切换第二张表、中文文本和英文错误提示。PDF 使用独立的原生查看界面。
- iOS 1.8 (211) 在 iPhone、iPad 模拟器各通过 31 项单元与集成测试、9 项界面测试。实际从网页助手进入检查面板，开始、立即检查至两次、停止。两种尺寸均核对 Word 中文正文与查找按钮。iOS 原生应用的 14 种语言、1,445 条目录项通过检查。日志仍有 209 已出现的 SwiftUI 视图刷新期间发布状态变化警告，尚未解决。
- 仓库合同、四端清单的 6 项测试、快速检查与 Android 专项检查通过，含 117 项增强和阅读测试、45 项 Android 检查、18 项 Android 测试以及打包保护检查。

## 边界和仍待完成的部分

- 当前 WKWebView 的[脚本注入范围](https://developer.apple.com/documentation/webkit/wkuserscript/isformainframeonly)是网页框架。iOS 主文档语言和网页读数已验证，不能保证所有 Worker 与子请求跟随。Apple [后台调度](https://developer.apple.com/documentation/backgroundtasks/bgtaskrequest/earliestbegindate)也不保证指定时刻准时运行。
- 前台检查不能替代完整的持久化任务中心。批量任务、暂停恢复、系统通知和离开面板后继续检查仍未补齐。提取价格与库存依赖可见文本，不能识别所有商品页面。
- 本轮未完成代理严格隔离、移动资料同步、BT、通行密钥、DRM、PDF 批注等其它差距。授权、签名和真机测试条件单独核验，不能笼统列为平台禁止。
- Mac 工具链已对 4 个涉及请求头的 C++ 实现单元执行语法检查。桌面资源执行补丁回放。未构建本轮 Mac 和 Windows 整包，未使用真实手机或外部商城验收。未合入 159 候选分支，未发布。

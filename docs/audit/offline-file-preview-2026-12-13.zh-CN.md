# 离线文件预览定向验证

2026 年 12 月 13 日，Chromium 159 候选整合主线 #380。候选的 iOS 目录与主线提交 `60459a15a735360d2a5cbdab3cc6164c405da3b2` 一致，目录树为 `e0f93d46f3e328add25f1fd828ff7b4610a794ac`。

## iPhone 17 模拟器

在 iOS 26.5、arm64、Debug 配置下串行运行 Aegis 的 XCTest。共通过 8 项，失败和跳过均为 0。

- `AegisTests/FilePreviewTests` 的 4 项测试覆盖中文 Word 表格与 Excel 内容渲染、已下载 RTF 的系统预览、超限文件拒绝和共享文件的一次性领取与过期处理。
- `AegisUITests/FilePreviewUITests` 的 2 项测试验证外部文本文件在浏览器内显示、可选择其他应用，以及从菜单唤起系统文件选择器。
- `AegisUITests/WebsiteEnhancementUITests` 复查 `testSettingsColumnsAdaptToTextSize` 和 `testPairedSettingsLinksOpenTheirOwnDestinations`。

## Chromium 平台范围

桌面和 Android 完整补丁重放后，共用查看器的 14 个文件逐一相同。使用 `node --test apps/browser/tests/enhancements/file-viewer.test.mjs` 复核解析与异常输入。另在本机 Chrome 158 中用本地服务器和断网文件两种方式验证 Word、Excel 和 Markdown，检查文档不发起外部请求。

iOS 使用独立的 WebKit 路径。本轮结果仅覆盖上述模拟器和组件测试。Chromium 159 的三端候选安装、真实设备与正式发行仍待验证。

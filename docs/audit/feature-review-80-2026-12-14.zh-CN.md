# 四端 80 项功能复评

2026 年 12 月 14 日，按当前工作区和现有成品分开核对。查看[编号 1 至 80 的明细、实现位置与历史记录](../platform-features.zh-CN.md)。保留全部功能 ID，覆盖 54 个发布合同条目和 26 个补充条目。

## 结论

原清单 320 个平台状态中有 51 个调整，涉及 23 项功能。其中 28 个改为不适用，10 个从未移植改为部分实现，8 个确认已有源码路径，4 个从源码接入改为部分实现，1 个从部分实现改为未移植。状态变化反映核对结果，本次没有修改浏览器功能或更新安装包。

按功能逐行统计，先排除至少一端不适用的 12 行。余下 68 行按下表顺序归类，每行只计一次。

| 判定条件 | 项数 | 解释 |
| --- | ---: | --- |
| 至少一端未移植 | 11 | 其中含默认关闭的字节码检查、内部选项及同步的两个口径 |
| 其余行中至少一端部分实现 | 37 | 含版本差异、入口受限、行为差异和需要逐端验证的功能 |
| 剩余行中有系统提供的能力 | 6 | 依赖系统或凭据提供方，不能从接口存在推断可用 |
| 四端都有实现或合同依据 | 14 | 第 8、9、27、29、30、32、36、39、47、53、70、71、78、79 项 |

第 58、68、70、71 项在四端都有历史记录。第 58、68 项是语言及区域设置的部分操作，第 70、71 项只有 Windows 组件记录。**没有任何一项有同一轮、同一场景的四端完整通过证据。** 已登记的运行记录有 72 格，分布在 Mac 8 格、Windows 4 格、Android 17 格和 iOS 43 格，不能用作完成率。

## 为什么 Mac 423 不能单独作为基准

重新验证 Mac 本地试用包签名及版本，Chromium 为 158.0.8127.89，主线固定版本为 158.0.8127.108。实际读取包内资源，核对到下面四处差异。和[此前启动记录](local-parity-2026-12-14.zh-CN.md)一样，14 个离线文件查看资源均与当前文件一致。该结论只覆盖文件查看器。

| 项目 | 423 包内实际内容 | 工作区实现 |
| --- | --- | --- |
| 25、41 同步 | 资源 24489 解压后 2,474 字节，保留旧书签处理，未包含新的书签树和历史集合分支 | [同步脚本](../../apps/browser/overlay/chrome/browser/resources/aegis/account_sync.js)为 7,940 字节，含旧书签迁移、历史等八类同步的处理 |
| 45 UserJS | 24493 独立管理页使用启用或停用按钮，有试运行和授权流程 | [新版管理器](../../apps/browser/overlay/chrome/browser/resources/aegis/enhancements.js)随设置页挂载，新增开关和离开页面时的中止检查 |
| 46 Markdown | 24513 未包含新版右键入口的文档标识复核 | [新版阅读器](../../apps/browser/overlay/chrome/browser/resources/aegis/markdown.js)在收到文档标识时检查来源是否已跳转 |
| 66 下载入口 | 22387 仍为指向 /aegisDownloads 的普通链接，无新版点击处理方法 | [下载设置](../../apps/browser/overlay/chrome/browser/resources/settings/downloads_page/downloads_page.ts)走内部路由。旧构建缓存无法通过新版事件断言，当前工作区预处理后通过 |

核对用的 resources.pak 的 SHA-256 为 `4a90f58dfab6b31abea74d037665c1cab840b8c8abb8d3b136155d8381c2fdde`。本次只检查了选定脚本和文件资源，没有推断其他代码与源码完全一致。

## 仍有端未移植的 11 项

| 编号 | 涉及平台 | 结论 |
| --- | --- | --- |
| 6、10 | iOS | 未接入 V8 字节码和 Chromium DNS 别名检查。第 6 项在 Chromium 端也默认关闭。当前 WebKit 架构有差异，不能据此认定所有替代方法都不可行。 |
| 25、41 | Android、iOS | 同一同步体系的两种口径。桌面有账号和资料同步，手机未加入同一服务。代理账号登录不能证明资料同步。 |
| 35 | Windows、Android、iOS | BT 与磁力下载客户端只在 Mac 构建中编入。 |
| 38 | Android | 423 可翻页，界面有编辑图标。未找到把指定页文字送入阅读资料库的路径。桌面提取依赖 ENABLE_PDF，Android 当前构建未启用该路径。 |
| 40 | Android、iOS | Android 当前配置未启用通用扩展，iOS 随包扩展不能证明可安装第三方扩展。 |
| 48、63 | Windows、Android、iOS | Mac 专用的 P01 双跳传输和严格站点代理仍有差距。本站有可选节点也不能证明预连接、故障关闭和恢复均隔离。 |
| 51 | Android | 未找到与桌面一致的本地核心日志归档、确认分享及清理流程。Windows 和 iOS 有对应路径，已列部分实现。 |
| 56 | Windows | 未找到同等内部测试节点编辑入口。这是内部构建功能，不应为了数量一致向普通用户开放。 |

## 容易高估或低估的功能

- **代理和隐私**。第 49、50 项 Windows 与 Android 都有账户和路由实现，Android 有自动模式阻断后转手动的恢复入口。iOS 有独立代理会话、自动恢复和诊断导出。其[诊断界面](../../apps/ios/AegisApp/BrowserSettings.swift)提示日志可能包含私密会话的目标，仍须按第 80 项核对。本次没有采集用户日志。
- **AI 工作流**。[Android 0233](../../apps/browser/patches-android/0233-android-workspace-scope-091.patch)允许保存和恢复工作区，排除窗口类工具。[iOS 任务中心](../../apps/ios/AegisApp/AgentCenterView.swift)的模板列表只展示浏览器管家。[类型声明](../../apps/ios/AgentKit/AgentWorkflows.swift)中的另外三类没有据此算作可点选。第 39、77 项的检查任务也没有拿来证明第 19 项。
- **用户脚本**。[Android 412、413](android-userjs-parity-2026-12-14.zh-CN.md)有本机真实模型编写、试运行、启用、重载和恢复的记录。423 的资源检查没有重跑模型。iOS 216 的界面用例手动填入脚本，验证试运行、启用和停用恢复。Windows 缺当前整包验证。
- **指纹与登录**。四端有站点指纹模式入口。Android 旧版有 [Pixel 四档实测](android-site-fingerprint-passkeys-2026-12-10.zh-CN.md)，iOS 216 有选择框和部分读数测试。网站防指纹与通行密钥登录属于不同能力。Pixel 注册、自动填充和服务端验签仍缺完整成功记录。DRM 还需授权与对应设备验证。
- **资料与阅读**。第 36、37 项共用的 [Chromium 阅读工作区](../../apps/browser/overlay/chrome/browser/ui/webui/aegis_agent/reading_workspace.cc)已有加密保存、批注与翻译逻辑。Mac 构建启用了 PDF，Windows 还需用成品确认。只验证翻页或 Office 文本显示，不计作 PDF 文字层批注通过。

## 复验依据与范围

- Mac 401 曾实测文件选择、下载、拖放和离线阅读。407 至 409 实测洛杉矶对应 en-US 和 America/Los_Angeles、指纹选择与重启恢复。409 进入 AI 脚本草稿时未连接模型。
- Windows 的[语言记录](site-settings-ports-2026-12-10.zh-CN.md)覆盖三个测试站。文件分流独立程序记录为 17 例通过，使用 158 接口和部分 155 基础库。共享查看器在 Edge 158 对 7 份文件的 8 项断言通过。未使用 Windows Aegis 新版整包验收。
- 重新从 Android 模拟器读取已安装包版本及 SHA-256，与[423 构建记录](worker-watch-viewer-2026-12-14.zh-CN.md)和本地 APK 相符。校验 34 个资源，复看工作表前导零与双页 PDF 截图。没有把早期 Pixel 组件测试算成 423 真机验收。
- 重新读取 iPhone、iPad 的原生测试报告。216 分别通过 113、110 项，218 各通过 17 项，219 各通过 5 项，220 各通过 1 项。复看四档选择和第二页批注保存截图。各批次用例有重叠，220 仅覆盖 PDF 回归。
- 第 27 至 30、40、42 项还核对了本地 Chromium 158.0.8127.89 基线。桌面入口包括 search_engines_handler.cc、on_startup_handler.cc、site_settings_handler.cc、all_sites.ts、extensions/browser/crx_installer.cc 和 languages_handler.cc。Android 入口包括 MainSettings.java、HomepageSettings.java、SearchEngineSettings.java、AllSiteSettings.java、HistoryManager.java 和 BookmarkManagerMediator.java。基线检查不证明各端成品都开放了相同选项。
- 本次重跑 276 项仓库和浏览器脚本测试。另对当前工作区的下载设置预处理后测试 28 次事件分派、15 次写入和 3 次读取。仓库合同、三语对照及差异检查均通过。未在本次复评中进行外部模型调用、登录、付款、重新安装或四端全量交互验收。

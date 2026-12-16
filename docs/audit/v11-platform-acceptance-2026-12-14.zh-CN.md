# Aegis 11.0 四端验收记录

2026 年 12 月 14 日。以 macOS 为功能基准，按[四端功能目录](../platform-features.zh-CN.md)的 80 个固定编号逐项登记。同一编号跨平台有不同状态。未取得 Windows 本版安装包，四端整体验收未完成。

[本轮计数](#本轮计数) · [macOS](#macos) · [Windows](#windows) · [Android](#android) · [iOS](#ios)

## 如何看结果

- 源码列记录实现范围。功能目录中的“源码接入”包括仓库合同依据，不能据此确认用户能操作。
- 构建号记录本次证据对应的包。仅有共享组件测试时不填整包版本。对旧构建的结论不自动沿用到新包。
- 实际操作列区分本机浏览器、模拟器界面、模拟器组件和静态检查。Windows 的共享组件在 Mac 上测试。
- “局部通过”只覆盖最后一列写明的场景。正常流程、异常、重启、私密窗口和升级兼容仍需逐项验证。“待验”表示本轮没有足够的运行证据。“缺实现”单独列出。
- 对齐列以 macOS 为基准。只有四端完成适用场景且结果一致时才计作完全对齐。没有把多次测试同一功能或同一案例在两台模拟器运行折算为功能完成数。

## 实现差距和替代方案

| 范围 | 当前边界 | 处理建议 |
| --- | --- | --- |
| 6、10 | iOS WebKit 没有接入 Chromium 的 V8 字节码钩子与 DNS 解析链。两项仍记缺失 | 保留已接入的 WebKit 规则及恶意网址检查，单独验证替代检测能覆盖的样本 |
| 25、41 | 桌面有八类，Android 有五类，其中隐私设置仅同步“请勿跟踪”，iOS 支持三类。阅读只追加经筛选的链接，不上传正文 | 按平台逐项定义可安全接收的本地对象，补齐八类的授权、冲突、撤销与迁移 |
| 35 | Windows、Android、iOS 均未移植 BT。Mac 的下载服务依赖 libtorrent 和 macOS 沙箱，构建依赖 Homebrew Boost | 优先验证各端独立服务、文件权限、暂停恢复和后台任务。现有普通下载与镜像保持可用 |
| 38、70、71 | Android 指定页 PDF 文字操作依赖 Android 15 及以上和可读文字层。离线文档格式、系统交接与 PDF 图像识别分别验收 | 旧系统保留预览，对扫描件明确提示需识别。补拖放、系统打开及取消恢复 |
| 40 | Android 构建未启用第三方扩展，iOS 只有项目自带的扩展能力 | 保留 UserJS，另外验证移动扩展的签名、安装授权、权限撤销及隔离 |
| 48 | Mac、Windows、Android 有传输组件。浏览器端未接入完整 P01 双跳调度，iOS 缺此组件 | 单独验证两段链路、每站连接归属、失效拒绝和回收，再启用浏览器入口 |
| 49、50、51、63、80 | Windows 严格固定代理按构建资格开放。Android 阻止受保护请求预连接直出。iOS 管理网页会话和下载授权，共享诊断去掉目标与中继地址，仍保留事件和时间 | 用可控节点核实出口、撤销和断线。Android 验证非空日志分享。iOS 验证按窗口的事件隔离 |
| 56 | Windows 缺内部测试节点编辑、保存及激活流程。Android 仅显示只读状态。Mac 内测版可保存，激活仅限调试版 | 在具备内部资格的 Windows 测试构建补齐并验证，继续隔离普通发布包 |
| 73、74、75 | 缺真实 DRM 许可与播放、真机通行密钥注册、登录、自动填充及服务端验签 | 使用有授权的媒体、签名应用、Pixel 与 iPhone。Pixel 保留同机 Chrome 对照 |
| 76、77 | iOS 可在应用内添加、管理、重新打开网页应用。前台任务在后台或切到私密时暂停。Android 未确认独立 WebAPK | 单独验收主屏安装、冷启动和系统通知。不把前台监控算作后台保证 |
| 13–19、45、53、78、79 | 使用受控模型接口和本机资料。未完成外部提供商全流程或真实图片上传 | 在专用授权账号上复核发送前确认、取消、脚本撤权和各供应商协议 |

## 构建环境与权限

- 桌面固定 Chromium 158.0.8127.108。Android 采用项目指定 158.0.8127.107。iOS 使用 WebKit。产品大版本为 11.0，各平台独立递增构建号。
- Windows 只读检查发现可用的 C 盘余量 64.28 GiB。项目[冷构建容量要求](../../apps/browser/scripts/ci/windows_hosted.py)为 300 GiB，尚差约 236 GiB。没有清盘或改动旧的 Windows 工作区。在 Mac 上检查了十个 Windows x64 条件编译单元与中转脚本，未用 Windows SDK 完成本版原生编译、安装、截图和卸载测试。
- 设备与账号缺口单列。物理设备、正式签名、真实订阅、许可和生产门户未参与本次验收。iOS 发布归档需配置正式门户，调试使用本机合成门户。没有上传、签发发行版或修改用户的日用资料。
- 官网固定版本的 GeoSite 数据未取得，未用校验值不匹配的其他版本代替。iOS 27 专用定位回调在当前 26.5 运行时不能验证。

## 和第一次复评相比

在 80 个编号中，有 12 个含平台专属或不适用的能力。按[第一次复评](feature-review-80-2026-12-14.zh-CN.md)的相同顺序，对其余 68 项分组。每行只计一次。

| 源码范围 | 前一次 | 本轮 |
| --- | ---: | ---: |
| 至少一端未移植 | 11 | 6 |
| 其余项目中至少一端部分实现 | 37 | 42 |
| 其余项目中依赖系统能力 | 6 | 6 |
| 四端都有实现或合同依据 | 14 | 14 |

五项从缺失变为部分实现。第 25、41 项是同一套账号和加密同步的两个统计口径，另三项为第 38 项 Android 指定页 PDF 批注、第 51 项核心诊断、第 63 项严格站点代理。第 48 项在 Windows 和 Android 增加组件覆盖，iOS 仍缺实现，仍计入六项。当下有 9 个平台位置没有相应实现。四端在同一轮完整验收通过的编号仍为 0。

## 本轮计数

| 平台 | 局部通过 | 有失败 | 待验 | 缺实现 | 不适用 |
| --- | ---: | ---: | ---: | ---: | ---: |
| macOS | 64 | 0 | 11 | 0 | 5 |
| Windows | 1 | 0 | 74 | 2 | 3 |
| Android | 35 | 0 | 34 | 2 | 9 |
| iOS | 56 | 1 | 7 | 5 | 11 |

## 主要交付与复测范围

### macOS

- 11.0（427）基于 Chromium 158.0.8127.108。补丁和源码检查覆盖 1,160 个覆盖文件，另核对 32 个包内资源。构建链会核对内核、产品版本和资源内容。原先运行中的 10.4（423）保留在原位，新版使用独立验收资料和本机临时签名。
- 16 个原生测试程序全部通过，合计 970 次用例执行。多个程序共享测试类，按执行次数报告。426 的两项账号测试在创建设置页时缺少搜索服务而崩溃，427 改用受控配置后，两项均保留跳转与账户页面归属断言并通过。正常设置页另用真实浏览器验证。
- 在应用内打开账号、网站增强、UserJS、阅读、AI、识字、隐私、工具、手势等页面，验证下载增强跳转和返回。盾牌使用隐私保护、本站代理、网站增强三个页签，底部保留 AI 助手、UserJS 和本站设置。位置和 User Agent 可进入选择器，未实测所有请求和权限分支。额外的 11 个界面检查仅按控件实际显示计入。首次脚本猜用了不同的页面名称和“保存”按钮，后来用原生控件树核对了实际标题与选择器。
- 426 以手写脚本验证试运行拒绝、网页内容变化、刷新还原、单独授权、修改撤权和回退。427 验证七种离线文件的渲染结果和 PDF 两页缩略图。未使用外部模型生成脚本。
- 427 的地区语言、电池、跨站存储、调试授权和下载运行检查通过。本机并行下载与单连接的速度比为 1.856，不能推断公网速度。指纹 338/338、挖矿观察 71/71、字节码观察 23/23 运行断言通过，但三份报告的发布资格均为否。退出码 1 已保留，未把观察模式当成正式启用。

### Android

- 11.0（428）基于 Chromium 158.0.8127.107。校验完整补丁树和 38 个包内资源。API 36 专用模拟器由 423 逐版同签升级，安装后回读 APK 摘要一致。428 的 P01 组件测试通过 15 项。
- 360dp 屏宽下，在线地址展示由 144 像素增至 300，离线由 60 增至 119，编辑时为 864。离线长域名仍可能只见尾部，点按可展开。窄屏保留用户明确选择的工具，旧版自动建议和旧版手动选择若共用同一存储值，可能需重新选择一次。
- 验证末级后退关闭当前标签、指纹四档选择、地区语言与自定义 UA、定位取消和恢复。425 用 15 条请求覆盖主文档、Worker、重定向与跨站恢复。428 对照两个站点，默认保护拒绝电池读取，已有例外的站点可读。
- 424 检查八种离线格式、损坏文件提示和 PDF 指定页批注，425 升级后回读笔记与高亮。426 验证脚本实际执行、空诊断预览和清理。428 复核三类文档、AI 任务和脚本入口。补查设置时误触合成资料的两个跟踪开关，已经恢复并核对截图。临时端口映射和无窗口模拟器已关闭。

### 跨端账号和隐私

- 在隔离的本机门户使用两个合成账号。Android 按勾选项上传书签、历史和阅读链接，iPhone 427 和 Mac 426 在原生列表读回。iPhone 退出重启后资料仍在，未重复回写。Android 另验冲突拒写、延时确认和单项同步请勿跟踪。
- Mac 426 回传历史与一张虚构普通地址，Android 428 只导入选中的历史，地址预览隐藏姓名和门牌。退出和冷启动后只保存一条，再次比较没有新增。同网址已有不同标题的情况没有构造独立的端到端冲突案例。Mac 427 收紧了历史标题和重定向链处理，跨端联测使用的 Mac 包仍为 426。
- iOS 共享诊断不再显示访问目标或中继地址。临时 iPhone 16 模拟器另通过 7 项受保护下载和 1 项定位拒绝测试，11 次目标请求由本机 Xray 转发，目标端未收到代理凭据。临时证书和测试设备已回收。没有验证正式服务。

### iOS 与 iPadOS

使用 iPhone 17 和 11 英寸 iPad Air（M4）模拟器。运行时为 iOS 26.5。427 做大范围检查，之后在同一功能版本中集中修复并复测。以下计数按测试类和用例名去重，保留最近一次实际运行的结果。跳过不覆盖之前的实测结果。额外临时设备另计。

| 设备 | 累计通过的组件用例 | 累计通过的界面用例 | 本次最终包通过的组件用例 | 本次最终包通过的界面用例 |
| --- | ---: | ---: | ---: | ---: |
| iPhone | 906 | 59 | 91 | 7 |
| iPad | 906 | 60 | 91 | 7 |

- 本轮最终模拟器构建号为 433。用例数不等于功能数，跨构建累计数据也不能视作最终包全量通过。两台主模拟器各有 15 个累计未跑通前置条件的组件用例。其中 8 个场景在临时 iPhone 16 补测通过。其余 7 个需要 iOS 27 的两个定位场景、固定规则文件、授权共享账号及三个需要外部网络或内测资格的场景。
- 两台模拟器在 431 各通过 4 项本地 HTTPS 规则下载测试，包括断点续传、分块、慢速传输和不可信连接。规则下载测试使用指定测试内容，不能替代正式规则数据。
- 432 两台模拟器复核私密 UserJS 草稿与试运行授权、PDF 第二页批注、地区语言重启恢复和站点 UA 还原。只对受控页面及测试资料计入运行证据。
- 早期版本在控制器接入后就显示自带扩展已加载。WebKit 实际出现过后台失败，431 等待后台回调时卡住。432 起使用相同脚本的非持久化后台页面，最多等待 10 秒，失败时撤下扩展。普通和私密上下文的后台、禁用、重载和撤权分别验证。依据见 [Apple 的 Safari 扩展后台说明](https://developer.apple.com/documentation/safariservices/optimizing-your-web-extension-for-safari)和[后台加载接口](https://developer.apple.com/documentation/webkit/wkwebextensioncontext/loadbackgroundcontent%28completionhandler%3A%29)。结果只适用于应用自带扩展，未验证系统 Safari 扩展或第三方安装。
- 第 31 项仍有可复现的失败。iPad 433 在阅读或 Markdown 弹窗中不会误关底层标签，退出后同一窗口能用 ⌘T 新建、⌘W 关闭并回到原文档。仅运行快捷键和全屏用例，第一轮 ⌘T、⌘W、⌘L、⌘F 全部通过，重启应用后的第二轮首个 ⌘T 仍只有 1 个标签，和组合测试相同。去掉阅读器场景、另给应用 6 秒准备时间也能复现。失败时系统记录没有匹配到新建标签命令。现有证据无法判断是测试工具、系统还是应用注册时序导致，需在带键盘的真机上复核。原断言和失败记录均保留。

### 统一检查

- 构建资源、内核和版本保护、平台补丁、打包、账号与发布流程分组检查。并发测试一度在 Python 样例创建临时数据库之前超时，已复用普通样例的测试时限，保留超时、创建标记与临时目录清理的断言。产品超时策略未改。
- 最终 20 组检查全部通过。包含脚本测试 300 项、资源校验测试 8 项、发布工具测试 50 项共 361 条断言。发布工具只做本机自动化验证。

### 还需要的外部条件

1. Windows 原生包需要足够空间的构建机或可用的同版构建缓存。当前没有对现有 Windows 目录做清理、迁移或覆盖。
2. Pixel 与 iPhone 真机、绑定应用标识的签名和测试站点用于通行密钥等场景。DRM 需要有播放许可的测试内容。
3. 线上同步、节点额度和 AI 调用需要专用验收账号、测试门户与可用服务。没有要求把个人密码或密钥写入项目。
4. BT 后端、第三方扩展、P01 浏览器接入、移动同步的剩余类别与 Windows 内部节点编辑属于待开发范围，仅提供设备或权限不会消除这些差距。

## macOS

| 编号 | 功能 | 源码 | 构建号 | 实际操作 | 验收 | 对齐 | 本轮依据或缺口 |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | [总开关与设置持久化](../platform-features.zh-CN.md#item-kAegisEnabled) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 隐私设置页 |
| 2 | [跟踪器拦截](../platform-features.zh-CN.md#item-kAegisTrackerBlocking) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 跟踪子资源拦截、主文档放行及暂停规则 |
| 3 | [钓鱼警告页](../platform-features.zh-CN.md#item-kAegisPhishInterstitial) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 钓鱼判定、主机与警告页组件 |
| 4 | [指纹防护](../platform-features.zh-CN.md#item-kAegisFingerprintGuard) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 指纹检查运行断言 338/338，不具备发布资格 |
| 5 | [挖矿防护](../platform-features.zh-CN.md#item-kAegisMinerGuard) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 挖矿观察模式运行断言 71/71，不具备发布资格 |
| 6 | [字节码检查](../platform-features.zh-CN.md#item-kAegisBytecodeShadow) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 字节码观察模式运行断言 23/23，不具备发布资格 |
| 7 | [过滤列表更新](../platform-features.zh-CN.md#item-kAegisFilterListUpdater) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 列表校验、请求策略和更新响应头 |
| 8 | [链接清理](../platform-features.zh-CN.md#item-kAegisLinkSanitize) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 查询参数、来源和重定向清理 |
| 9 | [Cookie清理](../platform-features.zh-CN.md#item-kAegisCookieJanitor) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | Cookie 分类及必要登录项保留，未实测清理流程 |
| 10 | [CNAME识别](../platform-features.zh-CN.md#item-kAegisCnameUncloak) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | CNAME 别名判断与分区缓存隔离 |
| 11 | [跳转跟踪防护](../platform-features.zh-CN.md#item-kAegisBounceTracking) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 12 | [策略执行](../platform-features.zh-CN.md#item-kAegisPolicyWorker) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 执行全局策略及站点暂停的边界 |
| 13 | [隐私AI](../platform-features.zh-CN.md#item-kAegisPrivacyAi) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | AI 设置入口 |
| 14 | [AI权限控制](../platform-features.zh-CN.md#item-kAegisAiControl) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 助手任务、授权和模型请求策略 |
| 15 | [浏览器Agent及隐私资料隔离](../platform-features.zh-CN.md#item-kAegisAgent) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 浏览器任务与授权组件，未连真实模型 |
| 16 | [Agent页面操作](../platform-features.zh-CN.md#item-kAegisAgentPageActions) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 浏览器任务与授权组件，未连真实模型 |
| 17 | [Agent浏览器工具](../platform-features.zh-CN.md#item-kAegisAgentBrowserTools) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 浏览器任务与授权组件，未连真实模型 |
| 18 | [WebMCP实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentWebMcp) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 19 | [Agent工作流](../platform-features.zh-CN.md#item-kAegisAgentWorkflows) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 浏览器任务与授权组件，未连真实模型 |
| 20 | [交易实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentTransactionPilot) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 21 | [网络访问规则和权限](../platform-features.zh-CN.md#item-aegis-access) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 按主机和页面归属匹配访问范围 |
| 22 | [旧资料、隐私模式和重启兼容](../platform-features.zh-CN.md#item-profile-compatibility) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 迁移旧模型设置，未覆盖全量旧资料升级及重启 |
| 23 | [已有更新入口、摘要校验和失败恢复](../platform-features.zh-CN.md#item-release-update) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 更新组件，未升级日用应用 |
| 24 | [Mac 手动升级与 Sparkle 更新](../platform-features.zh-CN.md#item-macos-sparkle-update) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 25 | [Aegis Link 桌面账号与资料同步](../platform-features.zh-CN.md#item-aegis-link-desktop-sync) | 已接入 | 426、427 | 本机浏览器 | 局部通过 | 基准 | 426 用合成账号读回 Android 的书签、历史和阅读链接，回传历史和地址。427 复核账号入口与组件，未重新联测八类数据 |
| 26 | [桌面右键手势、配置持久化、练习区与PDF动作](../platform-features.zh-CN.md#item-MouseGestures) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 手势设置页 |
| 27 | [搜索、主页与启动](../platform-features.zh-CN.md#item-search-home-startup) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 管理搜索引擎和起始页面可达，未测自定义配置恢复 |
| 28 | [网页显示与网站权限](../platform-features.zh-CN.md#item-site-display-permissions) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 网站权限列表可达，未授予实际权限 |
| 29 | [网站存储管理](../platform-features.zh-CN.md#item-site-storage) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 查看所有网站及存储占用，未删实际用户数据 |
| 30 | [收藏与历史](../platform-features.zh-CN.md#item-bookmarks-history) | 已接入 | 426 | 本机浏览器 | 局部通过 | 基准 | 新增及导入书签和历史后，原生界面读回，另见合成账号联测 |
| 31 | [标签、窗口与工作区](../platform-features.zh-CN.md#item-tabs-windows-workspaces) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 原网页仍在，新建标签在标签栏可见，工作区恢复待验 |
| 32 | [HTTP 下载与完整性校验](../platform-features.zh-CN.md#item-http-downloads) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 本机下载、摘要校验及回退 |
| 33 | [Metalink 与镜像](../platform-features.zh-CN.md#item-metalink-mirrors) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 解析镜像、校验摘要、拒绝不安全的目标 |
| 34 | [下载网络与容量设置](../platform-features.zh-CN.md#item-download-network-limits) | 部分 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 下载策略、上限校验和持久化 |
| 35 | [BT 与磁力下载](../platform-features.zh-CN.md#item-torrent-magnet) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 6 项本机传输和校验测试，包含两个本机种子下载后比对内容。未验公网或下载面板 |
| 36 | [阅读资料与批注库](../platform-features.zh-CN.md#item-reading-library) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 阅读资料设置页 |
| 37 | [阅读翻译与对照](../platform-features.zh-CN.md#item-reading-translation) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 38 | [PDF 文字层批注](../platform-features.zh-CN.md#item-pdf-text-notes) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 39 | [前台网页变化检查](../platform-features.zh-CN.md#item-foreground-page-watch) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 监测结果变化、错误通知与恢复，不含系统后台唤醒 |
| 40 | [第三方扩展安装](../platform-features.zh-CN.md#item-third-party-extensions) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 打开扩展管理页面，未安装第三方扩展 |
| 41 | [跨设备同步](../platform-features.zh-CN.md#item-cross-device-sync) | 部分 | 426、427 | 本机浏览器 | 局部通过 | 基准 | 426 用合成账号读回 Android 的书签、历史和阅读链接，回传历史和地址。427 复核账号入口与组件，未重新联测八类数据 |
| 42 | [默认浏览器与语言](../platform-features.zh-CN.md#item-default-browser-language) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 打开语言和默认浏览器设置，未更改系统默认项 |
| 43 | [WebKit 系统加固](../platform-features.zh-CN.md#item-webkit-system-hardening) | 不适用 | — | — | 不适用 | 不适用 | 此项限定于 WebKit 应用加固，Chromium 防护另行登记。 |
| 44 | [按站点网站增强](../platform-features.zh-CN.md#item-kAegisWebsiteEnhancements) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 网站增强设置页 |
| 45 | [用户脚本与 AI 草稿](../platform-features.zh-CN.md#item-kAegisUserScripts) | 已接入 | 426 | 本机浏览器 | 局部通过 | 基准 | 拒绝试运行、网页改字、刷新还原、启用、编辑撤权、回退。427 复核入口，未连外部 AI |
| 46 | [内置 Markdown 阅读](../platform-features.zh-CN.md#item-kAegisMarkdownReader) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 离线文档内容读回 |
| 47 | [统一设置与旧入口迁移](../platform-features.zh-CN.md#item-unified-settings) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 工具设置页 |
| 48 | [P01 控制协议和双跳 TLS 传输](../platform-features.zh-CN.md#item-p01-two-hop-tls) | 部分 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 双跳 TLS 组件 15 项，浏览器调度尚未接入 |
| 49 | [本站代理会话与故障恢复](../platform-features.zh-CN.md#item-mac-access-site-proxy-session) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 盾牌的本站代理页可操作。会话与故障恢复另有组件测试。独立代理设置路由仅 Windows x64 开放 |
| 50 | [账户节点、额度和登出隔离](../platform-features.zh-CN.md#item-mac-access-account) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 访问账户与本地核心组件，未使用正式账号或真实节点 |
| 51 | [本地核心诊断、隐私与分享](../platform-features.zh-CN.md#item-mac-access-core-diagnostics) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 访问账户与本地核心组件，未使用正式账号或真实节点 |
| 52 | [Windows卸载提示本地化](../platform-features.zh-CN.md#item-windows-uninstall-localization) | 不适用 | — | — | 不适用 | 不适用 | 只适用于 Windows 卸载程序。 |
| 53 | [整页截图与图片识字](../platform-features.zh-CN.md#item-webpage-capture-ocr) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 54 | [DevTools 与 MCP 连接隔离](../platform-features.zh-CN.md#item-devtools-mcp-isolation) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 调试连接的许可、保持和拒绝。MCP 仍需验证 |
| 55 | [Windows账户、本地核心与诊断分享](../platform-features.zh-CN.md#item-windows-access-desktop) | 不适用 | — | — | 不适用 | 不适用 | 此项检查 Windows 集成。各端等价能力见第 49 至 51 项。 |
| 56 | [内部代理选项与测试节点](../platform-features.zh-CN.md#item-mac-access-options) | 已接入 | — | 组件 | 局部通过 | 基准 | 内部资格、节点分享、二维码和设置脚本，未使用真实节点或验证激活 |
| 57 | [桌面地址栏权限与焦点恢复](../platform-features.zh-CN.md#item-desktop-omnibox-permission-focus) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 58 | [站点内容语言与重定向范围](../platform-features.zh-CN.md#item-mac-site-content-language) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 地区语言及跨站恢复，未覆盖所有城市 |
| 59 | [Android 网页信息中的站点内容语言](../platform-features.zh-CN.md#item-android-site-content-language) | 不适用 | — | — | 不适用 | 不适用 | 此项仅检查 Android 网页信息入口。站点语言与城市设置分别见第 58 和 68 项。 |
| 60 | [精确主机指纹防护例外](../platform-features.zh-CN.md#item-mac-site-fingerprint-exceptions) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 指纹检查运行断言 338/338，不具备发布资格 |
| 61 | [跨站存储隔离](../platform-features.zh-CN.md#item-mac-storage-partition) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 跨站存储隔离 |
| 62 | [网页电池信息保护](../platform-features.zh-CN.md#item-mac-web-battery) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 电池接口返回值 |
| 63 | [Mac 严格站点代理与预连接隔离](../platform-features.zh-CN.md#item-mac-strict-site-proxy) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 本地 HTTP 和 HTTPS 代理验证选中与非选中目标、断线不直连及连接隔离，未用真实节点 |
| 64 | [桌面盾牌风险和站点防护开关](../platform-features.zh-CN.md#item-desktop-shield-site-protection) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 原生盾牌三页签、指纹选择、横排增强、AI、UserJS 和独立本站设置。风险触发待验 |
| 65 | [Windows 订阅节点、本站分流与登录入口](../platform-features.zh-CN.md#item-windows-subscription-route) | 不适用 | — | — | 不适用 | 不适用 | 本项限定 Windows 订阅路由与登录界面。跨端能力见第 21、49、50 项。 |
| 66 | [桌面原生设置、下载入口与返回行为](../platform-features.zh-CN.md#item-desktop-settings-navigation) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 下载设置入口、内部路由和返回 |
| 67 | [桌面内置页地址、图标和产品标识](../platform-features.zh-CN.md#item-desktop-internal-address-branding) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 核对关于版本的内核与设置地址显示，图标未逐一核对 |
| 68 | [本站城市、语言与时区](../platform-features.zh-CN.md#item-site-regional-formats) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 地区语言及跨站恢复，未覆盖所有城市 |
| 69 | [本站共享位置与定位权限](../platform-features.zh-CN.md#item-site-location-sharing) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 从盾牌进入位置设置并读取跟随设备状态，未授权系统定位 |
| 70 | [离线文档查看（文本、Office、CSV）](../platform-features.zh-CN.md#item-offline-document-viewer) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 离线文档内容读回 |
| 71 | [打开文件、下载预览、PDF、图片与系统交接](../platform-features.zh-CN.md#item-file-open-and-handoff) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 两个 PDF 页面缩略图和页码可见，另验本地文档。拖放与系统交接待验 |
| 72 | [自定义本站 User Agent](../platform-features.zh-CN.md#item-site-user-agent) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 盾牌打开本站标识选择器，读回跟随浏览器，未测请求覆盖 |
| 73 | [系统音视频解码](../platform-features.zh-CN.md#item-platform-media-decoders) | 已接入 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 74 | [受保护媒体与 DRM 授权](../platform-features.zh-CN.md#item-protected-media-drm) | 部分 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 75 | [网页通行密钥、指纹登录与条件式自动填充](../platform-features.zh-CN.md#item-browser-passkeys) | 部分 | — | 未运行 | 待验 | 基准 | 本轮没有足够的专项运行记录 |
| 76 | [网页应用检查、添加与独立启动](../platform-features.zh-CN.md#item-web-app-home-screen) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 应用管理页和安装说明可见，未测独立启动 |
| 77 | [定时检查、变化提醒与恢复](../platform-features.zh-CN.md#item-scheduled-site-monitors) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 监测结果变化、错误通知与恢复，不含系统后台唤醒 |
| 78 | [图片识别服务选择与上传确认](../platform-features.zh-CN.md#item-ocr-service-choice) | 已接入 | 427 | 本机浏览器 | 局部通过 | 基准 | 识字设置入口 |
| 79 | [外部模型接口格式](../platform-features.zh-CN.md#item-model-provider-formats) | 已接入 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 模型组件测试，未覆盖真实外部服务 |
| 80 | [无痕窗口的服务与数据隔离](../platform-features.zh-CN.md#item-private-profile-isolation) | 部分 | 427 测试程序 | 原生组件 | 局部通过 | 基准 | 无痕缓存、研究任务隔离和隐私日志清理，未验全部服务 |

## Windows

| 编号 | 功能 | 源码 | 构建号 | 实际操作 | 验收 | 对齐 | 本轮依据或缺口 |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | [总开关与设置持久化](../platform-features.zh-CN.md#item-kAegisEnabled) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 2 | [跟踪器拦截](../platform-features.zh-CN.md#item-kAegisTrackerBlocking) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 3 | [钓鱼警告页](../platform-features.zh-CN.md#item-kAegisPhishInterstitial) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 4 | [指纹防护](../platform-features.zh-CN.md#item-kAegisFingerprintGuard) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 5 | [挖矿防护](../platform-features.zh-CN.md#item-kAegisMinerGuard) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 6 | [字节码检查](../platform-features.zh-CN.md#item-kAegisBytecodeShadow) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 7 | [过滤列表更新](../platform-features.zh-CN.md#item-kAegisFilterListUpdater) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 8 | [链接清理](../platform-features.zh-CN.md#item-kAegisLinkSanitize) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 9 | [Cookie清理](../platform-features.zh-CN.md#item-kAegisCookieJanitor) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 10 | [CNAME识别](../platform-features.zh-CN.md#item-kAegisCnameUncloak) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 11 | [跳转跟踪防护](../platform-features.zh-CN.md#item-kAegisBounceTracking) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 12 | [策略执行](../platform-features.zh-CN.md#item-kAegisPolicyWorker) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 13 | [隐私AI](../platform-features.zh-CN.md#item-kAegisPrivacyAi) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 14 | [AI权限控制](../platform-features.zh-CN.md#item-kAegisAiControl) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 15 | [浏览器Agent及隐私资料隔离](../platform-features.zh-CN.md#item-kAegisAgent) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 16 | [Agent页面操作](../platform-features.zh-CN.md#item-kAegisAgentPageActions) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 17 | [Agent浏览器工具](../platform-features.zh-CN.md#item-kAegisAgentBrowserTools) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 18 | [WebMCP实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentWebMcp) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 19 | [Agent工作流](../platform-features.zh-CN.md#item-kAegisAgentWorkflows) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 20 | [交易实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentTransactionPilot) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 21 | [网络访问规则和权限](../platform-features.zh-CN.md#item-aegis-access) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 22 | [旧资料、隐私模式和重启兼容](../platform-features.zh-CN.md#item-profile-compatibility) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 23 | [已有更新入口、摘要校验和失败恢复](../platform-features.zh-CN.md#item-release-update) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 24 | [Mac 手动升级与 Sparkle 更新](../platform-features.zh-CN.md#item-macos-sparkle-update) | 不适用 | — | — | 不适用 | 不适用 | Sparkle 是 Mac 专用更新器。各端的更新流程见第 23 项。 |
| 25 | [Aegis Link 桌面账号与资料同步](../platform-features.zh-CN.md#item-aegis-link-desktop-sync) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 26 | [桌面右键手势、配置持久化、练习区与PDF动作](../platform-features.zh-CN.md#item-MouseGestures) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 27 | [搜索、主页与启动](../platform-features.zh-CN.md#item-search-home-startup) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 28 | [网页显示与网站权限](../platform-features.zh-CN.md#item-site-display-permissions) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 29 | [网站存储管理](../platform-features.zh-CN.md#item-site-storage) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 30 | [收藏与历史](../platform-features.zh-CN.md#item-bookmarks-history) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 31 | [标签、窗口与工作区](../platform-features.zh-CN.md#item-tabs-windows-workspaces) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 32 | [HTTP 下载与完整性校验](../platform-features.zh-CN.md#item-http-downloads) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 33 | [Metalink 与镜像](../platform-features.zh-CN.md#item-metalink-mirrors) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 34 | [下载网络与容量设置](../platform-features.zh-CN.md#item-download-network-limits) | 部分 | — | 未运行 | 待验 | 部分 | 验收机 C 盘空间不足，未生成原生安装包 |
| 35 | [BT 与磁力下载](../platform-features.zh-CN.md#item-torrent-magnet) | 未移植 | — | 未运行 | 缺实现 | 缺失 | 当前桌面构建仅在 Mac 编入 BT 客户端，Windows 设置回报不支持。 |
| 36 | [阅读资料与批注库](../platform-features.zh-CN.md#item-reading-library) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 37 | [阅读翻译与对照](../platform-features.zh-CN.md#item-reading-translation) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 38 | [PDF 文字层批注](../platform-features.zh-CN.md#item-pdf-text-notes) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 39 | [前台网页变化检查](../platform-features.zh-CN.md#item-foreground-page-watch) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 40 | [第三方扩展安装](../platform-features.zh-CN.md#item-third-party-extensions) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 41 | [跨设备同步](../platform-features.zh-CN.md#item-cross-device-sync) | 部分 | — | 未运行 | 待验 | 部分 | 验收机 C 盘空间不足，未生成原生安装包 |
| 42 | [默认浏览器与语言](../platform-features.zh-CN.md#item-default-browser-language) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 43 | [WebKit 系统加固](../platform-features.zh-CN.md#item-webkit-system-hardening) | 不适用 | — | — | 不适用 | 不适用 | 此项限定于 WebKit 应用加固，Chromium 防护另行登记。 |
| 44 | [按站点网站增强](../platform-features.zh-CN.md#item-kAegisWebsiteEnhancements) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 45 | [用户脚本与 AI 草稿](../platform-features.zh-CN.md#item-kAegisUserScripts) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 46 | [内置 Markdown 阅读](../platform-features.zh-CN.md#item-kAegisMarkdownReader) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 47 | [统一设置与旧入口迁移](../platform-features.zh-CN.md#item-unified-settings) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 48 | [P01 控制协议和双跳 TLS 传输](../platform-features.zh-CN.md#item-p01-two-hop-tls) | 部分 | — | 未运行 | 待验 | 部分 | 验收机 C 盘空间不足，未生成原生安装包 |
| 49 | [本站代理会话与故障恢复](../platform-features.zh-CN.md#item-mac-access-site-proxy-session) | 部分 | — | 条件编译 | 待验 | 部分 | 在 Mac 上检查了 Windows x64 条件分支，未用 Windows SDK 构建 |
| 50 | [账户节点、额度和登出隔离](../platform-features.zh-CN.md#item-mac-access-account) | 部分 | — | 未运行 | 待验 | 部分 | 验收机 C 盘空间不足，未生成原生安装包 |
| 51 | [本地核心诊断、隐私与分享](../platform-features.zh-CN.md#item-mac-access-core-diagnostics) | 部分 | — | 未运行 | 待验 | 部分 | 验收机 C 盘空间不足，未生成原生安装包 |
| 52 | [Windows卸载提示本地化](../platform-features.zh-CN.md#item-windows-uninstall-localization) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 53 | [整页截图与图片识字](../platform-features.zh-CN.md#item-webpage-capture-ocr) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 54 | [DevTools 与 MCP 连接隔离](../platform-features.zh-CN.md#item-devtools-mcp-isolation) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 55 | [Windows账户、本地核心与诊断分享](../platform-features.zh-CN.md#item-windows-access-desktop) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 56 | [内部代理选项与测试节点](../platform-features.zh-CN.md#item-mac-access-options) | 未移植 | — | 未运行 | 缺实现 | 缺失 | Windows 非正式构建可按资格打包指定测试通道的资源。Mac 的内部节点编辑、保存和激活流程尚未移植。普通发布包保持关闭。 |
| 57 | [桌面地址栏权限与焦点恢复](../platform-features.zh-CN.md#item-desktop-omnibox-permission-focus) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 58 | [站点内容语言与重定向范围](../platform-features.zh-CN.md#item-mac-site-content-language) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 59 | [Android 网页信息中的站点内容语言](../platform-features.zh-CN.md#item-android-site-content-language) | 不适用 | — | — | 不适用 | 不适用 | 此项仅检查 Android 网页信息入口。站点语言与城市设置分别见第 58 和 68 项。 |
| 60 | [精确主机指纹防护例外](../platform-features.zh-CN.md#item-mac-site-fingerprint-exceptions) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 61 | [跨站存储隔离](../platform-features.zh-CN.md#item-mac-storage-partition) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 62 | [网页电池信息保护](../platform-features.zh-CN.md#item-mac-web-battery) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 63 | [Mac 严格站点代理与预连接隔离](../platform-features.zh-CN.md#item-mac-strict-site-proxy) | 部分 | — | 条件编译 | 待验 | 部分 | 在 Mac 上检查了 Windows x64 条件分支，未用 Windows SDK 构建 |
| 64 | [桌面盾牌风险和站点防护开关](../platform-features.zh-CN.md#item-desktop-shield-site-protection) | 已接入 | — | 条件编译 | 待验 | 待对照 | 在 Mac 上检查了 Windows x64 条件分支，未用 Windows SDK 构建 |
| 65 | [Windows 订阅节点、本站分流与登录入口](../platform-features.zh-CN.md#item-windows-subscription-route) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 66 | [桌面原生设置、下载入口与返回行为](../platform-features.zh-CN.md#item-desktop-settings-navigation) | 已接入 | — | 组件 | 局部通过 | 待对照 | 共享下载设置事件和路由通过。没有 Windows 原生包 |
| 67 | [桌面内置页地址、图标和产品标识](../platform-features.zh-CN.md#item-desktop-internal-address-branding) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 68 | [本站城市、语言与时区](../platform-features.zh-CN.md#item-site-regional-formats) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 69 | [本站共享位置与定位权限](../platform-features.zh-CN.md#item-site-location-sharing) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 70 | [离线文档查看（文本、Office、CSV）](../platform-features.zh-CN.md#item-offline-document-viewer) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 71 | [打开文件、下载预览、PDF、图片与系统交接](../platform-features.zh-CN.md#item-file-open-and-handoff) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 72 | [自定义本站 User Agent](../platform-features.zh-CN.md#item-site-user-agent) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 73 | [系统音视频解码](../platform-features.zh-CN.md#item-platform-media-decoders) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 74 | [受保护媒体与 DRM 授权](../platform-features.zh-CN.md#item-protected-media-drm) | 部分 | — | 未运行 | 待验 | 部分 | 验收机 C 盘空间不足，未生成原生安装包 |
| 75 | [网页通行密钥、指纹登录与条件式自动填充](../platform-features.zh-CN.md#item-browser-passkeys) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 验收机 C 盘空间不足，未生成原生安装包 |
| 76 | [网页应用检查、添加与独立启动](../platform-features.zh-CN.md#item-web-app-home-screen) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 77 | [定时检查、变化提醒与恢复](../platform-features.zh-CN.md#item-scheduled-site-monitors) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 78 | [图片识别服务选择与上传确认](../platform-features.zh-CN.md#item-ocr-service-choice) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 79 | [外部模型接口格式](../platform-features.zh-CN.md#item-model-provider-formats) | 已接入 | — | 未运行 | 待验 | 待对照 | 验收机 C 盘空间不足，未生成原生安装包 |
| 80 | [无痕窗口的服务与数据隔离](../platform-features.zh-CN.md#item-private-profile-isolation) | 部分 | — | 未运行 | 待验 | 部分 | 验收机 C 盘空间不足，未生成原生安装包 |

## Android

| 编号 | 功能 | 源码 | 构建号 | 实际操作 | 验收 | 对齐 | 本轮依据或缺口 |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | [总开关与设置持久化](../platform-features.zh-CN.md#item-kAegisEnabled) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 2 | [跟踪器拦截](../platform-features.zh-CN.md#item-kAegisTrackerBlocking) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 3 | [钓鱼警告页](../platform-features.zh-CN.md#item-kAegisPhishInterstitial) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 4 | [指纹防护](../platform-features.zh-CN.md#item-kAegisFingerprintGuard) | 已接入 | 426 | 模拟器界面 | 局部通过 | 待对照 | 四档选择框和设置入口，未覆盖所有指纹读数 |
| 5 | [挖矿防护](../platform-features.zh-CN.md#item-kAegisMinerGuard) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 6 | [字节码检查](../platform-features.zh-CN.md#item-kAegisBytecodeShadow) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 7 | [过滤列表更新](../platform-features.zh-CN.md#item-kAegisFilterListUpdater) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 8 | [链接清理](../platform-features.zh-CN.md#item-kAegisLinkSanitize) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 9 | [Cookie清理](../platform-features.zh-CN.md#item-kAegisCookieJanitor) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 10 | [CNAME识别](../platform-features.zh-CN.md#item-kAegisCnameUncloak) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 11 | [跳转跟踪防护](../platform-features.zh-CN.md#item-kAegisBounceTracking) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 12 | [策略执行](../platform-features.zh-CN.md#item-kAegisPolicyWorker) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 13 | [隐私AI](../platform-features.zh-CN.md#item-kAegisPrivacyAi) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 本地隐私处理与网页摘要已开启。界面说明对外发送前脱敏、确认，未上传。 |
| 14 | [AI权限控制](../platform-features.zh-CN.md#item-kAegisAiControl) | 已接入 | 428 | 模拟器界面 | 待验 | 待对照 | 仅见 AI 助手默认关闭与写入、下载、交易限制说明。独立远程控制、撤权及阻断未验证。 |
| 15 | [浏览器Agent及隐私资料隔离](../platform-features.zh-CN.md#item-kAegisAgent) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 16 | [Agent页面操作](../platform-features.zh-CN.md#item-kAegisAgentPageActions) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 17 | [Agent浏览器工具](../platform-features.zh-CN.md#item-kAegisAgentBrowserTools) | 部分 | 待核 | 组件 | 局部通过 | 部分 | 窗口操作的授权和限制检查 |
| 18 | [WebMCP实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentWebMcp) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 19 | [Agent工作流](../platform-features.zh-CN.md#item-kAegisAgentWorkflows) | 部分 | 428 | 模拟器界面 | 局部通过 | 部分 | 四个 AI 任务入口可达，未连接外部模型 |
| 20 | [交易实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentTransactionPilot) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 21 | [网络访问规则和权限](../platform-features.zh-CN.md#item-aegis-access) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 22 | [旧资料、隐私模式和重启兼容](../platform-features.zh-CN.md#item-profile-compatibility) | 已接入 | 428 | 模拟器 | 局部通过 | 待对照 | 同一签名 423 到 428 连续升级，校验设备回读摘要，未覆盖全部日用资料 |
| 23 | [已有更新入口、摘要校验和失败恢复](../platform-features.zh-CN.md#item-release-update) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 24 | [Mac 手动升级与 Sparkle 更新](../platform-features.zh-CN.md#item-macos-sparkle-update) | 不适用 | — | — | 不适用 | 不适用 | Sparkle 是 Mac 专用更新器。各端的更新流程见第 23 项。 |
| 25 | [Aegis Link 桌面账号与资料同步](../platform-features.zh-CN.md#item-aegis-link-desktop-sync) | 部分 | 425–428 | 模拟器界面 | 局部通过 | 部分 | 用合成账号核实三类双向选择与冲突拒写、单独同步请勿跟踪、Mac 回传历史和普通地址。地址冷启动后仅一条，再次比较无新增 |
| 26 | [桌面右键手势、配置持久化、练习区与PDF动作](../platform-features.zh-CN.md#item-MouseGestures) | 不适用 | — | — | 不适用 | 不适用 | 桌面右键练习和 PDF 鼠标动作不适用于手机触控。 |
| 27 | [搜索、主页与启动](../platform-features.zh-CN.md#item-search-home-startup) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 五个搜索引擎选项，当前 Google。首页已启用，可选默认或自定义地址。未更改启动设置。 |
| 28 | [网页显示与网站权限](../platform-features.zh-CN.md#item-site-display-permissions) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 网页缩放为 100%，可见网站权限、第三方 Cookie 阻止和桌面版关闭。 |
| 29 | [网站存储管理](../platform-features.zh-CN.md#item-site-storage) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 打开全部站点、Cookie 数量及清除入口，进入本地存储列表。未清除。 |
| 30 | [收藏与历史](../platform-features.zh-CN.md#item-bookmarks-history) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 导入选中历史，退出后从原生历史列表读回 |
| 31 | [标签、窗口与工作区](../platform-features.zh-CN.md#item-tabs-windows-workspaces) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 历史起点后退关闭标签页 |
| 32 | [HTTP 下载与完整性校验](../platform-features.zh-CN.md#item-http-downloads) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 33 | [Metalink 与镜像](../platform-features.zh-CN.md#item-metalink-mirrors) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 34 | [下载网络与容量设置](../platform-features.zh-CN.md#item-download-network-limits) | 部分 | 428 | 模拟器界面 | 待验 | 部分 | 仅见下载位置与镜像下载入口，未见面向用户的网络和容量限制。 |
| 35 | [BT 与磁力下载](../platform-features.zh-CN.md#item-torrent-magnet) | 未移植 | — | 未运行 | 缺实现 | 缺失 | 当前 Android 构建未启用 BT 客户端，支持普通下载与 Metalink。 |
| 36 | [阅读资料与批注库](../platform-features.zh-CN.md#item-reading-library) | 已接入 | 426 | 模拟器界面 | 局部通过 | 待对照 | 可翻至 PDF 第二页进入批注，另于 425 回读 424 的高亮和笔记 |
| 37 | [阅读翻译与对照](../platform-features.zh-CN.md#item-reading-translation) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 38 | [PDF 文字层批注](../platform-features.zh-CN.md#item-pdf-text-notes) | 部分 | 426 | 模拟器界面 | 局部通过 | 部分 | 可翻至 PDF 第二页进入批注，另于 425 回读 424 的高亮和笔记 |
| 39 | [前台网页变化检查](../platform-features.zh-CN.md#item-foreground-page-watch) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 40 | [第三方扩展安装](../platform-features.zh-CN.md#item-third-party-extensions) | 未移植 | — | 未运行 | 缺实现 | 缺失 | Android 包关闭 Chromium 扩展构建开关，UserJS 不提供扩展安装能力。 |
| 41 | [跨设备同步](../platform-features.zh-CN.md#item-cross-device-sync) | 部分 | 425–428 | 模拟器界面 | 局部通过 | 部分 | 用合成账号核实三类双向选择与冲突拒写、单独同步请勿跟踪、Mac 回传历史和普通地址。地址冷启动后仅一条，再次比较无新增 |
| 42 | [默认浏览器与语言](../platform-features.zh-CN.md#item-default-browser-language) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 默认浏览器入口可见，系统和首选语言首项均为 English (United States)。未变更默认应用。 |
| 43 | [WebKit 系统加固](../platform-features.zh-CN.md#item-webkit-system-hardening) | 不适用 | — | — | 不适用 | 不适用 | 此项限定于 WebKit 应用加固，Chromium 防护另行登记。 |
| 44 | [按站点网站增强](../platform-features.zh-CN.md#item-kAegisWebsiteEnhancements) | 部分 | 428 | 模拟器界面 | 局部通过 | 部分 | 盾牌入口和底栏窄屏回归，427 地址空间不足已纠正 |
| 45 | [用户脚本与 AI 草稿](../platform-features.zh-CN.md#item-kAegisUserScripts) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 428 打开用户脚本和 AI 编写、修复入口，草稿默认未启用。426 试运行改字且刷新后失效 |
| 46 | [内置 Markdown 阅读](../platform-features.zh-CN.md#item-kAegisMarkdownReader) | 部分 | 428 | 模拟器界面 | 局部通过 | 部分 | 本地 Markdown 打开与预览 |
| 47 | [统一设置与旧入口迁移](../platform-features.zh-CN.md#item-unified-settings) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 菜单设置到 GCSA Aegis 八类设置。进入并返回模型、图像识别、下载增强、隐私、账号、实验。旧路由迁移未验证。 |
| 48 | [P01 控制协议和双跳 TLS 传输](../platform-features.zh-CN.md#item-p01-two-hop-tls) | 部分 | 428 测试包 | 模拟器组件 | 局部通过 | 部分 | 15 项本机传输测试，浏览器尚未接入双跳 |
| 49 | [本站代理会话与故障恢复](../platform-features.zh-CN.md#item-mac-access-site-proxy-session) | 部分 | 428 | 模拟器界面 | 局部通过 | 部分 | 切到本站代理，未接入真实代理节点 |
| 50 | [账户节点、额度和登出隔离](../platform-features.zh-CN.md#item-mac-access-account) | 部分 | 428 | 模拟器界面 | 待验 | 部分 | 账号页面显示无法验证登录、稍后重试和手动模式。未登录，额度与切换未验。 |
| 51 | [本地核心诊断、隐私与分享](../platform-features.zh-CN.md#item-mac-access-core-diagnostics) | 部分 | 426 | 模拟器界面 | 局部通过 | 部分 | 登录后空记录预览、两步清理、再次预览，登出后隐藏。非空导出和系统分享待验 |
| 52 | [Windows卸载提示本地化](../platform-features.zh-CN.md#item-windows-uninstall-localization) | 不适用 | — | — | 不适用 | 不适用 | 只适用于 Windows 卸载程序。 |
| 53 | [整页截图与图片识字](../platform-features.zh-CN.md#item-webpage-capture-ocr) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 54 | [DevTools 与 MCP 连接隔离](../platform-features.zh-CN.md#item-devtools-mcp-isolation) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 55 | [Windows账户、本地核心与诊断分享](../platform-features.zh-CN.md#item-windows-access-desktop) | 不适用 | — | — | 不适用 | 不适用 | 此项检查 Windows 集成。各端等价能力见第 49 至 51 项。 |
| 56 | [内部代理选项与测试节点](../platform-features.zh-CN.md#item-mac-access-options) | 部分 | 428 | 模拟器界面 | 待验 | 部分 | 菜单上下半页和统一设置未显示内部节点编辑。未验证有资格的内部构建。 |
| 57 | [桌面地址栏权限与焦点恢复](../platform-features.zh-CN.md#item-desktop-omnibox-permission-focus) | 不适用 | — | — | 不适用 | 不适用 | 此项限定桌面地址栏焦点和权限弹窗。移动端使用独立控件。 |
| 58 | [站点内容语言与重定向范围](../platform-features.zh-CN.md#item-mac-site-content-language) | 已接入 | 425 | 模拟器 | 局部通过 | 待对照 | 单独设 de-DE 和测试 UA，文档、三类 Worker、重定向及跨站恢复共 15 条请求通过 |
| 59 | [Android 网页信息中的站点内容语言](../platform-features.zh-CN.md#item-android-site-content-language) | 已接入 | 425 | 模拟器 | 局部通过 | 待对照 | 单独设 de-DE 和测试 UA，文档、三类 Worker、重定向及跨站恢复共 15 条请求通过 |
| 60 | [精确主机指纹防护例外](../platform-features.zh-CN.md#item-mac-site-fingerprint-exceptions) | 已接入 | 426 | 模拟器界面 | 局部通过 | 待对照 | 四档选择框和设置入口，未覆盖所有指纹读数 |
| 61 | [跨站存储隔离](../platform-features.zh-CN.md#item-mac-storage-partition) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 62 | [网页电池信息保护](../platform-features.zh-CN.md#item-mac-web-battery) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 默认全局保护下网页电池调用被 Aegis 以 NotAllowedError 拒绝。既有关闭指纹保护的本站返回合法电量与充电状态。只记录范围有效性。 |
| 63 | [Mac 严格站点代理与预连接隔离](../platform-features.zh-CN.md#item-mac-strict-site-proxy) | 部分 | — | 未运行 | 待验 | 部分 | 本轮没有足够的专项运行记录 |
| 64 | [桌面盾牌风险和站点防护开关](../platform-features.zh-CN.md#item-desktop-shield-site-protection) | 部分 | 428 | 模拟器界面 | 局部通过 | 部分 | 盾牌入口和底栏窄屏回归，427 地址空间不足已纠正 |
| 65 | [Windows 订阅节点、本站分流与登录入口](../platform-features.zh-CN.md#item-windows-subscription-route) | 不适用 | — | — | 不适用 | 不适用 | 本项限定 Windows 订阅路由与登录界面。跨端能力见第 21、49、50 项。 |
| 66 | [桌面原生设置、下载入口与返回行为](../platform-features.zh-CN.md#item-desktop-settings-navigation) | 不适用 | — | — | 不适用 | 不适用 | 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 |
| 67 | [桌面内置页地址、图标和产品标识](../platform-features.zh-CN.md#item-desktop-internal-address-branding) | 不适用 | — | — | 不适用 | 不适用 | 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 |
| 68 | [本站城市、语言与时区](../platform-features.zh-CN.md#item-site-regional-formats) | 已接入 | 426 | 模拟器界面 | 局部通过 | 待对照 | 洛杉矶预设和坐标入口。425 已复核无自动授权与保存、恢复 |
| 69 | [本站共享位置与定位权限](../platform-features.zh-CN.md#item-site-location-sharing) | 已接入 | 426 | 模拟器界面 | 局部通过 | 待对照 | 洛杉矶预设和坐标入口。425 已复核无自动授权与保存、恢复 |
| 70 | [离线文档查看（文本、Office、CSV）](../platform-features.zh-CN.md#item-offline-document-viewer) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 428 打开 Word、Excel、Markdown。424 覆盖八种格式和损坏提示 |
| 71 | [打开文件、下载预览、PDF、图片与系统交接](../platform-features.zh-CN.md#item-file-open-and-handoff) | 已接入 | 426 | 模拟器界面 | 局部通过 | 待对照 | 文档与 PDF 预览，系统交接范围待验 |
| 72 | [自定义本站 User Agent](../platform-features.zh-CN.md#item-site-user-agent) | 已接入 | 425 | 模拟器 | 局部通过 | 待对照 | 单独设 de-DE 和测试 UA，文档、三类 Worker、重定向及跨站恢复共 15 条请求通过 |
| 73 | [系统音视频解码](../platform-features.zh-CN.md#item-platform-media-decoders) | 已接入 | — | 未运行 | 待验 | 待对照 | 本轮没有足够的专项运行记录 |
| 74 | [受保护媒体与 DRM 授权](../platform-features.zh-CN.md#item-protected-media-drm) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 需用支持的真机验证 MediaDrm 许可证和播放。 |
| 75 | [网页通行密钥、指纹登录与条件式自动填充](../platform-features.zh-CN.md#item-browser-passkeys) | 部分 | — | 未运行 | 待验 | 部分 | 本轮没有足够的专项运行记录 |
| 76 | [网页应用检查、添加与独立启动](../platform-features.zh-CN.md#item-web-app-home-screen) | 部分 | — | 未运行 | 待验 | 部分 | 本轮没有足够的专项运行记录 |
| 77 | [定时检查、变化提醒与恢复](../platform-features.zh-CN.md#item-scheduled-site-monitors) | 部分 | — | 未运行 | 待验 | 部分 | 本轮没有足够的专项运行记录 |
| 78 | [图片识别服务选择与上传确认](../platform-features.zh-CN.md#item-ocr-service-choice) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 设备优先，上传前确认。可切换 Aegis、自定义、仅设备。此版未配置 Aegis 服务器，未上传。 |
| 79 | [外部模型接口格式](../platform-features.zh-CN.md#item-model-provider-formats) | 已接入 | 428 | 模拟器界面 | 局部通过 | 待对照 | 展开 OpenAI、Anthropic、Gemini 三类兼容格式，未配置密钥，未发起调用。 |
| 80 | [无痕窗口的服务与数据隔离](../platform-features.zh-CN.md#item-private-profile-isolation) | 部分 | 待核 | 组件 | 局部通过 | 部分 | 换号撤销和诊断预览通过，原生分享待验 |

## iOS

| 编号 | 功能 | 源码 | 构建号 | 实际操作 | 验收 | 对齐 | 本轮依据或缺口 |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | [总开关与设置持久化](../platform-features.zh-CN.md#item-kAegisEnabled) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | WebKit 设置保存与页面恢复 |
| 2 | [跟踪器拦截](../platform-features.zh-CN.md#item-kAegisTrackerBlocking) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | WebKit 实际拦截 HTTP、隐藏元素及移除规则后恢复 |
| 3 | [钓鱼警告页](../platform-features.zh-CN.md#item-kAegisPhishInterstitial) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 高风险链接在加载前触发拦截 |
| 4 | [指纹防护](../platform-features.zh-CN.md#item-kAegisFingerprintGuard) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 严格保护、绘制及本站恢复 |
| 5 | [挖矿防护](../platform-features.zh-CN.md#item-kAegisMinerGuard) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 验证挖矿防护设置和恢复，未实际拦截挖矿脚本 |
| 6 | [字节码检查](../platform-features.zh-CN.md#item-kAegisBytecodeShadow) | 未移植 | — | 未运行 | 缺实现 | 缺失 | 当前使用 WebKit，没有 V8 字节码检查。Chromium 对应实验默认关闭。 |
| 7 | [过滤列表更新](../platform-features.zh-CN.md#item-kAegisFilterListUpdater) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 列表失败限流和成功后节流 |
| 8 | [链接清理](../platform-features.zh-CN.md#item-kAegisLinkSanitize) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 去除跟踪参数并保留正常参数 |
| 9 | [Cookie清理](../platform-features.zh-CN.md#item-kAegisCookieJanitor) | 已接入 | 430 | 模拟器组件 | 局部通过 | 待对照 | 跨窗口清理时保留私密标签 |
| 10 | [CNAME识别](../platform-features.zh-CN.md#item-kAegisCnameUncloak) | 未移植 | — | 未运行 | 缺实现 | 缺失 | 未移植 Chromium 网络层的 CNAME 识别。 |
| 11 | [跳转跟踪防护](../platform-features.zh-CN.md#item-kAegisBounceTracking) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 由 WebKit 自身追踪保护处理；没有独立 Aegis 跳转跟踪模块。 |
| 12 | [策略执行](../platform-features.zh-CN.md#item-kAegisPolicyWorker) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 保护设置保留凭据与协议限制 |
| 13 | [隐私AI](../platform-features.zh-CN.md#item-kAegisPrivacyAi) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 敏感页面在发送模型请求前被拒绝 |
| 14 | [AI权限控制](../platform-features.zh-CN.md#item-kAegisAiControl) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 私密助手授权后发送，按需保存 |
| 15 | [浏览器Agent及隐私资料隔离](../platform-features.zh-CN.md#item-kAegisAgent) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 拒绝模型计划内的脚本和未提供的网址 |
| 16 | [Agent页面操作](../platform-features.zh-CN.md#item-kAegisAgentPageActions) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 本地模型计划确认和前台监控 |
| 17 | [Agent浏览器工具](../platform-features.zh-CN.md#item-kAegisAgentBrowserTools) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 浏览器管家重启后撤销操作 |
| 18 | [WebMCP实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentWebMcp) | 不适用 | — | — | 不适用 | 不适用 | 本端未提供该 Chromium 实验接口，不存在可误开的对应开关。 |
| 19 | [Agent工作流](../platform-features.zh-CN.md#item-kAegisAgentWorkflows) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 中断任务不会自启，另测四项任务入口和本机模型计划确认 |
| 20 | [交易实验开关保持关闭](../platform-features.zh-CN.md#item-kAegisAgentTransactionPilot) | 不适用 | — | — | 不适用 | 不适用 | 本端未提供该 Chromium 实验接口，不存在可误开的对应开关。 |
| 21 | [网络访问规则和权限](../platform-features.zh-CN.md#item-aegis-access) | 部分 | 427 | 模拟器组件 | 局部通过 | 部分 | 访问范围禁止未列入授权的重定向落点 |
| 22 | [旧资料、隐私模式和重启兼容](../platform-features.zh-CN.md#item-profile-compatibility) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 损坏配置在明确保存前不写入 |
| 23 | [已有更新入口、摘要校验和失败恢复](../platform-features.zh-CN.md#item-release-update) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 安装和更新依赖 iOS 分发资格；无桌面式自更新器。 |
| 24 | [Mac 手动升级与 Sparkle 更新](../platform-features.zh-CN.md#item-macos-sparkle-update) | 不适用 | — | — | 不适用 | 不适用 | Sparkle 是 Mac 专用更新器。各端的更新流程见第 23 项。 |
| 25 | [Aegis Link 桌面账号与资料同步](../platform-features.zh-CN.md#item-aegis-link-desktop-sync) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | Android 上传至合成账号 B，iPhone 分次确认三类资料，退出、重启仍可读，无重复或回写。iPad 仅组件 |
| 26 | [桌面右键手势、配置持久化、练习区与PDF动作](../platform-features.zh-CN.md#item-MouseGestures) | 不适用 | — | — | 不适用 | 不适用 | 桌面右键练习和 PDF 鼠标动作不适用于手机触控。 |
| 27 | [搜索、主页与启动](../platform-features.zh-CN.md#item-search-home-startup) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 搜索引擎移除、重开和恢复，另验首页和启动设置 |
| 28 | [网页显示与网站权限](../platform-features.zh-CN.md#item-site-display-permissions) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | WebKit 中全局和本站脚本规则 |
| 29 | [网站存储管理](../platform-features.zh-CN.md#item-site-storage) | 已接入 | 430 | 模拟器组件 | 局部通过 | 待对照 | 跨窗口清理时保留私密标签 |
| 30 | [收藏与历史](../platform-features.zh-CN.md#item-bookmarks-history) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | iPhone 上退出、重启后读回原生收藏、历史及阅读链接 |
| 31 | [标签、窗口与工作区](../platform-features.zh-CN.md#item-tabs-windows-workspaces) | 部分 | 433 | 模拟器界面 | 有失败 | 部分 | 弹窗退出后同一窗口能新建和关闭。独立复测第一轮通过，重启后第二轮首个 ⌘T 没有新建标签，组合测试也失败 |
| 32 | [HTTP 下载与完整性校验](../platform-features.zh-CN.md#item-http-downloads) | 已接入 | 427 | 补充模拟器 | 局部通过 | 待对照 | 七项 TLS 下载，覆盖短租约、拒绝续期、换号及撤销。11 次目标请求均由本机 Xray 转发，未验生产节点 |
| 33 | [Metalink 与镜像](../platform-features.zh-CN.md#item-metalink-mirrors) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 主链接失败切换至备用镜像 |
| 34 | [下载网络与容量设置](../platform-features.zh-CN.md#item-download-network-limits) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 浏览设置重启恢复，蜂窝下载及大小上限 |
| 35 | [BT 与磁力下载](../platform-features.zh-CN.md#item-torrent-magnet) | 未移植 | — | 未运行 | 缺实现 | 缺失 | 需要 iOS 专用传输后端和后台调度方案，本轮未移植。 |
| 36 | [阅读资料与批注库](../platform-features.zh-CN.md#item-reading-library) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 本地翻译、保存、重启与归档 |
| 37 | [阅读翻译与对照](../platform-features.zh-CN.md#item-reading-translation) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 本地翻译、保存、重启与归档 |
| 38 | [PDF 文字层批注](../platform-features.zh-CN.md#item-pdf-text-notes) | 已接入 | 432 | 模拟器界面 | 局部通过 | 待对照 | 两端在第二页添加批注，未走分享流程 |
| 39 | [前台网页变化检查](../platform-features.zh-CN.md#item-foreground-page-watch) | 已接入 | 430 | 模拟器组件 | 局部通过 | 待对照 | 前台监控识别真实重新加载，未验证系统后台 |
| 40 | [第三方扩展安装](../platform-features.zh-CN.md#item-third-party-extensions) | 未移植 | — | 未运行 | 缺实现 | 缺失 | 有项目自带的 WebExtension 集成，尚无任意第三方扩展安装入口。 |
| 41 | [跨设备同步](../platform-features.zh-CN.md#item-cross-device-sync) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | Android 上传至合成账号 B，iPhone 分次确认三类资料，退出、重启仍可读，无重复或回写。iPad 仅组件 |
| 42 | [默认浏览器与语言](../platform-features.zh-CN.md#item-default-browser-language) | 系统提供 | 427 | 模拟器界面 | 局部通过 | 依赖系统 | 英文与繁体中文设置，未切系统默认浏览器 |
| 43 | [WebKit 系统加固](../platform-features.zh-CN.md#item-webkit-system-hardening) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | WebKit 设置保存与页面恢复 |
| 44 | [按站点网站增强](../platform-features.zh-CN.md#item-kAegisWebsiteEnhancements) | 部分 | 433 | 模拟器界面 | 局部通过 | 部分 | 网站规则重启保留，私密资料隔离 |
| 45 | [用户脚本与 AI 草稿](../platform-features.zh-CN.md#item-kAegisUserScripts) | 部分 | 432 | 模拟器界面 | 局部通过 | 部分 | 私密脚本先授权草稿，另行同意后才试运行。未连真实模型 |
| 46 | [内置 Markdown 阅读](../platform-features.zh-CN.md#item-kAegisMarkdownReader) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 取消选取后仍可查看原文，另测横屏和源码 |
| 47 | [统一设置与旧入口迁移](../platform-features.zh-CN.md#item-unified-settings) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 设置入口横排跳转、独立设置与大字号 |
| 48 | [P01 控制协议和双跳 TLS 传输](../platform-features.zh-CN.md#item-p01-two-hop-tls) | 未移植 | — | 未运行 | 缺实现 | 缺失 | 此平台的构建目标尚未接入 P01 双跳传输。 |
| 49 | [本站代理会话与故障恢复](../platform-features.zh-CN.md#item-mac-access-site-proxy-session) | 部分 | 427 | 补充模拟器 | 局部通过 | 部分 | 七项 TLS 下载，覆盖短租约、拒绝续期、换号及撤销。11 次目标请求均由本机 Xray 转发，未验生产节点 |
| 50 | [账户节点、额度和登出隔离](../platform-features.zh-CN.md#item-mac-access-account) | 部分 | 427 | 模拟器组件 | 局部通过 | 部分 | 本地合成账号回调、刷新和退出，未验证真实共享订阅 |
| 51 | [本地核心诊断、隐私与分享](../platform-features.zh-CN.md#item-mac-access-core-diagnostics) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 实时与历史诊断记录隐藏目标 |
| 52 | [Windows卸载提示本地化](../platform-features.zh-CN.md#item-windows-uninstall-localization) | 不适用 | — | — | 不适用 | 不适用 | 只适用于 Windows 卸载程序。 |
| 53 | [整页截图与图片识字](../platform-features.zh-CN.md#item-webpage-capture-ocr) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 本机整页截图及文字识别，未上传外部服务 |
| 54 | [DevTools 与 MCP 连接隔离](../platform-features.zh-CN.md#item-devtools-mcp-isolation) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 远端允许标记不能替代本地同意，未验 DevTools 与 MCP 全部通道 |
| 55 | [Windows账户、本地核心与诊断分享](../platform-features.zh-CN.md#item-windows-access-desktop) | 不适用 | — | — | 不适用 | 不适用 | 此项检查 Windows 集成。各端等价能力见第 49 至 51 项。 |
| 56 | [内部代理选项与测试节点](../platform-features.zh-CN.md#item-mac-access-options) | 部分 | 427 | 模拟器界面及组件 | 局部通过 | 部分 | iPhone 和 iPad 均打开内部节点选项，各通过 48 项节点编辑、导入、保存恢复及隐私测试。未连真实节点 |
| 57 | [桌面地址栏权限与焦点恢复](../platform-features.zh-CN.md#item-desktop-omnibox-permission-focus) | 不适用 | — | — | 不适用 | 不适用 | 此项限定桌面地址栏焦点和权限弹窗。移动端使用独立控件。 |
| 58 | [站点内容语言与重定向范围](../platform-features.zh-CN.md#item-mac-site-content-language) | 部分 | 432 | 模拟器界面 | 局部通过 | 部分 | 英文地区代码、页面请求与重启恢复。另验自定义城市预设 |
| 59 | [Android 网页信息中的站点内容语言](../platform-features.zh-CN.md#item-android-site-content-language) | 不适用 | — | — | 不适用 | 不适用 | 此项仅检查 Android 网页信息入口。站点语言与城市设置分别见第 58 和 68 项。 |
| 60 | [精确主机指纹防护例外](../platform-features.zh-CN.md#item-mac-site-fingerprint-exceptions) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 严格保护、绘制及本站恢复 |
| 61 | [跨站存储隔离](../platform-features.zh-CN.md#item-mac-storage-partition) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 由 WebKit 管理分区策略，未完成九步对照测试。 |
| 62 | [网页电池信息保护](../platform-features.zh-CN.md#item-mac-web-battery) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | WebKit 管理网页电池接口，未接入 Blink 保护开关。 |
| 63 | [Mac 严格站点代理与预连接隔离](../platform-features.zh-CN.md#item-mac-strict-site-proxy) | 部分 | 427 | 补充模拟器 | 局部通过 | 部分 | 七项 TLS 下载，覆盖短租约、拒绝续期、换号及撤销。11 次目标请求均由本机 Xray 转发，未验生产节点 |
| 64 | [桌面盾牌风险和站点防护开关](../platform-features.zh-CN.md#item-desktop-shield-site-protection) | 部分 | 433 | 模拟器界面 | 局部通过 | 部分 | 盾牌快速选择和末级后退关闭，另有三页切换和重载确认 |
| 65 | [Windows 订阅节点、本站分流与登录入口](../platform-features.zh-CN.md#item-windows-subscription-route) | 不适用 | — | — | 不适用 | 不适用 | 本项限定 Windows 订阅路由与登录界面。跨端能力见第 21、49、50 项。 |
| 66 | [桌面原生设置、下载入口与返回行为](../platform-features.zh-CN.md#item-desktop-settings-navigation) | 不适用 | — | — | 不适用 | 不适用 | 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 |
| 67 | [桌面内置页地址、图标和产品标识](../platform-features.zh-CN.md#item-desktop-internal-address-branding) | 不适用 | — | — | 不适用 | 不适用 | 本项限定桌面内置页和导航。手机使用独立底栏和设置界面。 |
| 68 | [本站城市、语言与时区](../platform-features.zh-CN.md#item-site-regional-formats) | 部分 | 432 | 模拟器界面 | 局部通过 | 部分 | 英文地区代码、页面请求与重启恢复。另验自定义城市预设 |
| 69 | [本站共享位置与定位权限](../platform-features.zh-CN.md#item-site-location-sharing) | 部分 | 427 | 补充模拟器 | 局部通过 | 部分 | iPhone 16 模拟器系统拒绝授权后站点得到拒绝，语言仍为 fr-FR。未运行 iOS 27 专项 |
| 70 | [离线文档查看（文本、Office、CSV）](../platform-features.zh-CN.md#item-offline-document-viewer) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 下载的 Word 文档在应用内打开 |
| 71 | [打开文件、下载预览、PDF、图片与系统交接](../platform-features.zh-CN.md#item-file-open-and-handoff) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 下载的 Word 文档在应用内打开 |
| 72 | [自定义本站 User Agent](../platform-features.zh-CN.md#item-site-user-agent) | 部分 | 432 | 模拟器界面 | 局部通过 | 部分 | 通过本站盾牌更改 UA，复核页面值并恢复默认 |
| 73 | [系统音视频解码](../platform-features.zh-CN.md#item-platform-media-decoders) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 媒体播放由 WebKit 和系统提供。 |
| 74 | [受保护媒体与 DRM 授权](../platform-features.zh-CN.md#item-protected-media-drm) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 使用 Apple 平台媒体路径，未验受保护服务。 |
| 75 | [网页通行密钥、指纹登录与条件式自动填充](../platform-features.zh-CN.md#item-browser-passkeys) | 系统提供 | — | 未运行 | 待验 | 依赖系统 | 依赖 WebKit 和凭据提供方，待真机验签。 |
| 76 | [网页应用检查、添加与独立启动](../platform-features.zh-CN.md#item-web-app-home-screen) | 部分 | 427 | 模拟器界面 | 局部通过 | 部分 | 应用内添加、恢复、启动、移除，系统安装待验 |
| 77 | [定时检查、变化提醒与恢复](../platform-features.zh-CN.md#item-scheduled-site-monitors) | 部分 | 430 | 模拟器组件 | 局部通过 | 部分 | 前台监控识别真实重新加载，未验证系统后台 |
| 78 | [图片识别服务选择与上传确认](../platform-features.zh-CN.md#item-ocr-service-choice) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 识字设置校验和持久化，未上传真实图片 |
| 79 | [外部模型接口格式](../platform-features.zh-CN.md#item-model-provider-formats) | 已接入 | 427 | 模拟器界面 | 局部通过 | 待对照 | 本机测试模型调用，未验全部外部供应商 |
| 80 | [无痕窗口的服务与数据隔离](../platform-features.zh-CN.md#item-private-profile-isolation) | 部分 | 427 | 补充模拟器 | 局部通过 | 部分 | 普通及私密受保护下载、登出清理。另测脚本、查找与诊断，未覆盖全部服务 |

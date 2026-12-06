# Access 三端运行架构与分阶段验收方案

**状态：架构提案，待评审。** 2026-12-07 核对上游 `main@8a28e6eb`、fork `develop@32e9ef1a` 和 fork #469 的 `0962c3c5`。以下平台改动与验收均为拟议工作。渠道准入沿用冻结修订 6。[冻结规范 §7、A78、A89](spec.zh-CN.md) · [应用级回环入站合同](app-inbound-contract.zh-CN.md)

**首个里程碑是开发版 Mac 上可复现的网页收件。** 先在已有 DEV 环境验证已锁定核心、浏览器首包、出口和撤销，再让同一套功能用例覆盖包内 helper。到发行候选阶段才引入 Developer ID、公证与离线首启验收。之后按 iOS、Android 的顺序验收平台适配。每个阶段都有独立的候选身份、失败归因和退出条件。

## 技术决定

三端采用应用内按站点保护。浏览器根据受信的站点归属和账户授权决定出口，把受保护流量交给本应用持有的回环监听，由选定的包内核心使用获准上游转发。普通导航保留用户原有网络配置。盾牌、设置页和失败页重试入口调用同一套平台路由服务。系统全局代理和 VPN 权限均不属于这条网页链路。

三端分别维护 Xray 与 sing-box 的源码锁和升级记录，共用授权和监听登记合同、同一组行为验收用例。iOS 与 Android 还可共用已有 Go 运行时代码。macOS 保留独立核心进程及其监听租约补丁。三端各自产生和验证平台制品。[iOS 核心](../../../apps/ios/EmbeddedCore/README.md) · [macOS 核心](../../../apps/browser/access-owned-core/README.md) · [Android 核心跟踪](https://github.com/gcsagroup/aegis-browser/issues/259)

V2rayU 提供了版本明确的参照。v4.2.8 将可执行文件安装到用户目录，v5.4.1 将核心放到 `/usr/local/v2rayu`，用户目录保存配置等可变数据。Aegis 采用代码与数据分离，核心随浏览器整包升级，站点代理由应用管理。Gatekeeper 结论以 Aegis 自己的交付候选为准。[v4 安装](https://github.com/yanue/V2rayU/blob/v4.2.8/V2rayU/install.sh) · [v5 安装](https://github.com/yanue/V2rayU/blob/v5.4.1/Build/install.sh)

下表列出 Xray 基线与现有平台接线。第二核心的包布局、运行接口和验收见下文。

| 平台 | 核心如何运行 | 浏览器如何使用它 | 首个需要补齐的环节 |
| --- | --- | --- | --- |
| iOS | 沿用 gomobile 生成的 XCFramework、Swift AccessKit 与现有 HTTP/SOCKS 监听 | 按顶层导航选取专用 `WKWebsiteDataStore`，安装单项代理配置并设置 `allowFailover = false`。子资源随文档绑定，新的独立顶层导航重新判断 | 用同一候选在设备上核对真实网页、跨站资源、页面 WebSocket 和撤销后的行为。[iOS 绑定设计](ios-app-inbound-sdd.zh-CN.md) |
| macOS | 将锁定且经 Developer ID 签名的 `xray` 随 App 分发，由浏览器从包内固定位置启动。保留独立进程、父进程退出监测和监听 FD 租约 | 复用 `AccessServiceCoordinator`、规则库与 Chromium Network Service。按请求和重定向验证归属，WebSocket 使用可撤销的路由 | 先验证受控回环路径，再用最终公证 DMG 从 Finder 启动，完成默认 Gatekeeper 验收。[浏览器运行验收](https://github.com/gcsagroup/aegis-browser/issues/253) · [签名核心验收](https://github.com/gcsagroup/aegis-browser/issues/277) |
| Android | 沿用 #460、#467 合入 fork 的 Go 核心和回环监听。Android 已直接引用 iOS 的 Go bridge，以 `c-shared` 生成 `.so` | 由浏览器原生层持有核心句柄、授权和租约，Java/Kotlin 设置页通过 JNI 提交用户意图。与 macOS 复用 Chromium 的请求归属、登记和撤销逻辑 | 补齐 GN/APK、JNI 与 Network Service 的端到端接线，再测进程回收和换网。[构建](https://github.com/gcsagroup/aegis-browser/issues/258) · [JNI](https://github.com/gcsagroup/aegis-browser/issues/260) · [请求登记](https://github.com/gcsagroup/aegis-browser/issues/261) |

当前三端 Xray 基线为 `v26.11.9`，源码提交 `676eaf66f8f05d4d558ee7a74b4736623d3feeb9`。升级时用同一条变更记录核对 iOS 锁、Android 最终解析的 Go 模块和 Mac 的源码及补丁树，各端分别保存产物摘要与许可清单。首版保留 iOS 既有导出接口和 Android C ABI。两端共有的拨号、流关闭和取消语义在现有 Go 包维护。Mac 通过父子进程合同实现相同的产品行为；把 Go 静态链接进 Chromium UtilityProcess 留给单独的架构决策，届时须重验沙箱网络能力、进程退出、监听归属和内存。

## 从用户操作到首个请求

1. **确定意图与授权。** 先应用企业或浏览器安全策略，再按站点、网站和 Profile 的显式选择处理，最后应用已启用的站点分类。区分精确 host 规则与顶层站点分类。持久化用户的保护意图和节点来源引用；普通与私密作用域分别处理。托管网页路径按当前渠道核验订阅、允许的出站、用量、到期和撤销。手动测试节点仅限 DEV／内部 Alpha 的独立测试 Profile。Beta／Release 在原生激活、恢复和登记入口执行相同判定。[渠道合同](app-access-options-sdd.zh-CN.md) · [托管计量要求](https://github.com/gcsagroup/aegis-browser/issues/254)
2. **准备一个端点。** 核心直接绑定数值回环地址并持有实际 socket。自动模式按平台、渠道和候选的能力表优先准备已准入的 SOCKS5；默认由系统分配端口。仅在发布前、确认 SOCKS 不适用且已清理该候选时，才可在原期限与同一授权内选择独立准入的 HTTP。固定协议严格按所选项执行。授权、上游 TLS 或所有权核验失败即阻断。回环无认证只限制网络可达范围，同机其他可访问该端口的进程也能尝试连接；要求本机调用方身份认证的部署须另行准入。[入站选择与端口约束](app-inbound-contract.zh-CN.md)
3. **绑定后开放派发。** 登记包含渠道、Profile／分区、普通或私密作用域、策略与授权代次、监听代次、登记 ID、实际协议与端点，以及当前 DataStore 或 NetworkContext 的身份。平台先取得受控上游检查结果，再完成浏览器绑定确认；两者齐备才放行第一个业务请求。校验、超时或异步确认失败时，原保护意图继续阻断。冷启动先恢复保护意图，再重建授权和监听；持久化的端口、旧句柄及页面输入没有登记权限。
4. **退役及恢复。** 额度耗尽、订阅撤销、核心退出或网络实例变化时，立即挡住受影响的新派发，终止该授权下的旧连接（含 WS/WSS），丢弃迟到确认。监听在撤销期间持有原端口，待旧文档或 NetworkContext 确认退役后再释放。共享实例按用户与站点引用计数，保留其他仍授权的消费者。恢复须取得新授权代次并重新登记。失败后保留可读原因，POST/PATCH 等写请求由用户决定如何重试。[撤销合同](app-inbound-contract.zh-CN.md)

跨端合同落在三个边界。设置端只提交站点、意图和节点来源引用；原生控制面使用受信渠道与 Profile 解析引用，生成单一获准出站的配置，秘密只交给核心。核心返回已准备的本地监听及可撤销租约；浏览器确认绑定后，UI 才展示「已连接」。端点登记、生命周期事件和失败原因共用字段含义与兼容用例，Swift、JNI、Mojo 各用现有类型承载。运行时拒绝未知合同版本，保留原保护意图等待恢复。

## sing-box 第二内置核心接入方案

本提案以仓库锁定的 Xray 为首轮产品候选。上游 `8a28e6eb` 与 fork `32e9ef1a` 的构建基线中，尚未发现把完整 sing-box 可执行文件或库编入 Aegis 的入口。开发工具支持从 sing-box 客户端导出文件中提取获准的 VLESS REALITY/Vision 字段；该用例验证配置兼容性，运行时身份仍由实际启动或链接的核心决定。[macOS Xray 锁](../../../apps/browser/access-owned-core/owned-core-lock.json) · [iOS 核心锁](../../../apps/ios/EmbeddedCore/embedded-core-lock.json) · [导入范围](../ios-access-local-v2ray-config-NOTES.md)

| 测试对象 | 开发阶段可执行的验证 | 通过条件与证据边界 |
| --- | --- | --- |
| Aegis 锁定的 Xray | 先执行后文的 macOS 启动回归，再用开发 App 跑 SG01 单条及 A89 四组合 | 回归核对锁定摘要、stdin 和 FD 3 租约。真 App 按对应构建核对授权、指定出口收件及断流 |
| 独立 sing-box 对照 | 在开发机以独立进程绑定数值回环地址，使用 SOCKS5 向受控 HTTP 源站发送一次唯一标记 | 对照客户端收到回显，源站收到同一标记一次。记录实际 sing-box 版本和入出站协议。这一层可以独立复现 |
| 拟内置的 sing-box | 待单个平台有可识别的包内核心或链接库后，显式选择该核心，沿用同一组浏览器行为用例 | 在回执中绑定包标识、核心版本及摘要、实际进程或库身份。覆盖启动、监听所有权、首包、DNS、撤销和宿主退出；按该核心明确支持的协议组合记录通过、失败或未覆盖 |

### 三端的包内形态

本提案选定 **Xray 为兼容默认核心，sing-box 为第二内置核心**。首批在 DEV／内部 Alpha 的独立测试 Profile 开放显式选核。两个核心分别锁定上游版本、提交、补丁、Go 工具链、模块图和构建标签；包内能力清单按平台、架构、核心和协议列出实际编入的组合。本机安装的 CLI 只用于独立对照。协议按核心分别登记；新增 sing-box 专属协议时另列准入用例。[现有 iOS 出站协议设计](ios-egress-protocols-groups-sdd.zh-CN.md)

| 平台 | 打包与宿主接口 | 如何证明包内实际运行了所选核心 |
| --- | --- | --- |
| macOS | 在同一 Framework 的实际版本目录并列放置 `Helpers/xray` 和 `Helpers/sing-box`，后者由锁定的 sing-box 和 Aegis 宿主适配代码构建。浏览器从随包清单中的两个固定相对路径选取一个，按核心生成配置，经 stdin 传入。sing-box 适配层须实现父进程退出监视、回环端口 0、经 FD 3 交回实际监听租约，以及关闭活动流。完整移植这些语义前，该候选保持未准入 | 记录浏览器实际拉起的子进程身份、固定包内路径、签名后或开发构建摘要、监听代次。核对收到的 FD 对应此子进程的监听，退出后端口释放。逐个 helper 校验摘要与许可；发行阶段再逐个签名、公证核对 |
| iOS | 扩展已有 Go bridge，在**一个** `AegisEmbeddedCore.xcframework` 中编入两套后端和一个 Go runtime。分别生成设备 arm64 与受支持的模拟器 slice；设备包只链接设备 slice。Swift 按实例选择后端，沿用应用持有的回环监听和 DataStore 代理，由所选实例承担拨号、取消和关闭。不要求 VPN 或 Network Extension | 核对归档中实际链接的 slice、桥接符号和最终载体，再由该实例回报核心标识、构建身份及本代流计数。在开发签名的 iPhone 上用 WKWebView 取证，模拟器另记 |
| Android | 在现有 arm64 `c-shared` 模块中编入两个后端，共用一个 Go runtime，随签名 APK 交付 `lib/arm64-v8a/libaegis_android_access_core.so`。扩展版本化 C ABI，以核心标识创建句柄，保留旧入口的 Xray 默认语义。JNI 按句柄执行 Prepare、Activate、Revoke、Destroy，继续使用浏览器的 Network Service 登记 | 从实际安装的 APK 或 ABI split 核对库摘要、ABI 版本与后端清单。在 Android 设备上对照加载库的构建身份、所选句柄的核心标识、流计数和监听代次 |

移动端先用同一模块图构建双后端，检查传递依赖能否选出兼容版本，再对原 Xray 路径做协议回归，记录安装包增量、冷启动及内存。构建或回归失败时，该平台继续提供原 Xray 候选。公开分发前按最终锁定提交和链接方式核对许可、对应源码、修改说明、命名条款及渠道条件；开发机对照所用 v1.14.4 的许可文本给出了 GPL v3 或更高版本及命名条款。[sing-box v1.14.4 许可](https://github.com/SagerNet/sing-box/blob/v1.14.4/LICENSE) · [现有 iOS 构建及链接验证](../../../apps/ios/EmbeddedCore/README.md) · [Android 核心跟踪](https://github.com/gcsagroup/aegis-browser/issues/259)

### 选核、换核与恢复

1. **保存意图。** 设置页在当前 Profile 提供“自动、Xray、sing-box”。持久化核心偏好和受信节点引用；普通与私密分开。旧配置缺少新字段时按既有 Xray 语义恢复。未知核心标识保留站点保护意图并提示重选。网页、分享链接及导入 JSON 只贡献获准的节点字段，不能指定可执行路径、强制切核或扩大授权。
2. **启动前决定一次。** 原生控制面取包内实际编入的能力、渠道准入、账户或测试 Profile 授权、节点协议和所选入站的交集。显式模式只接受指定核心；不可用时显示原因并阻断。自动模式在交集内优先 Xray，只有 sing-box 已获准且 Xray 不支持该组合时才预选 sing-box。两个核心均不可用时保持阻断。创建实例之后发生 TLS、探活、超时或配额失败时，结束该次操作；切换内核需要新的选择与授权检查。
3. **把决定绑定到流。** 由原生层将同一份受信节点模型分别映射为两套白名单配置。实例复用键及每站登记增加实际核心标识、构建身份和配置修订；探测、发布和撤销回调须匹配实例与代次。两个后端都编入包时，只有被选中的实例接收该登记的请求。诊断展示“偏好、实际核心、版本、入站、代次、失败原因”，不输出节点秘密。
4. **切换与降级。** Xray → sing-box 与反向切换均先栅住受影响站点，再依现有合同结束旧流、核验新端点并登记。保留未撤销的其他消费者，拒绝旧代回调。重新启动或网络切换后重取授权，绝不恢复旧端口。若回滚版本不识别显式 sing-box 绑定，迁移必须让该站保持待重绑；无法保证此行为时，先停用该作用域的版本回滚。[应用级回环入站合同](app-inbound-contract.zh-CN.md)

### 公证前的双核心真流量验收

**前提。** 每个平台使用一份同时编入两个核心的开发包，保留构建提交、包摘要和清单。macOS 使用正常开发环境可运行的本地开发 App，iOS 使用开发签名的设备包，Android 使用开发签名 APK。在本应用的浏览器 UI 中显式选核、Apply，并用隔离测试 Profile 访问受控 HTTPS 源站。测试使用有独立收件日志的授权节点及可区分的保护出口与原连接；系统全局代理和默认安全策略保持原样。macOS 公证及离线 Finder 首启另行验证。

| 用例 | 操作与可判定的结果 |
| --- | --- |
| 同条件对测 | 先锁 Xray，再锁 sing-box。使用同包、同站点、同一已授权节点与同一入站，给每次导航单独生成 nonce。先测 SOCKS5 → SG01 WS/TLS；再按两个核心各自声明的能力补 HTTP／SOCKS5 × REALITY/Vision／WS-TLS。没有准入的格子记为未覆盖并验证显式选择受阻 |
| 证明实际走了该核心 | 对齐实际子进程或库实例身份、当前登记、浏览器路由记录、该实例的流增量、受控上游转发记录，以及源站收到的 nonce 和出口。由测试页面校验响应回显。设备侧取 WKWebView／Chromium 各自可观测的绑定证据。单看出口 IP 分不出同节点上的两套核心；仅配置检查、监听就绪或独立 CLI 成功均不足以给本行记通过 |
| 防止旁路 | 另用明确选择原连接的独立对照访问源站，确认原连接确实可观测。随后撤销所选核心的授权或终止实例，用新 nonce 发起受保护请求，检验原连接和备用核心均无新增转发，源站未收到该请求；同时检查既有网页 WS/WSS 关闭。用唯一域名另验 DNS，区分网站解析与节点引导解析 |
| 切换、重启及恢复 | 两个方向各切换一次。核验旧连接结束、新首包在新登记确认之后发出、写请求没有重放；重启后显式选择仍按原意恢复。iOS 加测换网与 DataStore 退役，Android 加测进程回收与 Network Service 重建，Mac 加测宿主退出和 helper 回收 |

回执按「平台／系统、包摘要、显式选择、实际核心及构建身份、入站、出站、代次、nonce、出口和收件结果」逐行保存。功能验收以同一行的浏览器与源站证据为准。一端或一个核心通过只开放对应组合；内置 sing-box 的三端实测结果在后续实现 PR 填写。

## macOS 开发阶段怎样跑通

首轮在 arm64 开发机上使用 DEV 构建、独立测试 Profile、获准测试节点和可核对收件的 HTTPS 源站。核心锁、系统安全策略和日常 Profile 保持原样。开发基线仍走现有启动路径，包内布局在后续实现切片中接受相同用例。两次分别记录浏览器提交、构建标识、helper 的实际执行路径、SHA-256 和系统版本。

| 步骤 | 操作 | 通过条件 |
| --- | --- | --- |
| 1. 核心启动 | 从仓库根目录运行下方两条命令。已有匹配锁的夹具可直接执行第二条 | 校验锁定摘要，配置经 stdin 输入，核心经 FD 3 返回独占监听的副本，在持有 stdin 时辅助拨号器保持关闭 |
| 2. 单条浏览器链路 | 在同一 DEV App 的隔离 Profile 显式应用 SG01，选择固定 SOCKS5 测试端口 10806，访问带本次标记的受控 HTTPS 页面 | 监听就绪、浏览器登记成功、指定出口源站收到标记，并与原连接对照区分。记录准备、登记、首包时间及失败发生在哪一步 |
| 3. 协议与故障矩阵 | 在同一 App 上运行 HTTP／SOCKS5 × TEST01 REALITY/Vision／SG01 WS-TLS。每组检查文档、跨站资源、上传下载、网页 WS/WSS，再撤销授权并重试 | 拟保护流经指定出口，撤销使既有流结束，新请求被阻断。原连接对照可用，失败时原连接无新增收件 |
| 4. 包内原地启动 | 实现开发包布局后，通过正常浏览器入口复跑步骤 2、3，覆盖 App 改名／移动、核心退出和浏览器退出 | 实际运行路径在本次已加载的 Framework 版本目录内，摘要与随包清单一致。重启重新登记，父进程退出后子进程与监听回收 |

```sh
# 选择一个尚不存在的输出目录。prepare.py 根据仓库锁生成夹具。
python3 apps/browser/access-owned-core/prepare.py "$PWD/.artifacts/access-dev-core"
python3 apps/browser/access-owned-core/test_startup.py "$PWD/.artifacts/access-dev-core/xray"
```

步骤 2、3 需要候选 App、可用的受控节点、能回显 nonce 的 HTTPS canary，以及独立源站收件记录。DEV 入口按既有合同接收 `--aegis-access-dev-core-manifest` 和 `--aegis-access-dev-canary-base-url`。原生夹具、浏览器回归、真 App 各自记账。对签名或权限导致的开发机启动失败记录实际拒绝点；未收件的行保持待验。公开回执仅含候选、协议组合、代次、脱敏的出口标识与结果。[现有启动回归](../../../apps/browser/access-owned-core/test_startup.py) · [DEV 入口](../../../apps/browser/access-owned-core/README.md) · [A89 进度](https://github.com/gcsagroup/aegis-browser/issues/253)

## 实例复用、换代和 DNS

**进程复用与逐站点授权。** 建议由浏览器按渠道、Profile、普通或私密会话、账户授权、有效上游配置及兼容入站设置管理实例。每个受保护站点在各自分区持有独立登记与撤销句柄。撤销单站时，先挡住该站新派发，再关闭属于它的在途请求和长连接。只要还有其他有效消费者，就保留共享实例。若平台无法可靠归属存量流，则继续用隔离实例，待相应用例通过后再开放复用。

**快切时序。** 在请求入口栅住受影响的旧登记，新代可并行绑定端口 0 并进行受控上游探测。旧代开始撤销，Network Service 关闭旧连接并确认退役。确认前保留监听 FD、子进程身份、Vault 引用及登记状态。最后一个消费者释放后，向已核实身份的旧子进程发送 SIGTERM；500 ms 可作为试测的宽限时间，超时后重新核对身份再决定 SIGKILL 并等待回收。新代在授权仍有效、绑定已确认且旧代撤销条件满足时开放业务派发。退出或撤销未确认时保留隔离记录，丢弃迟到回调。验收覆盖两个标签共用、仅撤销其中一站、旧端口仍被持有和新代探测超时。[现有退役与租约实现](../../../apps/browser/overlay/chrome/browser/aegis/access/access_local_core_manager.cc) · [子进程身份与监听归属](../../../apps/browser/overlay/chrome/browser/aegis/access/access_owned_listener_mac.cc)

**DNS 的验证范围。** 对域名型目标，Chromium 应把原始域名交给 SOCKS5，检查 CONNECT 的 ATYP 为 0x03。另查核心路由与出站的解析策略。每轮用唯一受控域名，对照浏览器 NetLog、测试网络本地解析器、受控 DNS 和源站记录；覆盖导航前预解析、预连接、重定向及节点故障。分别记账受保护站点域名和代理节点自身的引导解析。若仅能观察握手或无法覆盖加密 DNS 的本地解析路径，该轮只记录实际观察到的范围。[Chromium SOCKS5 语义](https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md)

## 上游 #340 与 fork #469 的集成边界

- **指定 HTTPS 代理。** 托管 Access 只发布应用实际持有并核验的回环端点。#340 的 `fixed-https:` 可以让普通 Mac Profile 手填远端地址，而且保存的绑定可在请求时重新登记。正式渠道同时约束创建、恢复、运行时登记和网络服务的端点验收。遇到旧 `strict-site:` 绑定时保留该站的强制保护意图，标记为待重绑，提示选择已授权来源；清除旧意图属于显式用户操作。公网代理的可达性及作者选择该方案的原因，#340 的受控本地节点测试都未验证。[上游 #340](https://github.com/gcsagroup/aegis-browser/pull/340) · [创建、恢复及重新登记实现](https://github.com/gcsagroup/aegis-browser/blob/8a28e6eb313707d051b6cacd1e1ad4a27564e038/apps/browser/overlay/chrome/browser/aegis/access/access_site_proxy_bubble_controller.cc#L802-L916)
- **冷启动与多窗口。** #340 先将主机绑定写入 Prefs，供 SQLite 恢复前阻断请求。整合时保留此行为。若以后合并存储，须先让首次导航和预连接等到规则就绪，并覆盖数据库升级、写入中断、损坏与版本回退。只有发起切换且仍在原页面的标签可自动做安全 GET 重载；其他受影响标签的旧流及旧文档也要退役，含表单编辑或 POST 的页面提示用户处理。只刷新当前页面不足以完成撤销。[冷启动保存顺序](https://github.com/gcsagroup/aegis-browser/blob/8a28e6eb313707d051b6cacd1e1ad4a27564e038/apps/browser/overlay/chrome/browser/aegis/access/access_site_proxy_bubble_controller.cc#L789-L800) · [现有 Mac 交互合同](macos-access-ios-parity-sdd.zh-CN.md)
- **预连接与 WebSocket。** 保留 #340 对无授权预连接的抑制。受保护的顶层目标在提交前缺少目标文档授权时跳过预连接；子框架须能匹配父文档、分区、当前登记与代次，才可经私有工厂预连。网页 WS/WSS 握手及已建立连接沿用同一归属并绑定撤销控制，整合 fork #469 的控制管道和监听认证故障处理。覆盖浏览器和网络服务两侧的 `fixed-https:` 限制。页面 WS/WSS 与 Xray 的 WS/TLS 上游传输分别验证。[上游预连接判定](https://github.com/gcsagroup/aegis-browser/blob/8a28e6eb313707d051b6cacd1e1ad4a27564e038/apps/browser/overlay/chrome/browser/aegis/access/access_proxying_url_loader_factory.cc#L988-L1024) · [Mac 矩阵](https://github.com/gcsagroup/aegis-browser/issues/253)

## macOS 包布局与后续发行验收

开发包与正式包拟采用同样的只读布局。helper 放在当前已加载的 `Aegis Browser Framework.framework/Versions/<version>/Helpers/xray`，对应版本的 `Resources/AegisAccessCore/core-manifest.json` 提供随包身份。运行时从实际 Framework 解析相对位置，拒绝越出版本目录的链接与不匹配的摘要。这样 Sparkle 换版时，仍在运行的旧浏览器不会经 `Versions/Current` 混用新代核心。GeoSite 数据按版本暂存、验证可信来源与摘要后原子替换，失败沿用上次有效版本。节点密钥存 Keychain，Application Support 按作用域保存密文、规则和限量脱敏诊断。

以下步骤用于后续发行候选，开发测试可以先行完成。

1. 构建时先验证 `owned-core-lock.json` 中的源码、兼容补丁和构建产物摘要。发行暂存目录从经校验的输入取核心，放入 Framework 的标准 `Helpers/xray`。运行时从实际安装的 bundle 和固定相对位置解析核心；将 DEV 夹具的外部绝对路径限制在原有测试入口。发布清单记录相对位置，并随外层签名封存。[现有核心准备流程](../../../apps/browser/access-owned-core/prepare.py)
2. 在**最终发行签名**阶段先签核心，再计算分发字节的 SHA-256，生成与本次签名绑定的运行清单。保留源码锁里的构建摘要、签名身份及制品间对应关系；许可清单也应能追溯到同一构建。随后签 Framework 和外层 App。现有正式打包器会扫描嵌套 Mach-O 并强制签名，需把生成清单插入这条流程，使核心在计算发行摘要后不会再次被签。运行时同时核对可信包位置、锁定核心身份与发布摘要；同 Team ID 还可签出其他程序。[签名计划](https://github.com/gcsagroup/aegis-browser/blob/8a28e6eb313707d051b6cacd1e1ad4a27564e038/scripts/release/macos-dmg.py#L175-L223) · [最终签名与公证入口](https://github.com/gcsagroup/aegis-browser/blob/8a28e6eb313707d051b6cacd1e1ad4a27564e038/scripts/release/macos-stable-package.py#L184-L202)
3. App 和 DMG 沿用 Developer ID、公证、附票和校验流程。在公证日志核对实际分发核心的 CodeDirectory 哈希（cdhash）。Apple 的票据覆盖代码身份，系统可将票据记入本地；单凭文件位于包内或临时目录，无法判定本产品离线首启的结果。[Apple 公证票据说明](https://developer.apple.com/forums/thread/720093) · [Apple 公证日志核对](https://developer.apple.com/forums/thread/706379)
4. 用带下载隔离属性的最终 DMG，在未接触过该候选、采用默认策略的独立 Mac 首次安装，从 Finder 启动。断开外网验证首次启动及启动核心的系统评估，保留核心身份和实际执行记录；恢复受控网络后验证监听和 SG01 源站收件。若产品在断网时会因托管授权未就绪而拒绝启动核心，应记录该边界，并在可访问授权与受控源站、无法在线查 Apple 票据的干净环境补测核心首启。开发机功能回归与该项分发回执分别登记。[核心交付验收 #277](https://github.com/gcsagroup/aegis-browser/issues/277) · [整包交付 #271](https://github.com/gcsagroup/aegis-browser/issues/271)

迁移还有一处容易漏掉的打包依赖。当前许可检查只在 `AegisAlphaAccess` 下寻找 `xray`，并比对构建锁内的摘要。引入 `Helpers/xray` 时同步更新发现路径和校验逻辑，对旧内部包及新签名包分别验证。最终 App 内须含对应组件声明；更换核心、缺少声明或签名后摘要失配，都应使打包验收失败。[当前许可扫描](https://github.com/gcsagroup/aegis-browser/blob/8a28e6eb313707d051b6cacd1e1ad4a27564e038/scripts/licenses/third_party_notices.py#L288-L299)

## iOS 普通会话持久化

当前 `AccessHostDataStoreRegistry` 以作用域、精确 host 和私密状态建键，创建非持久 Store，追踪仍绑定的标签和退役中的文档。已有入口可更新 `proxyConfigurations`。拟议变化是为普通会话引入持久的网站数据边界。只有账户、Profile、网站数据共享授权和代理策略均兼容的站点，才能组成同一个保护路由域。域由浏览器可信配置确定，新的顶层跳转重新检查归属。恰好选中同一出口的两个站点仍可拥有各自的 Store。[当前 Registry](../../../apps/ios/AccessKit/AccessHostDataStoreRegistry.swift) · [现行精确 host 合同](ios-exact-host-store-sdd.zh-CN.md)

普通模式为每个 Profile、账户作用域与保护路由域保存稳定 UUID，取得 `WKWebsiteDataStore(forIdentifier:)`，先安装单项代理配置并设置 `allowFailover = false`，确认本代授权才允许加载。端口变化可复用 UUID；更换授权或拆分域时先阻断新导航、退役旧文档及监听，再为仍授权的标签重建绑定。退出账户、删除 Profile 或清除域数据时关闭使用者并清理对应持久 Store；失败保留待清理记录，避免下一账户重新接入旧数据。私密会话继续使用独立的 `nonPersistent()`。[WebKit 标识符与持久存储](https://developer.apple.com/documentation/webkit/wkwebsitedatastore/init%28foridentifier%3A%29)

真机验收分别检查持久 Cookie 在重启后的可用性、登录站 → 身份提供方 → 回调站的完整 OAuth 流程、换网时两标签及既有 WS 的行为、退出账户后清理、私密会话终止。使用明确授权的测试站组，保留 Cookie 的域、SameSite 和有效期语义。若某站撤销会改变同域其他站的出口或数据可见性，则先退回按精确 host 隔离方案。这项能力单独评审现行隔离合同与旧用户迁移，再按域开放。[iOS 选项和入站](https://github.com/gcsagroup/aegis-browser/issues/208) · [真机综合验收](https://github.com/gcsagroup/aegis-browser/issues/138)

## Android 原生适配与恢复

在可追溯的 arm64 APK 中核对 `lib/arm64-v8a/libaegis_android_access_core.so` 的 ABI、锁定来源和最终摘要。设置页经 JNI 提交意图，浏览器原生层根据受信渠道、Profile 与 Keystore 保护的节点引用生成配置。工作线程创建核心句柄，调用 `PrepareLoopback` 保持监听暂停；完成上游验证与 Network Service 登记后，用剩余授权租期调用 `ActivateLoopback`。仅在激活成功并确认登记仍属当前代时开放首包。撤销先停流、保留端口，再移除登记并销毁句柄。Chromium 复用请求归属、首包屏障与撤销合同，Custom Tabs、下载、预取等入口逐一验证归属。[APK 构建](https://github.com/gcsagroup/aegis-browser/issues/258) · [核心与入站](https://github.com/gcsagroup/aegis-browser/issues/259) · [JNI](https://github.com/gcsagroup/aegis-browser/issues/260) · [请求登记](https://github.com/gcsagroup/aegis-browser/issues/261)

网页保护采用前台按需激活。系统回收进程后先恢复持久保护意图并拦住首包，重新取得授权、监听与登记。网络切换或 Network Service 重建时推进网络代次，过期探测结果无法放行新请求。设备验证包括杀进程冷启动、后台冻结后恢复、Wi-Fi／蜂窝切换、下载中断及私密标签关闭。观察每次转发的出口、故障时原连接零新增收件，以及没有自动重放写请求。[恢复合同](https://github.com/gcsagroup/aegis-browser/issues/262)

## 实施顺序与放行条件

1. **先交一套三端共用的行为样例。** 对每例记录输入渠道、站点与 Profile、授权状态、预期选择、允许派发时点、撤销动作和预期源站收件。首批覆盖正常保护、显式原连接、缺少订阅、切账户、额度耗尽、启动恢复、私密隔离、迟到回调及不重放写请求。各端测试驱动消费相同预期，核心 ABI 和系统代理 API 由平台适配。
2. **按依赖交付。** Mac 先取得 SG01 单条开发回执，再补同候选四组合、故障与包内原地执行。共享实例快切在基础链路稳定后独立验证。后续发行候选执行 #277。移动端可并行准备共用用例，按 iOS、Android 分别取得真机回执。每个平台先保留 Xray 对照，再用同包的 sing-box 补齐相应组合，按核心分别开放。[iOS 入口](ios-app-inbound-sdd.zh-CN.md) · [macOS 验收](https://github.com/gcsagroup/aegis-browser/issues/209) · [Android 验收](https://github.com/gcsagroup/aegis-browser/issues/210)
3. **按平台、渠道和组合放行。** A89 基线为 HTTP／SOCKS5 入站分别搭配 VLESS REALITY/Vision、VLESS WS/TLS 出站，共四组。每组在同一候选记录受保护标记经指定出口收件、独立原连接对照收件、强制保护失效后原连接新增收件为零，并检查上传、下载、网页 WS/WSS 和撤销。其他协议及 HTTP/3 如有产品声明，各取相应证据。候选还应覆盖 iOS 旧 DataStore 退役、Mac 默认 Gatekeeper、Android 进程回收与 Wi-Fi／蜂窝切换。Beta／Release 另验同一订阅授权、真实计量与截止。记录源码与制品身份、系统和实际路由，脱敏保存；只对已通过的组合开放。[冻结验收矩阵](spec.zh-CN.md) · [Android 恢复验收](https://github.com/gcsagroup/aegis-browser/issues/262)
4. **出现回归时按能力撤回。** 停止发布受影响平台、渠道、入站和出站组合的新登记。涉及错误出口或授权失效时立即封锁并退役活动连接；只有重新核验通过才能恢复。回退到旧客户端前验证它能识别现有保护意图；无法读取新规则库的版本不得承接该 Profile 的受保护流量。[迁移和回滚合同](app-inbound-contract.zh-CN.md)

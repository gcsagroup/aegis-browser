# iOS Alpha 额度联调

## 范围

Dev/Alpha 的订阅节点和已配置新账户额度描述的内测 Beta 首节点直接查询 3X-UI 3.11.0 的 HTTPS 订阅信息入口 `GET ?format=info`。响应中的 `uploadByte`、`downloadByte`、`totalByte` 为精确字节整数，`expire` 为 Unix 秒（0 表示未设到期），`enabled` 为面板状态。App 不访问面板管理 API，也不下载或应用订阅中的代理配置。既有 Aegis 账户查询与轻量中转仍是独立的账户服务路径，不作为本测试节点额度的依赖。

Dev/Alpha 从私有构建输入 `AEGIS_PRIVATE_TEST_SUBSCRIPTION_FILE` 读取描述，默认值为 `/dev/null`。内测 Beta 从设备授权后解密的目录读取描述。两者都核对渠道及节点的 SHA-256。描述文件包含 `subscriptionInfoURL`、`allowedTestClient`、`expectedQuotaBytes`（本测试合同为 10,000,000,000）、`trafficReset`（daily）。订阅 URL 具有凭据作用，不进入源码或日志；响应虽无 `links` 字段，仍包含订阅 URL，因此只解码所需字段，不记录或持久化响应体。面板管理凭据始终留在服务端。

读取拒绝重定向和非 HTTPS，使用系统 TLS 校验、独立无缓存无 Cookie 会话、有限请求时长和 64 KiB 响应上限。只有订阅身份、唯一批准客户端和预期总额度一致时才显示数值；缺失字段、整数溢出、身份不符或网络错误不能变成零余额。上次查询时间不是服务端测量时间；没有水位时标记未知。后台取消传输，迟到响应失效；普通窗口展示节点额度，私密窗口不继承此展示。额度只是观察，不授权代理、不触发直连回退。

每日重置、真实计量和耗尽停流仍由 3X-UI/节点执行，须分别留下真实验收证据；订阅计数不是幂等账本，`enabled=false` 也不是存量连接已断开的证明。本次不实现购买、账本或自动发放凭据。

本次面板联调唯一允许的客户端为 `test-reality-vision`；不得查询或修改其他客户端。服务端须确认专属订阅的绑定范围；仅凭可见响应中一个客户端，不能证明面板全局不存在停用或隐藏的同 SubID 记录。既有中转的 `--alpha-panel-client` 精确限制批准客户端，其他账户绑定在访问面板前拒绝。客户端显示总额、上下行、已用、剩余。

`expiryTime=0` 表示面板节点未设到期。Alpha 响应使用 `panelExpiryMode=none`、`panelExpiresAt=null`，有效查询周期仍有限；界面分别显示节点到期和查询授权截止。普通模式显示当前账户，私密模式不继承普通额度展示。

前台额度区块可见时每次查询结束后等待 5 秒再刷新；其他前台浏览等待 30 秒。多个窗口共享一次查询与刷新计划。后台暂停轮询，回到前台立即查询。手动刷新首击立即执行，1 秒内的连续点击以及进行中的查询合并，不排队补发。当前账户查询失败后依次等待 15、30 秒，连续失败保持 30 秒；成功后恢复当前界面的正常间隔。切换账户清除旧账户的退避与点击状态，迟到的旧响应不得影响新账户数据或刷新计划。

## TestFlight Beta 内置测试节点

内外测 Beta 通过 SSH 在签名机配置加密目录，首节点使用 test 域名的 VLESS TCP/REALITY Vision 线路。测试者在普通窗口的“设置 → 流量管理”分享设备请求，收到单独下发的授权后启用线路。授权绑定到设备钥匙串及具体目录版本。

内测缺少新账户额度描述时，打包和上传可继续，授权线路可用，流量显示 `--`。有描述时，打包、上传和选路均校验对应的新账户。外测中有独立额度的线路显示各自的额度。[操作步骤](ios-delivery-actions.md#private-testflight-beta--私有测试包)

## 本机原生联调

先完成 Xcode 工程生成，提供已经验证的 EmbeddedCore products 和依赖缓存。私有 token 文件须为当前用户所有的普通非符号链接文件、权限 0600，父目录权限 0700。不要把 token 本文放进命令参数。

```bash
python3 -B apps/ios/scripts/alpha-entitlement-runner.py \
  --panel-url "$PANEL_URL" \
  --panel-token-file "$PANEL_TOKEN_FILE" \
  --client-email "$TEST_CLIENT" \
  --account-id "$TEST_ACCOUNT" \
  --output-receipt "$NEW_RECEIPT" \
  -- xcodebuild test <显式工程、模拟器和缓存参数> \
     -only-testing:AegisTests/AccessAccountAlphaLiveTests \
     -resultBundlePath "$NEW_XCRESULT"
```

runner 先通过实际适配器只读预检，再启动临时 loopback 中转和独立有限期 Aegis 会话；数据库仅保存会话摘要。只有该独立会话传入测试进程，面板管理 token 不透传。子进程输出被抑制，检查退出码、receipt 和 xcresult，不把启动成功当作联调通过。退出后清理服务和临时数据库。

`AccessAccountAlphaLiveTests` 是明确 opt-in 的受控 TEST 合同（每天 10 GB，即 10,000,000,000 B，上下行合计、面板无到期）。每日重置由面板按其服务器时区执行；测试按真实总额度校验剩余字节，不以查询时间替代测量水位。它不是通用用户数据测试，不能改用主账户执行。

上述 runner 用于模拟器的 loopback 中转。真机测试须在隔离签名变体中配置手机可达的受信任 HTTPS origin，并由可信原生测试启动器传入同名 `AEGIS_ALPHA_*` 临时 Aegis 会话。测试核对其与签名 origin 一致后调用正常的原生 `bind`，使用独立测试 Keychain；不放宽产品的模拟器环境入口或 TLS 校验。

## 隔离真机变体

`prepare-alpha-device-project.py` 在全新目录生成隔离测试工程与少量身份 overlay，不改原源码。独立 Bundle ID、App Group 和外部 URL scheme 必须一起隔离；保留原扩展与权限，Firebase 仅在该变体使用 disabled 模式。生成回执记录原始及 overlay 哈希，不能把变体称为未经修改的正式产品。

带 `AegisPreparedSourceCommit` 的 Alpha 工程只接受 `strict` 模式的 EmbeddedCore 回执。安装回执前会核对暂存源码的提交、桥接源码和锁文件、锁定的 Apple 工具链、两个已冻结切片的哈希，以及 XCFramework 的库路由与文件布局。即使源码干净，`ci-rebuild` 回执也不能用于带提交标记的 Alpha 工程。请用 `AEGIS_EMBEDDED_CORE_DIGEST_MODE=strict` 重新准备与该提交对应的产品。普通未标记的本地打包和托管 CI 仍可使用原有 `ci-rebuild` 流程。

该脚本不构建、不签名、不安装、不修改 Apple 账号。需要先获得开发团队/设备授权，实际签名后核对 App 和扩展的 entitlement、组标识、包内节点选择及源码来源。不得用移除 App Group 权限的方式绕过配置失败，也不得覆盖设备现有商店 App。

真机不能访问 Mac 的 `127.0.0.1`。当前直读路径需要手机可达的受信任 HTTPS 订阅信息入口；历史账户中转路径仍需要受控 HTTPS origin 和原生账户绑定。两条路径不能互相冒充验证结果，也不把面板管理 API/token 交给 App。

## 验收边界

- 源目录、编译资源和 Foundation 语言验证不替代视觉/VoiceOver验收。
- 模拟器原生查询、真实节点拨号和真机产品验收分别记录。
- 面板已有累计值不是本项目幂等账本证明；禁用用户也不能推定旧连接已断开。
- 后续专用服务端保持 iOS 查询模型边界，替换权威用量来源；严格计量、预留与账户级停流另行实证。

# iOS 海外加速（针对大陆地区）

普通 DEV 和已启用该能力的内部 Alpha 从「设置 → 网络加速 → 网站加速 → 自动」设置大陆以外网站。首次启用默认全量，支持按分类选择视频与直播、AI 工具、网页与搜索、社交与通讯、新闻资讯、开发与代码、百科与学术、办公与网盘。选好当前上网地区后，两地范围和规则版本在同一次确认保存。旧的独立海外批准继续生效至用户切换策略。[新版 iOS 选路和迁移合同](ios-region-aware-access-implementation.zh-CN.md)

## 名单与快照

复用 iOS GeoSite 发布传输、文件摘要和 DAT 解码预算。从同版 XTLS 标准 DAT 读取 `GFWLIST-CN`、排除组及用途佐证。分类入口通过固定公共后缀检查后，须同时获得母集及指定用途组的证明。全部名单取已通过校验的精确主机、DNS 后缀和精确分类入口的并集，涵盖未归类网站。按分类只纳入所选类别的精确入口。两种模式都应用排除组。验收固定输入为 [XTLS 标准版 20261120235103](https://github.com/XTLS/Xray-rules-dat/releases/tag/20261120235103)。

独立缓存以摘要保存官方原始 DAT 和编译快照。每个编译快照独立限制为 4 MiB。原始数据沿用 16 MiB 限额，供冷启动离线重验。待确认与已生效快照各有一份账本引用。文件耐久写入后，同一账本提交发布回执、水位、快照引用及批准范围。离线恢复重验 owner、摘要、有效期、PSL 和批准范围，失效时按原有保守选路处理。

后台更新可直接撤回主机、失去用途佐证的分类入口和新增例外覆盖的内容。扩围须再次确认，包括删除例外。混合更新先保留原批准范围与新规则的交集。更新启动时留存待验证的记录，已验证的撤回会在 Keychain 绑定对应快照和发布版本。提交中断后先暂停受影响的旧授权。超过增量确认上限时继续使用可证明的范围，界面显示审批状态。确认保存前重新检查版本、窗口、活动标签和选择。

## WebKit 选路

匹配限于默认 443 端口的顶层 HTTPS 请求。当前网站的手动选择优先。人在中国大陆时按海外范围自动加速。人在中国大陆以外时检查访问大陆网站的范围。旧独立授权按迁移合同继续求值。例外只撤回海外加速贡献。WebKit 每次顶层跳转重新求值，海外加速的父页授权不会传给规范落地页。iPhone WebKit 首跳后实际落地的主机（`m.youtube.com`、`m.twitch.tv`、`accounts.google.com`、`telegram.org`）作为所属分类的精确入口单独列出，同样须经母集及用途组证明。YouTube 登录从视频分类访问 `accounts.google.com`，该账号主机同时保留云服务分类。已有视频范围只应用此前批准的规则，新增账号主机须在范围确认中批准。安全导航可切换到目标选定的数据存储，跨出口时沿用现有重放限制。页面内资源可能随顶层页面共用该连接。

关闭海外加速或撤回范围时，复用现有文档退役流程，停止失去授权的发送。关闭操作写入中断后也保持暂停。仍有独立授权的页面保留对应连接。

## 真机测试夹具

需要完整官方数据的真机测试从测试包的 `Fixtures/PhysicalGeoSite` 读取三个文件：`metadata.json`、`geosite.dat` 和 `geosite.dat.sha256sum`。在构建测试包前，将固定版本的发布元数据及同版文件放入 `apps/ios/Tests/Fixtures/PhysicalGeoSite/`。这些本地输入不提交；测试校验 DAT 长度、摘要、配对校验文件和发布身份。缺少元数据时相关用例跳过，其他文件缺失或校验失败时测试报错。模拟器继续使用原有的本地 HTTPS 夹具。

海外设置页面的真机 UI 测试先运行 `AccessGeoSiteCacheTests/testPrepareOverseasSettingsFixture`，为测试进程设置 `TEST_RUNNER_AEGIS_OVERSEAS_UI_SEED=1`；再为 UI 测试进程设置 `TEST_RUNNER_AEGIS_OVERSEAS_UI_READY=1`，运行 `SettingsLayoutUITests/testOverseasSettingsRequiresExplicitConfirmationAndRestoresChoice`。两个阶段使用独立的测试存储。含模拟器专用 HTTP 导航开关的回归仅在模拟器中编译。

## 交付顺序

[#404](https://github.com/quinn521/aegis-browser/pull/404) 合入 `develop` 后，以实际集成提交为基线单开海外加速 PR。记录固定 DAT、设置交互、模拟器双出口、托管 CI 和设备验收结果。原「常用 AI 加速」已并入海外加速的「AI 工具」分类，不再单独保留入口。

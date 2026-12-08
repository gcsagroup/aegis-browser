# 助手服务重启：选聊和资料保留的限定修复

日期：2026-12-07。当前为原生机制修复与限定回归通过，尚未关闭整个长期目标。

## 原因与改动

同一浏览器中，Runtime Fail/Start 之前调用完整 Broker Reset：除了停止旧动作和清证明，还清掉活窗口选聊及标签已提交的共享成员。活动页仍绑定B、用户最后选择A时，重启后不能正确保持A。正式历史/草稿持久化没有因此消失，丢失的是浏览器的路由与资料事实。

新增专用服务重启清理入口，仍复用原停止链：保留活标签最终共享集合（已撤销成员不会重加），仅将每个准确活窗口的选聊移到新 Context。旧 Surface、Context、读取证明、导航、截图和 Actor 均退休，物理 runner 保留原停止 ACK 门；原页的当前运行关联用既有 session/token CAS 清除。Profile/对象销毁仍完整清理。

新 Host 的手动共享计数从0开始，新 Context 不继承旧水位；旧请求由不同 Context 身份拒绝，避免首次合法共享/撤销被旧水位吞掉。窗口初始化复用同一内部创建函数，选聊先于发布和 SyncTabs；同步回调后重核实际对象。更强 Reset 或关闭后，旧快照不得回填。

没有新增聊天库、URL 恢复表、自动重放队列、产品重启 API 或工具权限。

## 实际验证

| 证据 | 已验证 | 不能外推 |
| --- | --- | --- |
| 既有 frozen dist 定向63项，全部通过 | 实际 Host 子进程崩溃与正式恢复、草稿、流重连、窗口选聊/UI隔离 | 非 Native 服务重启全链 |
| 标准红构建121003914Z + 原生反例 | 5个断言准确暴露选聊变空、共享被清；原件保留 | 不是5个失败测试；不是网站/模型失败 |
| 标准绿构建122253312Z + Native39项 | 39 SUCCESS、0失败/跳过/重试；原红转绿，双窗选择隔离、更强清理重入、首version1共享和后续撤销、旧证明/迟到99拒绝、新证明真实正文读取，原停止/输入门仍过 | 未代签真实侧栏 Host替换、自动全浏览器冷恢复或整个系统三遍组合 |
| 修复前Native104344417Z、同一JS运行树的真实Flash79两题 | 正式 RPC/上下文门、两主低思考请求及既有标题辅助off协议、真实输入、整浏览器截图、自然退出 | 只是测试载体预检；不代签新Native122253312Z，不算最终A/B/C一整轮 |

原件在 `.artifacts/notice-closeout-20261206/final-combination/`：`session-restart-layered-20261207.log`、`host-restart-native-red.log`、`host-restart-native-red.json`（内容实际为XML）、`host-restart-native-green.xml`、`host-restart-native-green-summary.json`。独立方案、源码及效果审查另存该目录；绿summary SHA为 `044baed2a945e246e0728148747ed177893cf4f94325d71062fd04baff210c4d`。

新固定 Native receipt：`.artifacts/build/assistant-dev-20261207T122253312Z/receipt.json`；测试 EXE SHA `2d6af3c4d767d506ef1f9fdee900dc9511bce9e306b822bbd6a31214cee26d68`，chrome.dll SHA `ee203466355f625683a40b83ef79699a86d4e826166b44d0d14acdd7a92c569b`。完整dist5442项、20关键运行文件、10项Native产物及配置/依赖已重新核对冻结，旧冻结清单另档，不修改旧运行报告。

## 尚未完成

真实侧栏的 Host替换/恢复渲染仍需补验；现成固定提供方 Native重启脚本已前审，不能未经隔离与超时清理直接拿来当Flash实测。完整浏览器退出后的窗口选聊/共享持久恢复是另一项确定缺口，未由本补丁实现。跨窗口更广真实闭环、侧栏隐藏重开和最终三整轮组合沿原目标继续，不以本阶段通过替代。

目前只用用户授权的官方 DeepSeek Flash low。20点实测原Ollama仍429 session limit，备用Key仍monthly limit；没有使用Pro、Kimi3/3.1或GLM5.4。没有打包、提交、push或启动旧预览。

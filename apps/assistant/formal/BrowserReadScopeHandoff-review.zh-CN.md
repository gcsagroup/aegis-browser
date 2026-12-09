# 导航后只读版本交接：有限模型

日期：2026-11-29。对应 `native-navigation.ts` 的单次私有目标事实、`native-client.ts` 的 `refreshBrowserReadScope`／`readAvailable`、`browser-context.ts` 的只读 prepare；不改变 CU 的终态。

现有 `BrowserNavigationLease` 将读取权固定为 false，`BrowserCuNavigationHandoff` 验证已批准 CU 的续接，不能替代这次退休 CU 后的只读版本模型。因此单独检查这一小段机制，不重写原模型。

## 模型与源码的对应

- Native 先核本次操作、目标文档／entry、最终 URL、原窗口/Profile/tab/SID、surface 和选页版本，才交付私有 proof。模型的 `proofDoc` 抽象这项已绑定到真实目标 stamp 的生产者事实，不是新增 wire 字段。
- Node 冻结原共享集合和读版本；catalog、pins 及安装新版本前后都核当前 owner、请求、选择／共享 epoch、精确目标、兄弟文档和版本。最终同 origin 的同页及新 HTML 均可通过，跨 origin／新标签／activate 等不继承。
- 每次新的 RPC、结束或 owner 失效都使旧 proof 不再可用。取到新正文不会给 CU 授权，也不会将 CU 改回运行态；旧文档不可借新 grant。

模型允许一个外部变化落在各等待边界，包括 Stop、owner/SID/RID 变化、选择／共享 ABA、外部导航、兄弟文档、共享集合、grant／sourceRevision 和后续 RPC。读取动作需再次满足当前事实；已先合法读入的历史资料不因后来撤销而假装不存在。

## 实际检查

最终 `run-02` 的 11 个配置全部符合预先登记的命名预期，输入前后无漂移：

| 配置 | 预期与实际结果 |
|---|---|
| `safety-all` | 16 项不变量检查完成，无违反；生成 3181 状态、2583 个不同状态，156 个初始状态 |
| `witness-same`、`witness-new` | 各取得预期的可达性反例，证明不是“所有读取都拒绝”而空通过；两条路径确能安装新只读版本 |
| `negative-origin`、`negative-selection`、`negative-sharing`、`negative-target`、`negative-siblings`、`negative-membership`、`negative-stop`、`negative-cu` | 分别删除对应模型保护或故意恢复 CU，各命中预登记的具体安全不变量；不是任意工具错误都算负控通过 |

安全配置退出 0；两项可达性见证和八项故意破坏的负控退出 12，均核对了实际不变量名称。单 worker、最大堆 512MB、单项上限 60 秒，实际每项约 1 秒。TLC 建议使用吞吐优化 GC 的性能 warning 保留在原日志中，未隐藏。

Root 独审时发现并补齐了 grant 的实际扰动；另将 Native 生产 proof 的选页及 owner 条件与真实代码对齐，避免将“用户在 Native 已验证后才切换”的迟到反例错误建模为“Native 在失效 owner 下仍签发有效 proof”。较弱的第一版模型及工具前置错误原件保留，不作为最终代码漏洞证据。

## 复跑

在本目录使用有效的 TLA+ tools Jar，例如：

```text
java -Xmx512m -cp <tla2tools.jar> tlc2.TLC -workers 1 -config BrowserReadScopeHandoff.safety-all.cfg BrowserReadScopeHandoff.tla
```

其余配置改用同前缀的相应 `.cfg`。本次复用已有 `tla2tools-cbd.jar`，SHA-256 为 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`，固定 Java SHA-256 为 `2be49ef29a019945efd670be3abb23353edd683e8cd187cd899782c97ba3c96c`。起初指定的另一 Jar 实际无效，已保留错误和工具修订凭证，没有将类加载错误算模型反例。

源码及 11 配置从最终 `run-02/input` 逐字复制到本目录，哈希逐一匹配；原日志、工具修订、预登记、命名反例和发布收据在 `.artifacts/core-repair-20261129/formal-read-scope-b-v1/`。

这是有限阶段、单次外部扰动的抽象检查，不是整个 Agent 的程序证明、网络可用性或网页业务验收。Native producer 的真实身份校验另经源码审查；真实 Host／Client、Chromium 与模型多轮结果见[导航验证记录](../docs/reviews/2026-11-29-navigation-readback-validation.zh-CN.md)。

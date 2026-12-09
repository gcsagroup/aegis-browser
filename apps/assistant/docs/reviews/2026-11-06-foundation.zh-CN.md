# 首轮底座对抗审查

日期：2026-11-06。分支：`codex/assistant-foundation`。基线 HEAD：`11bdd8698f63e572315cac917fbf83daf6a6f89c`，助手代码仍为未提交新增内容，以下结论同时绑定文件摘要与实际日志。

用户要求每一步尽量做对抗审查。本轮两位独立审查者分别负责运行／Client／测试事实边界，以及共享／文档／取消／恢复规则。主 Agent 自行复核源码和反例后修改；两位审查者随后独立复查修复。全程未修改官方 DSH 包，未启动浏览器。

## 结果

3 项确认问题已修正，1 项冷恢复验收缺口已补充；复查未发现新的必须修复项。最终自动回归 **14/14**，包括 11 个页面测试、1 个产品入口加载测试、1 个 Host／Client 集成测试、1 个缺少模型适配器启动失败测试。

### R1／P1：Client 的 Node 装配不能用于 browser 路径

发现：原 `src/client/client.ts` 静态导入 Connection／Gateway 的 `/client` 出口，手工创建 Context 和安装协议服务。测试选择了 `node` ESM；真实 `browser/default` 选择的却是 `window.__ModuleLoader__` 注册工厂。仅注入 File Upload 和 Session Controller 没有覆盖这个差异。

主 Agent 使用保留的旧编译产物、Node 的 browser 条件解析复现，实际失败是：`installConnection` 没有对应 ESM 导出。记录：`.artifacts/reviews/assistant-foundation-2026-11-06/browser-entry-before.log`。

修正：产品入口改成普通 Cordis 插件，仅依赖官方 Client 图已经提供的 `connection`／`sessions`。不在产品插件内新建 Context、安装协议或加载工厂；所有 Node 测试装配移到 `tests/support/client.ts`。新增产品入口的 browser 条件加载回归。

复查：运行审查者独立重跑该加载用例通过，并检查了源码边界。它证明本次入口的条件导出问题已消除，**不证明正式 WebUI 模块图已经启动**。

### R2／P2：共享撤销只在读取结束后发现

发现：原 `capture` 先保存 A、B 名单；读取 A 时移除 B，A 返回后仍调用 B，最后才报 `source-changed`。移除正在读取的页面时，桥收到的父 signal 也不会变成 aborted。

独立审查者与主 Agent 都复现了反例。主 Agent 对旧编译产物得到：`calls=[A,B]`、`signalAfterUnshare=false`、最终 `source-changed`。记录：`.artifacts/reviews/assistant-foundation-2026-11-06/context-before.log`。这是本地调度和取消缺陷，没有据此声称发生真实页面数据外泄。

修正：每轮页面准备使用独立子 signal；共享版本变化同步取消该会话的准备，每次派发前检查 signal。桥忽略取消时，准备仍能结束并丢弃晚到结果；结束后清理读取记录。没有调用或复制 DSH 聊天停止状态。

复查：页面审查者独立跑了当时的 10 个页面用例和额外内存探针：同会话并发捕获都取消，另一会话继续；父 signal 不被反向取消；晚到成功／失败无未处理拒绝；读取记录清理；调用方主动取消不改变共享选择。主 Agent 将会话隔离与晚到结果也加入持久回归，最终页面用例为 11 个。

边界：准备 Promise 结束、子 signal aborted 不代表原生 I/O 已释放。实际桥仍须验证资源清理与授权撤销。

### R3／P2：测试载体未释放 Host 所有的 Peer

发现：原测试用 `host.connection.createPeer()` 建立载体，仅调用 Client 的 dispose；Peer 属于创建它的 Host Context，并不会因此自动释放。新建载体时旧 Peer 仍存活，所以当时只能证明 Client 释放没有直接停止 Host，不能把它等同于连接身份撤销。

修正：测试载体明确暴露官方 Peer 的 signal／dispose。集成测试分别验证：释放视图引用后运行继续；关闭 Client 后释放 Peer；撤销后的同一合法 RPC 被拒绝为 `gateway/peer-disposed`；新 Peer 连接后还能看到并停止原任务。测试替换和退出时均清理载体。

复查：运行审查者检查了官方 Peer 所有权和更新后的清理、拒绝调用与重连断言。该结果仍限于进程内载体，不外推真实 socket 或 IPC 断线行为。

### V1／验收缺口：历史可读不等于冷恢复后可续聊

发现：原测试重启 Host 后只 retain 原会话、比较历史，未继续发送。

补充：现在重启后继续在相同 session id 发送第五轮，检查提供方实际收到原用户消息、已完成的助手回答及新消息；同时保留重启前后日志一致、重启不重放输入的断言。

复查：运行审查者核对了第五轮路径与断言。运行中异常退出恢复仍未验证。

## 架构决定与后续门槛

本轮决定见 [ADR-001](../ADR-001-runtime-ownership.zh-CN.md)。当前没有发现另造模型循环、聊天主库或运行终态的迹象；Host 确实调用官方服务。

仍须后续单独验收：

- 官方 ModuleLoader 的完整 Client 图、静态资源与真实 WebUI 启动。
- 公司模型服务；当前模型仍是明确标识的受控测试提供方。
- 原生授权与文档桥、按 Profile 的进程宿主和物理载体。
- 真实网络／IPC 断线、运行中异常退出与恢复。
- 可信链接创建原因，排除脚本弹窗；不要仅凭 opener 自动共享。
- 活 DOM 的正文版本与捕获时刻；document id 不是每次 DOM 变化的内容版本。
- 已绑定标签上的显式新建对话与换绑；不要用关闭再重建标签关系模拟，避免撤掉其他会话的共享。

## 最终证据

- 主 Agent 最终执行：`pnpm test`，构建及 14/14 回归通过；日志 `tests-after.log` 位于上述审查产物目录。
- 独立运行审查者实跑 browser 条件加载 1/1，其他集成结论来自代码检查与主 Agent 日志；没有声称独立跑完全部回归。
- 独立页面审查者实跑 10 个页面回归及并发／晚到结果等探针；之后新增的持久并发用例由主 Agent 纳入最终 14/14。
- 本轮依赖未改动，仍固定 DSH `0.2.2-rc.1`；原生代码和构建版均未改动，尚无新侧栏的用户验收。

关键文件 SHA-256：

| 文件 | 摘要 |
| --- | --- |
| `src/client/client.ts` | `A46BCB5249FF56D41606CD0038D5CD2ECDB4CC289E542CC05EE5F1C2056E5390` |
| `src/browser/context.ts` | `4F6D2E2E5E1377B2FB72AC780D9E25B1BD09F282384B2C7D9712702FC74FBC4F` |
| `tests/host-client.test.ts` | `AB4C9B278D3CB181C2642B630D847D1D857B50D5ADD05A0FF638E984B2624E5B` |
| `pnpm-lock.yaml` | `AFCE2E51F431AE4EE72075991F0039E6461E9144EDEFAB6D9E644ED0642E8A15` |

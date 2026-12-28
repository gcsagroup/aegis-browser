# GuidePreemption 有限模型审查

本模块只抽象已批准的即时引导合同：正式admit后取消当前sampling/未派发准备；已接管工具保持原turn信号并真实结算；迟批准与迟模型块不能变成新事实；官方Inbox在同turn claim/append一次，Stop不自动续旧工作。

2026-11-28建模时C补丁尚未冻结。**模型不是已安装SDK源码证明。** 抽象epoch映射step对象身份；保rc.1真实可见text/reasoning prefix，不提交未完成tool-call。A的owned代表channel排队/发送责任，不断言物理输入必然发生。

7配置结果：3正向自然exit0，4故意故障自然exit12并精确命中预登记不变量；最大2,735 distinct states。run-01原输入、SANY/TLC、exit及反例保留于 `.artifacts/acceptance-feedback-20261127/guide-formal-a/`。没有修改旧AgentExecution/AgentInbox或产品，也未下载工具、运行Native/模型。

安全检查不依赖网络公平。两个推进性配置明确假设无Stop、适配器与准备合作取消、已派发请求最终有真实ACK、宿主继续调度及新回答结束；不证明真实时间上限、外网/Native必返回或所有工具都即时让位。1SID/1guide/2旧调用不覆盖多会话、连续引导、冷恢复、附件或UI。

完整映射、逐配置原结果、工具身份和未覆盖边界见仓库根 `.artifacts/acceptance-feedback-20261127/guide-formal-a/source-mapping-a.zh-CN.md`、`raw-audit-a01.json`。C源码冻结后需追加实际patch定位；届时若实现与模型不同先报告差异，不能为了形式通过调整业务事实。

## 2026-11-28 冻结实现补核

上文“尚未冻结／待映射”保留为建模时点记录。现已独读 C `implementation-freeze-c-v2.json` 的14项当前输入、两份标准pnpm patch及实际安装 loop/pipeline，字节逐项匹配；正式源码映射与限制见 `.artifacts/immediate-steering-20261128/guide-source-review-a-v1.zh-CN.md` 和 `guide-source-mapping-a-v1.json`。本次无新增合同阻断，没有修改模型／配置或重跑未变TLC。

实际 `prepareRequest` 仍原 turn signal 等待合作返回；随后先保存已 claim 原消息，再跳过被 guide 取代的旧采样。模型未显式刻画该准备 await，不能声称可强杀不合作 hook。Native 请求进入 channel 排队／发送责任后保原 signal，guide 不取消／抛弃 ACK；已派发 program executor 的历史子调用也不在本次 propagation／有限证明范围。既有 core v2 5/5是dist48配新内核的受控Host/Client，后续新snapshot构建／Native／真实侧栏需另验，尚不称产品完整通过。

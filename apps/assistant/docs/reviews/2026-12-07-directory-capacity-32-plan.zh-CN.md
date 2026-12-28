# 共享目录 32 页阶段方案

范围：接通超过 10 页的共享目录，暂取每窗口每会话 32 页。32 是本轮验证候选，须经过真实 Native 和字段压力验证，不能仅凭序列化测算宣布通过。目录不等于正文；不更改 CU、关页、单批 proof、正文长度、扫描或 DSH 压力保护，也不添加累计 10 次正文限制。

## 事实与责任

- Native 负责实际成员、文档与授权边、目录修订号；新能力必须同时声明 sharedDirectoryVersion=1、sharedDirectoryLimit=32，并依赖 v3 引用及窗口会话能力。旧 Native 仍是 10。
- Registry/SessionService 只投影 Native 确认的成员，上限来自已验证能力；普通新建、手动共享与任务补充均使用该目录限制，不能乐观假共享。当前不可读成员仍在 UI 目录，正文工具只列可读来源。
- NativeClient 冻结本 RID 的完整可读来源和原始边；模型按需分页发现并读取。新增成员只属于后续 RID；撤销目标会拒绝，不能毒化其他原目标。
- Host/官方 DSH 维持原来的轮次、取消与持久事件。传输只压缩重复载荷，不接管权限或运行状态。

## 原子冻结

记录每个候选来源所属 context 在刷新时的 Native catalog revision。每次 context/reference-scope 仍至多 10 个，串行收集完整原始 grant。任何批次拒绝则整次冻结失败，不省略目标。原始集合、本地 membership symbol 和所有 context 代际不变。

已有 lease.ready、view 校验与最终完整 proof 核对之后，直接再次取得所有相关 Native catalog，要求各修订号与候选一致、并非 INT_MAX；不依赖异步 Changed 通知。最后同步检查 binding/lease/view/本地身份，才设置 prepared。中途变化拒绝本次准备并保留草稿，绝不重放输入操作、续权或默默只冻结前 10 页。审查确认：严格的“全部 baseline → 全部 proof/lease await → 全部 closing”存在共同截面，无需新 Native RPC。某窗口在自身 closing 之后的撤销属于冻结后变化，由原目标 edge 校验拒绝。origin 即使没有可读页，也须在冻结本地候选的同一同步段记录修订号，不能等远窗 await 后才读取。

## 状态载荷

view/open 空 body 不变，用可忽略 header 选择 compact-v1；View 只保存编码选项，旧客户端默认完整格式，新客户端也能读取旧服务器格式。三个出口（watch、state/share/new、现代 create）统一纯投影省略重复 sharedTabs。内部 state 完整保留；document/captureDocument 各自身份和 null 不合并。Client 严格区分格式、从验证后的 tabs 重建共享数组，并按明确目录能力验上限；未知/不成对能力拒绝。

兼容边界：未 opt-in 的旧 View 始终获得完整结果，不在写操作提交后因编码而返回假失败。旧脚本只承诺原 10 页范围；超过 10 页需更新脚本，不宣称旧 UI 可显示 32 页。新 HTTP carrier 在公开接口前将 compact 还原完整形状，现代 create/应用二次解析也需通过。远窗选择本身仍最多 10，但满 10 个远窗引用不应阻止继续加本地页；本地和远窗总额才受 32 限制。

## 验证与停止线

先保留红例：旧 10/新 32、33 拒绝且旧集合保留；11/32 完整冻结、10+1 proof、不偷读正文；冻结前后 ABA/撤销重加/饱和/Surface 代际/Stop/同 RID 竞争；目标撤销与无关撤销分开。保持旧协议及 CU/close >10 拒绝。

传输覆盖默认 legacy、opt-in compact、旧 server fallback、view 隔离和三个出口，保持截图身份负例；用实际编码字节重算长字段 32/64/128/256，仅 32 进入本阶段容量签核。

标准 JS 构建及相关测试、标准 Native 增量构建及原生容量/权限回归分别记录。真实 Aegis 侧栏用 Ollama 主 Key Flash 低思考测试 >10 页发现与非首屏指定页正文、换页/取消共享/下一轮、完整窗口截图。全部原证据保留，独立审查通过后只签本阶段。其余目标不扩入本阶段，不额外打包。

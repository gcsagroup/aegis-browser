# ADR-027：请求压力估算与历史计价协议分离

状态：方案经独立审查后实施；真实验收结果另见同日压缩报告。

## 问题与取证

真实 Aegis + Ollama 的隔离 Profile 中，连续中文材料在 Flash 下完成，发送时改用 OSS。为低成本触发压力，测试把客户端声明窗口设为 Flash 64K、OSS 32K，服务真实窗口分别为 1M、128K，并在报告中分开记录。

固定 DSH rc.1 在 request/header 改变后正确舍弃旧模型 usage，但退回字符数除以四。离线重放正式 Session 得到旧头压力 32322、新头 15588；目的 32K 的阈值 22937，故未压缩。真实 Ollama 返回 HTTP 200、stop 和 prompt 33320，SDK 随后按测试声明预算映成 CONTEXT_WINDOW_EXCEEDED。此例证明客户端压力检查遗漏，**不证明服务拒收或真实 128K 超限**。原始用例 `cp-p01` 与失败回归 `test-v22-red.log` 均保留。

官方 rc.5 尚未提供可配置文本 tokenCounter；Ollama 的 Anthropic 兼容文档也明确不支持 count_tokens，不能假装已做服务精确计数。[DSH 实现](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/llm/token-meter/src/estimate.ts)、[Ollama 支持范围](https://docs.ollama.com/api/anthropic-compatibility)。

## 决策与职责

沿已有 TokenMeter 的 `tokens` 与 `heuristicTokens` 分离，采用两个配套且锁定的 pnpm patch，不另建执行内核、历史库、队列或压缩循环。

```mermaid
flowchart LR
  J[正式 Session 日志] --> M[唯一 TokenMeter]
  M --> H[旧 heuristic / shadow 协议不变]
  M --> P[请求压力：UTF-8 字节估算与原 usage 锚]
  P --> C[原 BasicCompaction 阈值与安全区间]
  C --> S[原摘要、收缩检查和检查点事务]
```

- TokenMeter 接收正式 Session 和拟议请求头，输出请求压力与节点价。文本、reasoning、工具参数、系统文本和工具 schema 使用 UTF-8 字节数除以四的估算；附件仍先走已有实际投影，视觉价格只计一次。
- 这只是无精确 tokenizer 时的估算改进，不能称为所有模型的精确 token 数或安全上界。该方法已有成熟开源实现参考：[Codex 字节估算](https://github.com/openai/codex/blob/6b36f44a934e7f73132781230186114521ddbb4a/codex-rs/utils/string/src/truncate.rs)、[NVlabs SoL-Pi](https://github.com/NVlabs/SoL-Pi/blob/main/src/sol-pi/extensions/online-context-compact/extension.ts)。不引入模型名称权重、题目特例或语言关键词。
- 同一 canonical envelope 才允许使用服务 usage 的门保留。跨模型的旧 usage 不冒充新 tokenizer 精确计数。有 usage 时，assistant 锚的修正从原始正式 stream 重建，不能拿被 listener 修改的展示消息替代。
- 持久化的 `shadowedTokenCount`、`heuristicTokens`、纯 estimate、所有 projection schema 与算法保持原样。新增修正仅存在可丢弃缓存；冷恢复重建，旧压缩与 prune 日志不混用计价单位。
- 旧公开 `estimateMessage` 的语义不变。显式新增 `estimateRequestMessage`；Basic 的摘要收缩比较同时切到该方法，避免把旧 summary 估价与新 source 估价混比。
- 固定两包的 patch、锁文件、实际 bundle 和声明文件哈希。启动与标准构建都校验配套版本；不允许悄悄退回旧方法。

## 未采用的方案

全局替换 chars/4 会使旧 summary/prune 的 shadow 数字与新投影混单位，重建投影缓存也无法修复，故不采用。只在发送前依据上一模型 usage 强制维护则新增发送生命周期分支，且不能根治工具头变化和中文估算偏低，故不采用。

不扩大容量、不提高摘要重试、不删除当前轮保护，不恢复无限溢出重试。压缩仍由 DSH pre-step 与实际换模型请求前触发；菜单调节本身不请求摘要。

## 压缩时机

本轮不新增后台并发压缩。现有 pre-step 已覆盖任务中的步骤边界；官方 `compactNow` 可执行空闲维护，但有正式串行、取消和 FIFO 条件，且强制缩减策略不同于普通压力策略。直接接在 turn/end 回调或 fire-and-forget 会引入新的竞争。

回答后整理可以后续评估，但应先证明等待收益，不能每答完无条件调用。真正并行的候选摘要还需准确前缀、历史版本、切模型、Stop 与成本的完整协议。[调研及固定源码](../reports/2026-12-02-compaction-followup.zh-CN.md)。

## 验证边界

必须同时验证：原失败回归、真实 Native 压力场景、真实容量对照、停止与迟到结果、冷恢复、旧 shadow/prune、raw stream 锚、图片与文件价格、ASCII/中文/emoji/JSON，以及摘要实际收缩。缓存率只取服务 usage，不用压缩估算伪造。

限制：70% 余量并不能保证任意 tokenizer、单次超大输入或不可安全缩减的活跃任务永不超限。此类输入应诚实失败并保留历史，不能靠压缩当前用户问题或夸大服务容量来过测。

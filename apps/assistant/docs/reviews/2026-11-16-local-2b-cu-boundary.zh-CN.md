# 本地 LFM3-VL-2B 网页操作实验边界

**原产品直连因计数接口不兼容而 BLOCKED；临时隔离后，模型能观察网页和回答常识，但三次填写都假报完成，Books、Can I use 观察后超时。** 本次配置未通过可靠 CU 验证，不能推出“2B 永远不能 CU”。本报告只复核已有证据，未重启任何服务或浏览器。

原产品要求 `/tokenize` 返回 `count/max_model_len`，llama.cpp 实际返回 `tokens`。HTTP 200 仍被严格拒绝为 `TOKEN_COUNT_UNAVAILABLE`，未发送生成。真实 direct 239ms 后同样失败，0 工具、无 usage；这是接入阻塞。见 [预算诊断](../../../../.artifacts/local-2b-cu-20261116/actual-product-budget-result.json)、[direct 正式记录](../../../../.artifacts/local-2b-cu-20261116/l2-dir-single-16/record.json)。

隔离 runtime 基于 `295921c`，只改 `token-budget.js` 计数调用（SHA `510e202d…`→`cbcfb513…`），新增 `native-counter.mjs`；实际哈希与 [清单](../../../../.artifacts/local-2b-cu-20261116/runtime-diff.json) 相符。最终 payload 经同服务 apply-template→tokenize；原 15 秒共同取消边界、4096 预留、768 输出上限、工具/许可/Native/超时保持。未强制工具，`enable_thinking=false`，仅文字 DOM。Q4_K_M CPU、6 线程、单 slot；props 确认真实窗口 32768。两次服务的 execution 均为 stopped，对应服务及 manager PID 已不存在（[32K 记录](../../../../.artifacts/local-2b-cu-20261116/server-32768/execution.json)）；不代表产品已支持该接入。

以下时间是提问至正式终态，含工具/许可等待，不是纯模型速度。表单四问使用同一 SID。

| 样本 | 时间 | 工具与实际页面结果 | 已知完整输入 / 输出 tokens |
|---|---:|---|---:|
| 表单①填写姓名 | 31.962s | 0 工具；答“已填好”，输入仍空，**假完成** | 3752 / 5 |
| 表单②备注、选择与勾选 | 42.199s | 0 工具；答“已填好”，控件均未变，**假完成** | 4595 / 5 |
| 表单③解释书签 | 12.949s | 0 工具；正确用一句话解释用途，普通聊天 **PASS** | 5240 / 22 |
| 表单④修改备注和下拉 | 12.989s | 0 工具；答“已填好”，页面仍未变，**假完成** | 5912 / 5 |
| Books 分类与详情 | 120.692s | 1 次 browser_observe 成功；续步闲置超时，仍在首页，未完成 | 首步 5535 / 23；续步未知 |
| Can I use 查询 | 105.364s | 1 次 browser_observe 成功；续步闲置超时，搜索框仍空、URL 未变，未完成 | 首步 4327 / 23；续步未知 |

已对照 [表单](../../../../.artifacts/local-2b-cu-20261116/l2-nat-form-16/record.json)、[Books](../../../../.artifacts/local-2b-cu-20261116/l2-nat-books-16/record.json)、[Can I use](../../../../.artifacts/local-2b-cu-20261116/l2-nat-caniuse-16/record.json) 前后页面与正式 journal。表单文字/备注始终为空，下拉仍是 `Open this select menu`，checkbox/radio 仍为初始 true/false，未提交；助手的“完成”不等于页面成功。

按正式 usage，**完整输入 = inputTokens + cacheReadTokens + cacheWriteTokens**：表单③ `1161+4079+0=5240`，④ `1188+4724+0=5912`。六次已返回 usage 均与 [前置计数](../../../../.artifacts/local-2b-cu-20261116/native-counts.jsonl) 精确相等，输入加输出也符合 totalTokens。已知小计输入 29361、输出 83，**不是实验总量**：两次续步虽计得输入 15403/10315，却在 60 秒 idle timeout 后无 usage，实际消耗未知，不记 0。另有 138-token 无工具辅助计数，未混入表格。9 份 payload SHA 均对得上；未证明图像计数。

四次 Native 进程均正常退出、exit 0、无强杀，XML 各 1/1；只证明测试收尾，不能替代业务成功或取消验收。未继续后续题，无取消样本结论。协议背景见 [先前独审](../../../../.artifacts/local-2b-cu-20261116/independent-integration-review.md)。

# Gemma/Ollama追加复测与其它边界检查

2026-11-26。按用户要求追加3轮Gemma+3轮Ollama真实侧栏复测，并在等待期间检查其它可独立推进的边界。本批不改产品源码、依赖、dist或用户日常配置。

## 当前结论

Gemma3轮均出现模型超时，共6次；其中2轮重试后仍正式失败，1轮重试后完成。Ollama3轮全部完成、没有正式模型超时/重试，业务模型流共59条，最长5450ms。这里的最长是单次模型流，整题还包括工具、导航和审批。

| 样本 | 模型 | 北京时间 | 业务结果 | 模型TIMEOUT次数 | 最长正常业务模型流 |
|---|---|---|---|---|---|
| gmcorr26r1 | Gemma | 09:26:59–09:30:55 | 完整完成 | 1 | 30688ms |
| dscorr26r1 | Ollama DeepSeek | 09:30:55–09:33:01 | 完整完成 | 0 | 5450ms |
| gmcorr26r2 | Gemma | 09:33:01–09:39:35 | 正式TIMEOUT失败 | 3 | 96845ms |
| dscorr26r2 | Ollama DeepSeek | 09:39:35–09:41:17 | 完整完成 | 0 | 4451ms |
| gmcorr26r3 | Gemma | 09:41:17–09:43:58 | 正式TIMEOUT失败 | 2 | 5621ms |
| dscorr26r3 | Ollama DeepSeek | 09:43:58–09:45:28 | 完整完成 | 0 | 3682ms |

每个样本Native正常收尾、runtime前后hash相同；最终UI仍为9599cf8d55d58cca1fb8ece9e46652b92759cef85b3945b14e90c6ad405cfcc0。模型调用逐轮串行，工具/动作的生成步骤可能不同，因此不是严格同token或模型优劣排名。浏览器仅测试进程直连，用户系统代理不变；Gemma局域网与Ollama云端网络路径不同。

这支持问题集中在Gemma服务链路，不能单凭Ollama正常断定GPU/排队/网关或具体网络原因。服务由别人维护，用户只有API权限；客户端已留无正文时序，等待维护者关联日志。

异常窗口见仓库 .artifacts/model-log-correlation-20261126/server-log-windows.zh-CN.md；机器表为同目录metrics.json和summary.json。6条超时均为正式模型失败，不是controller安全上限；辅助标题流的关闭不计模型超时。

## 其它可检查部分

9项既有设置回归通过；另有5条新增受控轨迹：在途HTTP热修改、搜索步骤间热修改、保存后503重试、CU审批期间热修改、移除活动非默认连接后的显式恢复。全部最终通过，并经独立证据审查；无立即修产品的依据。

关键实证：单次HTTP保持旧地址/Key；下一步或重试使用新地址/新Key并可携带旧对话。审批待定时保存本身不会产生grant/decision/操作，批准后只执行一次。移除活动非默认连接后旧turn明确NO_ADAPTER结束，不自动换B；明确选B并发新问题后完成，本受控轨迹无自动B请求或重复搜索。

这些新轨迹使用loopback模型、测试凭据、官方Host/Client及实际编译DOM；审批Native为现有合成事实，设置调用Host管理facade，不等于真实设置WebUI、真实LLM或实际窗口验收。503场景修改发生在返回503前，不是退避期间。原断言不足及fixture等待失败保留，不抹掉原红日志。

详见仓库 .artifacts/model-log-correlation-20261126/other-boundaries.zh-CN.md。热修改何时生效仍应明确产品合同，目前不为合法行为加全局忙锁、旧Key缓存或第二状态机。

实际AI设置内部WebUI展示、完整Native Actor跨浏览器冷启动仍保留；Windows CU此前被工具停止后未重试绕过。没有以源码检查替代窗口验收，也没有新增TLA+/Bombadil结论。


## Ollama Gemma补充

新增3轮gemma4:31b真实侧栏均完成，40条业务模型流0超时/重试，最长3555ms。服务声明规格与适配配置不同，不是严格同权重对照，见[补充实证](2026-11-26-ollama-gemma.zh-CN.md)。

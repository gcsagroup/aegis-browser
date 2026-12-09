# Ollama Gemma补充对照

2026-11-26。用户问“Ollama Gemma呢”，此前Ollama测试仅DeepSeek，本批新增Gemma。实际已认证GET /v1/models返回25个模型，其中Gemma仅gemma4:31b，目录证据在仓库 .artifacts/ollama-gemma-correlation-20261126/catalog.json。

## 真实链路结果

模型gemma4:31b，API https://ollama.com/v1。复用同一实际Aegis侧栏cu-round任务：Selenium跨页点击返回、四字段填写禁止提交、设置跳转ACK/返回。3轮各独立Profile串行执行，产品/依赖/dist未改；测试controller仅替换模型ID、mode/seed/验证标签，任务正文不变。用户实际设置及系统代理未改，测试浏览器进程仍独立直连。

| 样本 | 北京时间窗口 | 业务模型流数 | 最长业务模型流 | TIMEOUT | 重试 | 任务 |
|---|---|---|---|---|---|---|
| ogcorr26r1 | 10:00:16–10:01:33 | 13 | 3555ms | 0 | 0 | 完成 |
| ogcorr26r2 | 10:01:33–10:02:44 | 14 | 2337ms | 0 | 0 | 完成 |
| ogcorr26r3 | 10:02:44–10:03:54 | 13 | 3174ms | 0 | 0 | 完成 |

合计40条业务agent流、全部终结，最长3555ms，0模型错误/重试/TIMEOUT。每轮3个正式turn均completed，真实DOM对应结果通过。设置内部WebUI控件不是本批验收内容，只有跳转ACK/返回。

实际官方Profile保存Ollama路由，并核UI显示gemma4:31b；没有把本地Gemma或DeepSeek混算。每轮Native正常退出，runtime前后相同，也与前批本地Gemma/Ollama DeepSeek的完整runtime及原生文件身份相同。UI SHA256 9599cf8d55d58cca1fb8ece9e46652b92759cef85b3945b14e90c6ad405cfcc0。原始stages/journals/progress和facts分别在real-样本与rcu-样本目录，metrics.json为本批聚合。

## 与前批一起看

| 组合 | 真实侧栏轮次 | 有超时的轮次 | 最终任务 |
|---|---|---|---|
| 本地Gemma，服务声明26B-A4B uncensored FP8 | 3 | 3，共6次TIMEOUT | 1完成、2失败 |
| Ollama DeepSeek | 3 | 0 | 3完成 |
| Ollama gemma4:31b | 3 | 0 | 3完成 |

本批Ollama Gemma没有出现同类停顿。后续应重点核对本地Gemma的部署、网关、网络与请求配置；前批异常的09:27–09:44北京时间窗口仍适用。

边界：服务声明的模型规格不同，未核实底层权重字节/版本；本地Gemma走company-provider精确计数前置，Ollama走用户配置官方PiAI路由，输出限制等参数也不同。本批不是严格同权重/同HTTP载荷实验，不能单凭结果断言服务器内部故障或比较模型质量。需要维护者对齐既有异常时窗里的排队、生成、转发与取消记录。

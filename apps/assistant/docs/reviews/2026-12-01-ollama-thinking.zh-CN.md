# Ollama Cloud 思考档位识别：修复与验收记录

日期：2026-12-01。分支：`codex/assistant-foundation`。基线 HEAD：`e77937677116a368a53136feef5a4c755283087d`，工作树另有前序改动；本文只记录本轮 Ollama 思考能力修复。

## 结论

已补齐当前 Ollama Cloud 连接的能力发现、正式配置保存、侧栏展示和实际请求链路。复用固定的 DSH `0.2.2-rc.1` 与 Pi `1.5.0`，未修改安装包、模型执行循环、传输、取消或恢复机制。

相关自动回归共 140 个不同用例已核实关闭；两组真实 Aegis 侧栏多轮以及一组 4 轮刷新恢复测试完成。这里只验收本轮模型能力与控制链路，不等于整个浏览器助手完成产品验收。未操作用户正在使用的 Profile，没有 Git commit。

## 问题、依据与修改

| 问题 | 已确认依据 | 本轮处理 |
| --- | --- | --- |
| 模型支持思考但侧栏未识别 | 已有 `/api/show` 补查仅提取容量与图片能力；静态目录没有这些精确模型 | 既有发现入口读取并验证 `thinking.values/default`，已有容量也不能跳过这项查询 |
| DSH profile 只有提供方级默认，三模型默认不同 | rc.1 的公开 `LlmAdapter` 模型信息能承载每模型 `defaultEffort`，Pi profile 无此字段 | 在公开 adapter 元数据边界补默认信息；官方 runtime 自行填默认、校验和冻结请求 |
| 补 `off: none` 可能把未选档位也变成关闭 | Pi 标准兼容分支会在省略档位时读取 off 映射 | 服务默认单独持久化，交给官方模型元数据；不修改请求 controls 来伪造用户选择 |
| 换模型会带入前一个模型的开关状态 | 原模型菜单跨模型复制 binary effort | 新模型不携旧模型 effort，使用新模型自己的服务默认；用户明确调档仍发送时应用 |
| 更换插件入口后旧连接可能被 Loader 跳过 | ConfigEditor 的旧 patch 带官方插件名，新 base 名称不同 | 只迁移两个确切旧入口名；同官方 `package.json` 锁、原子写，保存原始 patch 备份 |
| 仅以可显示默认作为来源会丢失 false→true 刷新 | 不支持思考时无可显示 reasoning，下一次容易误认为手动配置 | 私有元数据保留已验证 off 默认作为服务来源；无思考能力时不向前端伪造控制 |

配置保存时由 Host 再读取精确服务的元数据，不信任前端提交的能力声明；不根据模型名称、关键词或正则猜档位。可选元数据读取有现有大小、并发和请求预算，失败不将未知当作不支持，不删除已保存凭据。

## 谁负责什么

- `host/ollama-thinking.ts`：把服务声明转换为 DSH 已支持的明确档位和 wire 值。Boolean 的 `medium` 只是兼容协议中的“开启”槽，不代表中强度。
- `host/model-capacity.ts`：沿用现有精确官方地址补查入口，输出分离的容量、输入模态、思考元数据。
- `host/model-settings.ts`、`model-providers.ts`：由官方 settings 在同一事务内保存模型 profile 与每模型服务默认；credentials 仍由官方服务保存。
- `host/model-defaults.ts`：在原官方 adapter 外增加一层元数据投影，完整委托八个公开方法，保留原准备好的 stream 与 registration handle。无第二个注册表、执行内核或选择状态机。
- 官方 DSH：将缺省值标记为 `adapterDefaults.reasoningEffort`，保持默认与显式选择的区分，负责请求校验、持久事件、取消和恢复。
- `client/model-picker.ts`：消费正式目录与会话选择，不把旧模型 effort 搬到新模型；既有延迟应用机制继续负责调档后发送。

## 实际能力

| 当前 Ollama Cloud 模型 | 侧栏提供 | 服务默认 | OpenAI 兼容请求值 |
| --- | --- | --- | --- |
| `gemma4:31b` | 关闭 / 开启 | 关闭 | `none` / `medium` |
| `hy4` | 关闭 / 开启 | 开启 | `none` / `medium` |
| `deepseek-v4.1-flash:1017` | 关闭 / 低 / 高 / 最高 | 高 | `none` / `low` / `high` / `max` |

表中能力来自真实 `/api/show`，全部有效值此前已有真实正向 API 验证，本轮又在真实 Native 侧栏使用。未宣称模型输出质量或速度随档位单调提升。

已有连接升级后无需重新添加或重填 Key；在设置中编辑该连接并保存一次，即会补查并保存新的思考元数据。只打开设置不会隐式改写配置或发起推理。本轮不加入冷启动联网自动保存，也不把官方 Cloud 的容量与协议推断套给任意本地或代理端点。

## 实际验证与失败分类

证据根：`.artifacts/ollama-thinking-fix-20261201/`；原始失败日志保留，没有覆盖成成功。

| 检查 | 结果与边界 | 证据 |
| --- | --- | --- |
| 原缺陷回归 | 首次断言得 `undefined`，修复后确实返回服务声明的值和默认 | `tests/model-capacity.test.ts` 新增用例；原始命令输出记录在本对话 |
| 标准构建 | 通过运行时完整性检查和项目原构建入口；没有 Native 源码改动，无需重编 Chromium | `build-final.log`、`build-accepted.log` |
| 相关自动回归 | 首轮 132/140；其中 8 失败归到两份旧夹具，修改前版本也复现。补齐已有 pre-save probe 协议后，两文件 12/12，通过的不同用例合计 140 | `regressions-final.log`、`baseline-test-fixtures.log`、`fixtures-accepted.log` |
| 默认与 wire | 三模型所有有效档位；缺省与显式关闭；不支持档位拒绝；原生默认 origin；冷开；false→true；配置更新/取消后零派发 | `ollama-reasoning.test.ts`，位于上述回归日志 |
| 真实侧栏第一组 | 13 轮：12 completed + 1 主动停止；模型、强度、上下文记忆、拖动与连续调档；同 SID、无异常、自然退出 | `native-v1/report.json`、`journals.json` |
| 真实侧栏换序组 | 13 轮：正式日志 12 completed + 1 主动停止；末轮刷新后仍答出“蓝鲸”。原控制器误要求每轮新增 header，已按官方合同核对 | `native-v3/report.json`、`journals.json`，独审记录逐项复核 |
| 真实侧栏刷新复测 | 4/4 completed；刷新后保持 SID、Flash low、记忆，再切 Gemma 使用自身默认；最终截图成功，无异常，Native 自然退出 | `native-v6/report.json`、`journals.json`、`final-sidebar.png` |
| 实测与源码身份 | 最终 Native v6 snapshot、最终测试 snapshot、工作树 156 个生产源码哈希完全相同；最后阶段只有测试夹具调整 | `product-input-verification.json` |

两份旧夹具的修正没有放宽原业务断言：refresh 夹具先接受已有的 `op:test` 才能测试真正的 CAS 冲突；bulk 夹具严格验证首个模型、固定短消息、实际 `max_completion_tokens=64`、恰好一次 probe，以及完整的 5 次显式目录请求。原目录容量、取消、草稿保留、无会话气泡和完整 80 模型显示断言继续保留。

真实测试中也区分了观察器问题：刷新会更换嵌入页面 target；不变配置允许沿用既有 `request/header`；assistant 来源位于 `data.message.source`；旧截图 helper 捕获的是刷新前连接。这些只修测试控制器，未修改产品来迎合观察器。v2–v5 的失败报告均保留；v6 用修正后的控制器完成刷新正向回归。

侧栏实测使用隔离的真实 Native Aegis 与官方 Host/Client；请求头取正式日志，并非 Native wire 拦截。实际编码另由官方 SDK 受控 HTTP 回归覆盖。所有本轮真实推理只使用 `OLLAMA_API_KEY_2` 对应 Ollama 服务，没有个人 DeepSeek API 或 Kimi 调用。

## 参考与审查

- [Ollama 思考控制发现](https://docs.ollama.com/capabilities/thinking)
- [Ollama OpenAI 兼容语义](https://docs.ollama.com/api/openai-compatibility)
- 本机 CodeBuddy `runtime/providers.mjs` 与 `runtime/model-settings.mjs`：借鉴元数据发现和开关/多档区分，未复制名称兜底或其执行内核。
- 独立方案及实现审查：`.artifacts/ollama-effort-investigation-20261201/default-effort-plan-review.zh-CN.md`、`implementation-review.zh-CN.md`。

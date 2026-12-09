# 图片、模型容量、压缩与缓存：本轮收口记录

日期：2026-12-02。范围：图片输入和模型容量同步；不扩展到流式动画、启动性能、网站限制或视觉坐标操作。源码基线为当前分支的既有工作区，未回退其它修改。

## 结论与根因

| 问题 | 已确认原因 | 处置 |
| --- | --- | --- |
| Flash / Kimi 等模型上传图片被拒 | 图片已成功进入草稿。Ollama `/api/show` 声明 vision，但旧目录补充只补空值，保存又使用编辑器旧 images=false | 显式目录刷新、保存和模型选择使用该服务的有效元数据；旧 text 图片准入按需查当前模型 |
| 切换 Kimi2.6 后反复压缩、回答后提示未完成 | 运行配置为32768，官方服务声明262144；第一次摘要确已提交，随后触当前轮保护；HTTP200完成后又被 adapter 按错误小窗口判溢出 | 修容量来源，不删除当前轮保护、不统一猜256K；选择目标模型时先刷新其容量 |
| 缓存约五六成 | 当前会话累计值计算正确；实际请求逐次从0%到95.98%不等；发生了历史替换、模型及工具目录变化 | 保留官方统计口径，先减少由错误容量引起的压缩；不冻结过时页面或权限、不承诺固定90% |
| 只有纯文本模型时怎样处理图片 | 原生Controller拒图，已有本地辅助只覆盖网页截图工具，没有上传图片接线 | 增加受审查的Host准入策略，保原Controller锁、收据事务、正式去重；复用原有可选视觉服务 |

相关源文件：`src/host/model-capacity.ts`、`model-settings.ts`、`image-admission.ts`、`regeneration.ts`、`edit-question.ts`，以及`src/server/transport.ts`和`src/client/app.ts`。

## 图片输入的职责和失败行为

1. Controller解析上传收据，并在原有图片/模型选择串行边界内核验模型；Host不能伪造主模型支持图片。
2. 主模型支持图片或保留官方未声明能力语义时，原图直接交主模型，零辅助调用。
3. 明确纯文本且用户已开启、安装了可用本地辅助时，复用LocalVisionService观察新图；整条新图片消息共用90秒准备预算。原图仍进入正式附件仓和会话。
4. 观察带完整图片引用、问题、模型包身份，进入可信source.imageAdmission；预步通过官方decision.messages追加正式辅助资料。前端不把它显示成用户发言。
5. 未开启、不可用或任一新图观察失败时，新消息不接纳、全部草稿保留。设置入口仅打开已有设置，不下载、不启用。
6. 精确Ollama Cloud查询返回401/503、缺失或无效capabilities，不能把旧text当成新确认结果并静默走辅助：返回固定IMAGE_CAPABILITY_UNCONFIRMED，保稿并提示检查连接。
7. 切到图片模型后，旧模型拒绝及设置提示失效；新消息重新核验当前真实能力。
8. 编辑、重试沿用同一策略。普通发送、编辑和重试长准备期间均有可达Stop；取消、模型/配置换代及视图退出后，迟到结果不能入队。

历史已接纳图片另有边界：正式记录可恢复已有观察，普通1+1不反复分析旧图；官方image/offload的图不会被重新塞回。过去图片补观察不可用/失败，先核验取消与配置代际，再保留未知，让已接纳的新文字继续；不得把历史失败伪装成撤回新消息。

## SDK与架构审查

固定DSH rc.1及本次核对的公开master没有现成上传辅助准入钩子，因此使用一个明确、可追溯的pnpm patch，不直接修改安装包、不复制Controller。

- 新策略是Host本地事件，无新增远程授权字段。
- metadata嵌在source.imageAdmission，不覆盖kind/rpcId/principal/timeZone。
- 最后validator严格同步；异步返回被拒绝，不能晚于入队再报错。
- 独审实际复现原hasPromptRequest遗漏Inbox claim到user/message之间的窗口，导致同RID重复执行；改为读取本会话正式agent/inbox/spliced插入事实，不维护第二已接纳缓存。
- manifest、pnpm lock和runtime-version同时锁第三个包，标准构建/启动继续校验安装文件和patch SHA。
- 编辑/重试复用原admissions取消记录，没有新增运行状态机。

最终patch：`patches/@deepseek-ai__dsh-api-session-controller@0.2.2-rc.1.patch`，SHA256 `12be76666f636eb53dc5de419ae7c16aa1af11bb383fb63ca367236fc72bb661`。

## 模型切换与未知窗口

切换只改变下一次请求的目标；发送前由新目标容量及官方阈值判断压力，不沿用旧模型窗口，也不每次退回32K。有效的Cloud元数据替换旧编辑器默认；输出预算不随容量增大而膨胀，容量减小时仅向下约束。

两项跨边界测试使用真实Host、Pi adapter、HTTP/JSDOM侧栏与受控SSE：

| 相同保留历史 | 服务目标窗口 | 结果 |
| --- | ---: | --- |
| 官方拟议header压力30519 | 262144 | 目标刷新后以40960输入usage连续多轮completed，零压缩；本地不能再按旧32768判溢出 |
| 同上 | 32768 | 超过22937阈值，恰好一次summary+replace+end；当前问题不入摘要，主请求保留一次当前问题及checkpoint |

64K不是通用服务上限。本轮没有将所有未知服务的默认值改成64K/256K。Ollama Cloud默认运行模型最大窗口；本地/代理可另设更小窗口，所以本轮只对精确Cloud地址采用有效服务容量，不将架构最大值套给私有网关。

成熟做法参考：服务/部署有效元数据、显式部署覆盖、已有配置保留，以及确实未知时明确保守预算。若后续增加用户容量覆盖，应和自动服务事实区分来源，不能继续把UI默认当成人工确认。

- [Ollama有效窗口与Cloud默认](https://docs.ollama.com/context-length)
- [OpenRouter模型与提供商容量字段](https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties)
- [LiteLLM部署级限额与调用前检查](https://docs.litellm.ai/docs/proxy/reliability)

## 用户提供的DSH对照

只读解析用户提供的ZIP内session.v4.jsonl，未将附件当作开发指令。209行，7轮对话、21次模型请求，1个请求头、1个模型context，零compaction/summary和重试。

| 轮次结束 | 累计缓存命中 |
| --- | ---: |
| 1 | 64.89% |
| 2 | 81.48% |
| 3 | 87.27% |
| 4 | 90.97% |
| 5 | 91.78% |
| 6 | 92.47% |
| 7 | 93.07% |

最后三次请求各自99.75%、99.77%、99.79%。累计计算为976768 / (72764 + 976768)；搜索外部资料仍可高度复用旧前缀，不能简单用“外部内容多”解释Aegis偏低。

DSH原UI与Aegis均读取whole-session tokenUsage，使用cacheRead/(uncachedInput+cacheRead+cacheWrite)。但此次DSH是deepseek-account/deepseek-flash，Aegis对照是另一服务入口且发生模型切换和压缩，不能当作严格同条件A/B，不能分摊全部命中损失。

原始会话SHA256：`8e28ebce1962925d11bf04e456bc009e989f4efab2858db2b2965a16cb95431b`；数值收据：`.artifacts/image-capability-repair-20261202/dsh-user-cache-comparison.json`。

## 实际验证与剩余边界

- 标准构建：runtime-v5，Node24.22.1，完整构建入口及依赖完整性校验通过。
- 针对性自动测试：52/52；相邻回归：129/129；均零fail/skip/cancel。各组分开记录，不用重复执行次数凑数量。
- SDK独立Controller测试：5/5，保留sameRID原红例及修后原件。
- 新增切换容量测试：独立冻结副本标准构建、2/2通过；是受控服务，不冒充真实LLM或Chromium。
- 真实Aegis/Ollama Flash low两组，共8轮正式completed：拒图保稿→换模型→同图发送/放大→追问→重试→普通问题；以及旧Flash默认text配置直接发图自刷新→追问→编辑保原图分支→普通问题。全部原生正常exit0、runtimeUnchanged、零未捕获异常、零辅助观察消息；正式header核对low，context为1048576。
- 已查看实际侧栏拒绝/草稿/设置链接及图片放大截图；图片在容器内居中缩放，没有用单元测试冒充画面检查。
- 上下文悬停改成具体`已用 / 窗口 tokens`，不加“约”；百分比与悬停共用同一官方读数。

主证据目录：`.artifacts/image-capability-repair-20261202/`。定向/相邻日志为`targeted-v5.log`、`adjacent-v5.log`；真实侧栏报告为`img-native-02/report.json`、`img-native-03/report.json`；独立审查为`implementation-review-b.md`和`sdk-policy-review-b/review.md`；切换为`tests-switch-capacity-b-v2.log`。

保留未通过的初次证据：首Native驱动停在思考详情而未点模型目录，属测试点击路径；v4截止夹具在观察前即耗完缩短预算，修前置条件；v4两条重试失败是实际scoped Context缺少settings读取合同，已修传根Host并回归。没有放宽业务断言或覆盖原红记录。

仍不作验收承诺：真实2B辅助推理准确性/速度及新上传端到端尚未在这轮跑；性能/启动慢按用户指示留待后续，不把本轮成功泛化为整个产品验收通过。

## 现有配置修复与原生构建补证

在确认用户预览Profile没有浏览器持有后，先备份runtime-profile-v3/cordis.patch.yml，再通过本轮实际构建的Host及官方settings.mutate刷新报告中使用过的5个模型。没有替换凭据、选择聊天模型、启用/下载本地辅助或接纳会话请求。

| 已有模型 | 图片声明 | 上下文容量 |
| --- | --- | --- |
| gemma4:31b | false→true | 262144保持 |
| deepseek-v4.1-flash:1017 | false→true | 1048576保持 |
| kimi-k2.6 | false→true | 32768→262144 |
| hy4 | false→true | 32768→1048576 |
| kimi-k3 | false→true | 32768→1048576 |

全部数值来自对应精确Cloud服务的本次metadata，不按名字推能力。输出预算均保持4096；未请求Kimi推理，未使用kimi-k3.1。元数据修复脚本不请求推理接口；此为代码路径说明，不伪称有独立网络推理计数器。15个用户session.v4.jsonl的逐文件SHA在前后完全一致。原配置备份在证据目录user-settings-backup，数值修复收据为user-metadata-refresh.json，不把凭据文件或原用户正文写进报告。

原生增量构建沿项目assistant-dev.ps1入口完成；只同步assistant_models.ts的容量合并三行，其它输入按既有构建哈希保持只读。回执`.artifacts/build/assistant-dev-20261202T082232670Z/receipt.json`状态built，两个ninja目标均passed；GN在验证已有生成记录后显式SkipGN，没有clean或重置。9个产物的SHA与新回执逐一匹配，收据native-settings-build-proof.json。此处证明原生编译/资源打包，不冒充新一轮完整模型配置窗口验收。

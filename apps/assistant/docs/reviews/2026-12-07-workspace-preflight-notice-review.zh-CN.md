# 工作页预检回执与灰字方案独立审查

结论：可以复用现有 DSH HarnessError 与前端 not-dispatched/resolved 投影，不需新增协议。准入条件是补齐下述已有事件顺序和输入代际门禁；只扩 canonical 与 confirmed、直接复用当前匹配循环仍不够安全。此记录只读代码与原始证据，未改产品、未构建或运行 UI。

## 已确认事实

直接核对 free-b-37 官方事件：姓名30→31、电话45→46、邮箱55→56、备注85→86均为 applied。35次调用使用姓名写入前的旧 ref 填电话，36仅持久化 `Error: Native browser channel: observation-required`，message.isError=true，但没有 event.data.error/name/code 或 meta。40重新观察后，45以同 target/stamp/node/text、新 ref 发起，46成功。

Native `assistant_page_actions.cc:1467` 明确记录 consumed/mismatched observation 尚未派发 Actor；1470返回 observation-required。当前 `workspace-tools.ts` 直接传播异常；当前 UI `execution-records.ts:155` 只接受真正 HarnessError 的结构化 observation-required 为 not-dispatched，其余副作用错误保持 unknown。因此本轮残留灰字不能据此推断电话/邮箱/备注依然填不进去，也不能回头按文字把旧日志改成有结构化证明。

实际安装的 `@deepseek-ai/dsh-llm` 为0.2.2-rc.1。其 HarnessError 构造函数保留 code/name；`dsh-tools/lib/pipeline.js:848` 的 errorInfo 仅对 HarnessError 输出 `{name,code}`，863的 toolErrorResult 将其放入 error.info，交由既有官方工具执行/事件链持久化。重用该通道比自制第二套 tool/result 事实更合适，仍须由正式 Host/Client 测试确认事件最终形状。

## Required：恢复提示必须满足真实顺序及当前输入

现有 `execution-records.ts:376` 的成功匹配只检查同 turn、同 inputEpoch/name/command；没有拒绝结果必须先于新调用的条件。对于 workspace fill 若只新增 canonical 与 confirmed=true，会出现并行 fill 早已发出、其成功结果晚到，错误地消除之后才收到的预检拒绝提示。新分支必须要求：

- 早先记录确实是结构化 not-dispatched，且 `earlier.resultSeq < successfulCall.callSeq`；不能用单纯 callSeq先后或两个结果先后来替代。
- 成功调用 `inputEpoch` 还等于投影当前的 inputEpoch，并与早先记录一致。仅比较两个旧调用彼此相等不够：新人类输入会清空 waiting，但其后迟到的旧错误可以重新把旧调用加入 waiting。
- 同 turn、同工具名、严格验证过的同 target_id/target_stamp/node_id/text 才匹配；ref是唯一允许变化的字段。不得 trim/大小写折叠文本，不能忽略未知键或不合法参数而勉强 canonical。

这些事实都已在现有 TrackedCall 中，不需要新执行账本。应有“成功调用在拒绝结果之前已发出”“新人类输入后两个旧结果迟到”的负例，明确旧记录仍 not-dispatched、resolved未置位，不能只检查最终没有异常。

## 其它必要边界

Host catch 只转换真 NativeChannelError、delivery=refused、code=observation-required。检查取消与原捕获 RID/当前请求仍有效在转换之前；同码普通 Error、delivery未知、timeout、service-lost、control-changed、scope/document错误均不能冒充零派发事实。不要为了灰字把 Native 其它错误泛化为安全重试，也不增加自动重观察/自动输入。

UI canonical 可复用纯 `validWorkspaceActionQuery`/`validWorkspaceQuery` 校验，严格对应当前 schema，再投影掉 ref。保留现有有界解析，超过预算应保守不恢复，并诚实说明未覆盖，不扩大可见数据范围。新 confirmed 仅限本次已验证工作页 fill 的 applied+inputStopped/目标文档回执；不将 click/scroll 的 applied 改成值核对或业务完成。真实 unknown 不入恢复名单，旧记录只标展示 resolved，不改写历史成功。

UI目前在 turn结束后才展示 not-dispatched 的终态提示，复用即可避免过程中闪现错误灰字；不应通过抑制所有 unknown 来获得“干净截图”。

## 尚待资格

计划所列官方 Host→受控 Native 帧→正式事件红绿、前端序列负例及实际侧栏自然表单足够小且方向正确。正式测试必须先断言 Native typed refusal 原样产生，然后核实官方 error字段；不能只在 UI 直接造一个 HarnessError 就当 Host集成已通。真实模型未自然触发该旧 ref 分支时，只能称正常填写真实通过，拒绝恢复分支仍是受控官方链路证据。

free37真实接管之后测试器因 wheel settled合同自行取消仍属原组合失败，不在本方案改写为接管/交还已验收；也不混同此处的工具错误信息丢失。

## 实现与正式组合复审

已直接对比 `workspace-preflight-baseline` 中两份源码与当前产品。Host 只改 browser_workspace_action 的 provider 调用 catch，下载等其它工具不变；先 throwIfAborted，再要求 claimed/current RID 均为捕获的 rid、该会话 actionsAvailable，以及真正 NativeChannelError/refused/observation-required 三条件，才抛官方 HarnessError。其余错误原样传播，不加观察、重试或 Native 输入。未发现将未知派发结果重新分类为零派发的分支。

UI 新 canonical 仅接 browser_workspace_action fill，先排除额外键、再复用 validWorkspaceQuery 核对完整参数，只去掉 ref。8192字符内部比较预算保持，超限不恢复；并非承诺所有16KB合法填写都能消除旧提示。旧提示仍 not-dispatched，仅 resolved 影响显示。applied fill 继续要求目标/stamp、文档/action文档一致、inputStopped=true，新增非空 actorGeneration 才给 confirmed；click/scroll没有借此取得 confirmed。NativeClient 原始来源仍负责严格解析真实 Native actor/document 回执，UI没有新增授权。

此前 Required 两处已落实：成功调用 inputEpoch 必须仍等于当前输入；earlier.resultSeq 必须严格小于新调用 callSeq。现有其它匹配与同 turn分组保留，不因参数相同就接纳并行或旧输入迟到成功。

已亲读两份新测试。Host 测试通过真实官方 Host/Client、受控 Native framed 通道，正式 sessionQuery 读取4条 call/4条 result，其中恰1条持久化 error.name=HarnessError、code=observation-required，之后观察/填写成功并 completed、租约ended；没有借 context/action/pins 旁路。该 FixtureModel 的工具顺序是显式受控输入，不是实际模型自主恢复验收。UI测试覆盖精确 fresh-ref 恢复、不同目标/stamp/node/text/未知参数/超限、旧普通文字错误仍 unknown、未验证结果、并行已发调用及新人类输入后的迟到结果；旧拒绝不得变成 succeeded，也不把参数/电话写入 ExecutionRecord。

准确红证据分别为：`workspace-preflight-host-built-red.log` 正式事件 error.name 为 undefined 而非 HarnessError；`workspace-preflight-ui-red.log` 为9PASS/1FAIL，唯一错误是旧记录 resolved 未置true。source-only Host loader失败单独保存，不算产品红。

`workspace-preflight-formal.log` 实际127PASS、0失败/取消/跳过；不把测试标题当真实网站或真实模型。删除新增的 refusal-before-new-call 比较后，`workspace-preflight-order-mutation.log` 中唯一并行负例准确失败（resolved=true，预期undefined），非crash/零匹配。mutation proof 的前后 SHA 均 `DE2DBF3B8E5A7A46B35D811AD706370008C334BEDCC1DBA8A8DC557751F9C922`，现场源码一致；标准 dist 中 Host catch 与两个时序门禁也均存在。

结论：当前实现及这组受控官方/前端组合可限定通过，未新增 Required 阻塞项。真实新 profile 尚待验证，若自然模型未出现旧 ref拒绝，只能签正常填写无遗留，不能声称错误恢复分支已被真实触发；free37原始灰字与接管组合失败不回写。

## free-b-38 真实侧栏限定终签及业务失败

已亲看整窗39/83/85，直接读取官方事件，并调用当前正式 dist 的 projectExecutionRecords/projectTranscript 重新投影。该轮真实 Flash low 三轮均 completed，85张整窗；Native code0、gtest完整1PASS、runtime未变、凭据扫描0、cleanup空。原 report 保持原样，不能以其全称 PASSED 代替下面的最终状态资格。

第一轮确实自然触发了3次旧 ref拒绝：seq33/35/37 均正式持久化 HarnessError/observation-required，随后电话46→47、邮箱56→57、备注66→67同原文档 applied。正式 built 投影第一轮恰3条 not-dispatched，全部 resolved=true，没有把它们改成 succeeded；第一轮 actionNotice 为空，整窗39也没有旧灰字。图39可见姓名、电话、邮箱、Large、Mushroom及备注“不要辣”，未提交。故该错误持久化及同命令恢复展示的真实分支可以限定通过，已超出仅受控 FixtureModel 证明。

真实接管链另有清楚资格：hover 后仍 assistant；左键后 human；用户真实 wheel 在616DIP视口内 scrollY 0→74、rendererAck/scrollChanged/settled均为true；Done 仍同SID/RID/物理generation及 Actor task3，仅控制epoch更新，Done时原RID仍running。最终控制为none、任务不再present，第三轮转题得到56。这里签接管/交还与下一题可继续，不用这些事实替代第二轮表单业务完成。

第二轮不通过。用户明确“改电话、备注加一句，其他留着”。官方 seq177 是模型调用 browser_workspace navigate 到同一表单 URL，178成功，后续 stamp更换；模型仅补姓名187→188、电话197→198。整窗83和85都显示邮箱、size、Mushroom、备注已清空。此前备注改写成功147的回执不能证明最终仍在；已填写/applied和turn completed不等于“保留其它内容”的需求成功。`qualification-review.json` 的 businessAcceptance=false 与原始证据一致，应保留原 report但纠正其业务结论。

第二轮仍有6条 generic invalid-target（seq112/122/143/158/163/173）和1条 ABORTED_BEFORE_DISPATCH（seq132）。当前 dist 投影仍为6条填写 unknown，第三轮不受阻。不能称全部灰字已经根治，更不能为了消灰而把这些旧普通错误按文案追认为 not-dispatched。

另已锁定可供下一窄阶段调查的能力限制：5次 fresh observe seq107/117/138/153/168 中，电话node3和邮箱node4均为 `field_value="[REDACTED]"`、field_value_incomplete=true；备注node5旧值完整，修改成功。`agent_observation.cc:602` 使用 BoundedAgentObservationText，`:606` 标记被改变的值，`:664` 内调用 SanitizeModelContextText；PageActions后台fill完整旧值前置因此准确拒绝电话/邮箱。这不是“仍不支持tel/email”，也不是网站随机拦截。当前安全CAS拒绝不能直接删除；如何在保持隐私/精确旧值比较下支持已填值纠错，以及如何给模型可用的拒绝信息，属于尚未实现的新范围。

最终限定：obs-required结构化持久化与恢复通知、初次普通字段填写、真实接管/交还及后续聊天已验；完整表单纠错保留其它字段失败、非该码灰字仍存在。整项目标和全部业务不得据此签通过。

### 后续free-b-39的区别

后续私有旧值修复正式构建下的free39已独立核最终整窗63、官方最后observe166及4轮completed，本次电话/备注纠错且其它字段保留成功；详见 [私有观察旧值审查](2026-12-07-private-observed-field-values-review.zh-CN.md) 的真实最终状态节。旧free38失败不改。

free39第一轮HarnessError/observation-required填写与第二轮接管期间ABORTED_BEFORE_DISPATCH填写均被正式投影为not-dispatched，随后匹配成功后resolved，未残留填写unknown；第二轮不能冒称也是observation-required。验证轮旧ref滚动up300与后续fresh up200属于不同命令，仍保留滚动未执行提示，不能据此说全部灰字已经关闭。

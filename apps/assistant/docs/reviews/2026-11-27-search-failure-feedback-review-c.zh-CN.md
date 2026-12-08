# 搜索短失败反馈：第二独立实现审查 C

结论：本次最小实现审查未发现阻断问题，符合零材料搜索错误的可见性修复范围。固定短状态不替代正式轮次终态、不推断查询恢复，也不恢复用户删除的长解释。已独立读取红/绿日志：红例13项，5通过/8失败；修后受影响集合92/92通过、0跳过，build/tests exit0。执行由主任务完成，本审查未运行服务、模型、浏览器、测试或构建。

## 范围与身份

- 计划：[search-failure-feedback-plan](2026-11-27-search-failure-feedback-plan.zh-CN.md)。
- 生产实现：[turn-evidence.ts](../../src/client/turn-evidence.ts)，本次只审该来源模块的局部变化，不把仓库继承dirty归于此阶段。
- 新增 [search-failure-feedback.test.ts](../../tests/search-failure-feedback.test.ts)，修改 [search-host.test.ts](../../tests/search-host.test.ts)，并追踪未改的transcript、app、transcript-order、conversation-export和同版DSH取消合同。
- 阅读时SHA-256：turn-evidence.ts `e44cbe40a2c043431e943c9e6102ad701e32ce57dd4ddd655597839a633f6dcd`；新增单测 `db383a4293b0d941e056a069c5b14297f9e86875d0e657c35b1f610805d4bff4`；search-host `5205d761619690b25613d70470f6802adca419c112950fc4245e6e62dff5d1d3`。

## 核查结论

1. **事实归属正确。** Provider/官方工具仍负责持久tool/result；transcript用turn/step/callId匹配并生成evidence。新模块只读取display.error，没有改Host事件、error code、原始消息、sources或query。没有新增请求、重试、计时器或执行状态机。

2. **错误内容不反射。** [turn-evidence.ts:65](../../src/client/turn-evidence.ts:65)只用错误是否存在及固定取消码集合做布尔判定，真正写入DOM的固定文字只有“搜索遇到问题”；不拼接raw error、query、域名或失败原因。未知错误码也只触发同一固定文案。新增canary测试核整个element文本不暴露PRIVATE/query URL。既有dialog中的错误说明也为固定文字，不从display.error生成原因。

3. **外层、来源入口和焦点分开。** status可见不再等于有资料。[第68行](../../src/client/turn-evidence.ts:68)分别控制status、toggle和wrapper；无真实材料关闭已开dialog。[第39行](../../src/client/turn-evidence.ts:39)的点击guard同时检查隐藏toggle，程序化click不能打开空dialog；close回调也不把焦点送回隐藏按钮。这与app:1401依赖wrapper可见性保持一致，不会让短状态继续被actions祖先隐藏。

4. **不虚构查询关系。** hasViewableEvidence保持原合同，成功零来源和仅truncated不被当失败。有真实材料时隐藏的是新增外部短状态，原失败仍留在原dialog每次结果及入口title/sr标签，并未被成功结果删除。不同query、同query或来源重用都没有新匹配算法，不能把该显示选择解释成‘失败已恢复’。失败后成功空结果仍没有材料，非取消错误存在时短状态继续显示。

5. **取消和实际错误独立。** [第7行](../../src/client/turn-evidence.ts:7)排除search-interrupted、AEGIS_SEARCH_CANCELED、ABORTED及ABORTED_BEFORE_DISPATCH，匹配当前产品及官方稳定码。纯取消不新增此短提示；取消与真正错误并存仍显示。排除取消不表示已证明整轮终止，也不表示一定已有turn.notice；本实现没有作这种推断。正式终态仍由Host和原transcript负责。

6. **copy/export与历史事实保留。** app:1394仍只在ended后传完整evidence，因此本修复是终态反馈，没有扩大到工具仍运行时。状态不写row.notice，不属于view.text；回答复制和conversation-export只读既有投影，不会混入这句UI文案。transcript:237仍把旧searches继承给重答；新状态没有‘本轮仍失败’或‘全部失败’的时态断言，不能将旧事实当新查询。transcript-order:93–95只在整轮tail挂聚合evidence，避免插话前后重复提示。

7. **性能与维护范围可控。** 增加的是已有渲染中的一次some和4项固定Set判断；节点只创建一次，文字不变不重复写入。没有额外网络/订阅或对模型输出的逐字处理。role=status不夺取焦点；实际屏幕阅读器、Native窄栏布局及历史载入播报体验仍须真实验证。

## 成熟依据

已核安装的DSH0.2.2-rc.1 tool-web presenter：presentSearchResult遇isError返回undefined，让UI回退通用工具行，成功metadata才生成结构搜索卡。官方同版完整源码的[工具状态模型:321](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/tool/models/tool-call-model.ts#L321)区分error/stopped/ok，[web-card-model:58](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/tool/models/web-card-model.ts#L58)在错误时不造web卡；ToolRow保留错误/停止行。

官方完整React/slots工具呈现是成熟可复用能力，不能说官方没有UI；但它不是可直接挂到此产品纯DOM聚合来源区的独立status部件。本修复复用官方正式事件/错误码及项目现有来源模块，没有为一句短提示新增React运行树或改SDK。官方代码按单次调用呈现，也不负责宣称所有查询最终成功或失败。

## 验证证据与边界

- [red-tests.log](../../../../.artifacts/search-feedback-20261127/red-tests.log)：13项，5通过/8失败，exit1，保留可见性和混合边界的修前失败。
- [green-tests.log](../../../../.artifacts/search-feedback-20261127/green-tests.log)：92项全通过，0失败/0跳过，exit0；build回执也为exit0。未把这些受控Provider/模型测试称为真实公网故障验收。
- 新单测覆盖零资料错误、隐藏按钮程序化点击、失败后空结果/真实材料、dialog关闭和隐藏焦点、4取消码及混合错误、普通聊天/empty/truncated/page-read gap不误触发、raw canary与稳定节点。
- Host用例通过正式SearchProviderError429及真实官方Host/Client/编译UI确认工具失败持久、状态实际可见、copy只含ANSWER、UI重开不重搜、同SID后续普通聊天不继承。该测试关闭重开的是UI，Host仍在运行；不是本阶段新执行的Host冷重启证明。
- 现有transcript测试覆盖重答继承、跨step重用callId、停止与迟到旧工具的turn归属；本次产品只改纯DOM模块，故这些事实拥有关系没有新增变化。但未新增完整Host冷重启、不同query的真实连续模型验收或实际辅助技术测试，不声称这几项已经由新增单测完成。

以上限制不构成本次固定短状态的源码阻断；真实体验和业务验收仍单列。本报告只确认既有正式错误终于有可见信号，不宣称搜索服务已恢复或模型回答已正确。

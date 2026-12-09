# 零资料搜索错误的短反馈：实施前方案

2026-11-27。只处理已确认的可见性缺口，不重写搜索/模型循环、来源历史或失败重试。

## 已确认问题与职责

实际链路是产品搜索Provider将稳定错误转WebError；官方工具层持久tool/result.isError/error；transcript用call身份匹配后生成SearchDisplay.error并放入对应turn的evidence.searches；createTurnEvidence按hasViewableEvidence隐藏外层element。零材料会连同本来可在dialog中查看的错误一起隐藏，app row.notice又正确只负责正式轮次终态，因此回答completed时用户没有独立错误信号。上一冻结集合中的search-host失败已保留，不把它判成纯过期文案。

正式call/result是事实主库，Client展示从它纯推导。query与自动重试关系没有持久在SearchDisplay里，因此不能宣称某个成功解决所有其他查询的失败，也不能新增猜测的运行状态。

## 选择及原因

1. 保持hasViewableEvidence严格表示真实可查看材料。来源wrapper内新增独立短status；wrapper可因材料或status显示，而source-toggle和dialog仅随真实材料开放。无材料必须关闭已打开dialog；程序化点击已隐藏button也不能再开空dialog。
2. 仅在无可查看材料，且至少存在一个非取消的搜索错误时显示固定“搜索遇到问题”。这是存在过错误的中性事实，不称所有查询失败、不声称网络/鉴权/反爬原因、不反射远端body或code。不带域名、重试安抚段落、部分结果/截断说明。
3. 有真实材料时沿用现有来源入口与每次结果，不新加外部说明；这是按用户已删除冗长找补和部分结果提示的要求控制范围，不能解释成所有失败已恢复。
4. 成功零来源/仅truncated不算错误。search-interrupted、AEGIS_SEARCH_CANCELED以及同版官方ABORTED/ABORTED_BEFORE_DISPATCH不加此status；这是本次不把取消误归服务故障的产品范围选择，不保证每个取消标记都已经导致整轮停止或已有turn.notice。正式轮次终态仍由Host负责。取消与真实失败并存时真实失败仍存在，短状态可以出现。
5. 沿用app结束后才传evidence的合同，进行中仍由已有工具进度负责；不修改row.notice，因此复制/Markdown导出不带这个UI状态，历史和冷恢复仍从正式事件重建。没有新请求、计时器或重试。

## 成熟依据与适用限制

- 现有DSH 0.2.2-rc.1持久工具结果已足够。官方整行tool错误/停止组件依赖React/slots/工具feed，不存在可直接挂本产品纯DOM聚合来源模块的status部件；不为这句提示新增另一套React状态或空服务。由两位独立审查核实际包。
- [W3C WCAG状态消息说明](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)区分简短搜索状态与搜索结果列表，建议不夺焦点地向辅助技术表达状态。使用role=status，文字不变时不重复写入。该依据不是整套界面、屏幕阅读器或动画已通过认证。
- 用户删除长提示的要求优先。故只补此前完全不可达的错误信号，不还原旧长段落；不宣称这句提示修好了远端服务。

## 最小验证与连带风险

先跑红：零来源429正式失败+模型仍回答，来源wrapper隐藏且缺status；改后短状态真正可见、来源button隐藏、无法程序化打开空dialog。现有copy/export仍不混入状态。

补：失败→另一查询成功、失败与成功空结果、成功0来源、truncated、纯取消/取消并真实失败、冷重开不重搜、新轮/新SID不继承、dialog已开→零资料版本关闭。保留正式错误与原来源，避免为了短提示改Host事实。真实模型复测单列；受控Provider/网络门闩不能写成真实公网服务故障验收。

风险：wrapper显隐不再等于材料是否存在，故所有调用者/激活守卫必须一起核；role=status在加载历史时的辅助技术体验仍须实际验收，不能由JSDOM证明。没有依赖/Native改动，不重建Chromium。
实施前独立审查已完成，未发现阻断。另核官方同版[tool状态模型](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/tool/models/tool-call-model.ts#L321)及[web卡](https://github.com/deepseek-ai/deepseek-harness/blob/66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool/src/client/tool/models/web-card-model.ts#L58)以区分逐调用状态与聚合推断。原红build exit0、13项5通过/8失败，无skip；旧停止/正常来源等正对照通过，新增可见性与混合边界红例保留。
根任务补核：已直接读取本机完整rc.1前端源码（目录`C:/Users/admin/AppData/Local/Temp/aegis-dsh-full-frontend-rc1-20261126/deepseek-harness-66491b05e3f05ad35bcdd4f6cd7ed26041d9e3db/packages/client/ui-tool`），package.json确为@deepseek-ai/dsh-client-ui-tool 0.2.2-rc.1；tool-call-model.ts321–333保留逐调用状态和错误行，web-card-model.ts58–66拒绝将isError作为成功web卡。固定GitHub页本次web抓取cache miss，本机缓存源码才是本次直接核对依据，未因抓取失败推断该链接或功能不存在。
# 工作页动作文档Clone/Move回归：独立审查

结论：根因与最小修法成立。应在Run调用前完成独立文档副本，再分别移动Actor输入副本和回调原快照；不在Observed加空值兜底。本次只读源码和实际失败日志，未改产品、构建或执行窗口。

实际基线`control-ui-participation/broker-before.cc`中，Actor输入为`document->value.Clone()`，回调绑定为另一个局部`initial`的移动。新调用改为`Run(... initial.Clone(), ..., BindOnce(... std::move(initial), ...))`，同一个initial既在参数中Clone又在另一个参数构造回调时被移动。C++不保证这两个参数按书写顺序求值；BindOnce可能先收走initial，再Clone已移动的空Dict。std::move本身只是转换，真正移动发生于回调保存参数时。

独立核`native-gtest-summary.json`：本轮5项实际4 CRASH、1 FAILURE；4个崩溃堆栈均落在AssistantPageActions::Observed。该函数1859解引用`document_.FindString("url")`，与Actor收到空文档的路径一致。基线来自其他对象的Clone不存在这一同对象参数顺序风险；没有证据要求放宽Actor文档合同。

最小修复是在单独语句中`auto action_document = initial.Clone();`，随后`Run(... std::move(action_document), ..., BindOnce(... std::move(initial), ...))`。前一完整表达式先结束，两个参数此后操作不同对象；保留相同Native冻结文档、ready后文档/控制复核和回调返回身份，无需重新查询当前页或改Observed语义。若在ready成功后才复制，可避免失效调用的无效副本，但不是阻塞点。

另已确认非崩溃的Retained测试失败是原生返回schema断言错误：`HandleWorkspace(read)`走原StartReadExtraction/FinishRead，返回顶层document字段、text/truncated和可选page，未返回view。新例1045断言FindDict("view")因此不成立。资格应精确核顶层text非空及tabId/documentId/url与原页一致，并继续断言list/preview/read均不安装控制UI，后续真正Actor observe才建立UI。不要只删除失败断言或把读取成功简化为无error。

该静态结论不抹掉本轮4个CRASH和1个FAIL，也不代表修后已验证。需标准Native修复构建后先重跑这5项准确故障/旧正控，再按本阶段既定受影响回归收口；不借3个Host helper测试或灰字42项替代。若仍崩溃再查真实调用点，而非补Observed默认URL。

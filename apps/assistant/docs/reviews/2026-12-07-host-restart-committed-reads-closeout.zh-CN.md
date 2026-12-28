# 重启后无需重新共享即可继续发送：限定验收

这项发送前拒收已修复，并通过真实 Ollama Flash 低思考侧栏补验。整体系统及最终三遍组合尚未验收完成。

## 症结与改动

服务重启保留了浏览器已提交的共享成员，却销毁了原生读取 grant；新 Host 只投影共享目录，不增加授权。下一次纯文字发送也要为目录申请读取证明，所以仍有共享页的聊天在正式提交前得到 `not-shared`。原重启回归在重启后重新执行过 manual Pins，漏掉了用户直接继续的路径。

修复仅位于 Native Broker 的服务重启清理：根据同一 Profile、原窗口、仍存活的同一标签与 contents 的当前已提交共享关系，重建新边标识、新 revision 与当前文档的读取前提。复用 `Grant::AddPin`、`TabDocument` 和原有 detach 清理订阅；后者跨越旧 Context 销毁到新订阅建立，确保重入期间移出又移回的标签不会复活共享。普通 Reset、Node 目录同步和读取查询不增加授权。旧 Context、proof、lease、Actor、任务许可继续退休，既有会话级动作许可遵循原合同。

## 实际证据

- **准确旧行为反例：** `HostRestartKeepsCommittedMaterialReadableWithoutNewSharingIntent` 实际运行，重启后没有 manual Pins，Native 精确返回 `not-shared`；原 XML、日志保留。不是未执行或观察超时。
- **标准构建：** `assistant-dev-20261207T141610726Z`，包括产品 Chrome。首候选因 WeakPtr 比较语法失败的构建保留；改为判有效后比较 `.get()`，没有弱化身份条件。
- **原生回归：** 精确预期集合 50 与执行集合 50 相同，单 iteration、每例一次 SUCCESS、零重试。包含无重新共享续读、旧 Context/旧文档拒绝、撤销与普通 Reset负控、导航后当前文档、未共享B拒绝、移出又移回实际清共享，以及原容量/跨窗口/动作权限检查。实现和 Native 层已独立限定签收。
- **真实侧栏 r6：** Ollama `deepseek-v4.1-flash:1017` low；真实关闭/重开侧栏及 Host 进程替换后，Y 无需重新共享，直接发送原草稿“那个数再减去6呢？”。唯一新 RPC `61d3f3eb-0852-4884-b634-ad871999e3ff` 对应正式 user23、context24、low header25、answer26、completed end28。全程三个用户输入、三个不同 RPC、三个 completed；16 张整浏览器截图，Native 自然0、gtest1/0/0/0、清理正常、凭据扫描空，无强制终止。切回A后原文字和撤销保持。独立资格记录已签此 P0。

固定清单 `ed8d44c5270ab213966cb3fb19ba6d324f25b7bfdbf1682df27096a2ab2169ba`；10 项 Native、5442 项 dist、20 个重点运行文件与依赖/部署输入逐项核验。没有修改安装后的 DSH 包。

## 仍保留的失败与边界

r6 原 report **仍是 FAIL/exit1**，原 SHA `894f94cdc9ee30066eaae921c53df476c91bd026d7c665a2227bd42a8ad8e1d3` 未改。原因是严格的“未发送原图跨 Host 恢复”断言：图片1→0；界面明确提示重添并禁发，文字保留。这是 ADR-008/010 已明确未完成的能力，未用重新上传、点“仅保留文字”或修改断言补成通过；本次只签资料准入和文字续发。

不签完整图片冷恢复、整个浏览器自动冷恢复或最终三遍组合。并发启动的 A83/C84/B85 在 Host 就绪前约45秒失败，保持原失败及待分类，后续改用串行复测，不因一次正常启动就说并发问题修好。

原件位于 `.artifacts/notice-closeout-20261206/final-combination/`：`committed-share-restart-native-red.*`、`committed-share-restart-native-green*`、`live-sidebar-restart-6/{report,qualification-review,safety,actions}.json`、正式 journal 和 `browser-window-14/16.png`。r6最终A的隐藏旧 picker DOM 是上个Y的残留，资格依据随后实际刷新A的 sidebar73/74，不将隐藏缓存当当前读取权限。

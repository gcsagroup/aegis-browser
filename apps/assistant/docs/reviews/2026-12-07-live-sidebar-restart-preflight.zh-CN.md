# 真实 Flash 侧栏：服务重启补验前审

范围仅为现有服务重启修复的真实侧栏验收，不改产品接口、授权或恢复规则。受控 `restart-native-1` 已实际通过并独立限定签收；它不代签真实模型或完整浏览器冷恢复。

## 最小测试入口

在已有 `MANUAL_ScenarioDriver` 的隔离文件命令中增加三个固定 test-only 操作：`close-panel`、`open-panel`、`restart-host`。仍用当前Nonce去重、字段白名单、测试窗口/Profile和显式启动条件，不接受任意脚本、方法名、进程ID或外部窗口目标。

- close/open 使用原生 SidePanelUI 及 ShowAegisAgentSidePanel；重开等待实际 mounted/ready app，不能用 DOM隐藏代替关侧栏。
- restart 复用已在旧Native用例执行过的 test-only RetireHost→真实 Runtime Fail、Retry→真实 Native Start。给原生侧栏 owner取 WeakPtr，旧app销毁后重核 owner/window仍存活，再Retry；新app必须属于当前运行实例且ready，不能自动选回SID或写草稿找补。
- 操作中用已有 `user_input_busy` 的 AutoReset 阻止100ms controller计时器重入；等待限定，旧pointer不跨重建使用。返回真实accepted、app是否被销毁、服务实例是否变化、活动标签和实际文档是否保持，不返回bootstrap capability。
- closed时状态为JSON null，重开后另用现有inspect读UI。inspect只增加只读 `textDraftState` 观测，供已有保存ACK等待；不强制解锁、不改产品状态。已有whole-window snapshot入口继续截图。

上述仅测试编排，浏览器产品与Host/Client代码不变化。按项目标准入口增量构建测试目标，保留最新chrome身份；测试EXE变化另记新收据/冻结，不冒用122253312Z。

## 一次自然对话旅程

1. 真实侧栏读公开页并完成首问；实际NewTab和新聊建立A/Y两组历史，输入不同未发送草稿，手动撤销一项共享，核正式保存ACK和当前Native成员。
2. A中保留文字草稿；先原生关闭侧栏→整窗→重开。核Host不变、默认选聊仍A、文字/共享与撤销结果保持，没发新用户消息或主模型请求；Y草稿仍归Y。
3. 选回A后以现成固定renderer File/drop入口加入120×80蓝方块图片并保存。真正替换Host后，不手动选聊，先核同A、原历史/草稿、共享撤销和当前页；以实际结果判断附件是否保存，失败如实记录，不删除断言或把未恢复说成功。
4. 只用新侧栏本身的正式Client；外部载体只读隔离Profile正式journal和实际服务relay，不额外连接Client、不提取bootstrap。记录旧/新段日志与实际用户RPC，不重复任何prompt。然后由真实输入框发送当前草稿，让主Flash low接收图片；核正式CAS与当前用户消息的模型图片逐SHA匹配，后续再切Y/A追问。答案质量另列，不为模型失误改产品。

仅用官方DeepSeek Flash low，保持原relay主请求/标题辅助协议边界；不下载视觉模型。切会话、重开和重启均由原生侧栏和正式Client处理，复用持久历史而非复制事件到新会话。ready同时检查当前origin、当前实例in-memory partition、SID和真实输入可用。

## 必须保存的证据与失败界限

每个切换、关闭/重开、替换前后和发送前后均保存整浏览器图；Native操作ACK、实际SID/共享/草稿、正式事件、模型请求图片及自然退出/清扫另存。真实服务期间不得为取证直接读取用户Profile，仍用同一个新隔离Profile。

若草稿/附件丢失、共享错位、旧请求重发或新题不能继续，先以这份准确原件定位责任边界再修；网站验证/模型参数选择/测试坐标或日志载体问题独立分类。该旅程不实现整个浏览器 SessionRestore，也不替代最终完整三轮。

## 实跑前两次的原始失败与限定

- `live-sidebar-restart-1`：两个真实Flash低思考turn完成、六张整窗；尚未替换Host即在原生关闭入口的同步ACK门失败。Native自然0、精确gtest1/0/0/0、凭据扫描空、清理正常。不是图片恢复失败，更不能算完整通过。
- `live-sidebar-restart-2`：关闭操作在timer回调中用默认嵌套RunUntil等待，父载体又以20秒截止；原FAIL及精确自有PID的finally强清记录均保留。仍未替换Host，不能据此报产品重启卡死。固定Chromium `base/run_loop.h:51–55`明确默认嵌套不处理application tasks；相同Native测试文件的ScenarioReadScript已有可嵌套、有界等待。

只修test-only等待：实际动画/Host生命周期用kNestableTasksAllowed、重入保护、55秒单等待与原60秒总Scoped，外部三生命周期ACK75秒；不抑制真实动画、不放宽Aegis当前entry、真实关闭、新Host实例/partition、默认SID或原图断言。同步renderer调用本身不由55秒定时器硬中止，不把它夸成任意故障必定55秒返回。

真实图片判定等待异步加载，并保留重启后/切回A的原状截图和原图ID；若主断言真红，整体仍FAIL且exit1，只继续独立Y会话恢复/下一轮测试，不重传、点“仅保留文字”或选回A修现场。正式当前图片若可发送，还须以该RPC的user/message附件SHA、隔离Profile官方CAS对象字节、模型当前请求的PNG三者匹配，尺寸或答对不能单独代签。

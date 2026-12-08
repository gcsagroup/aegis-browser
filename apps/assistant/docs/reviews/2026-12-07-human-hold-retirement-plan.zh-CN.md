> 已被最新Muse代码/文档核查及独审否决；不实施ended hold。当前采用下方收紧合同。原方案保留用于审计。

# 接管后的聊天终态与网页持有期限分离：改前方案

## 已确认问题和范围

实际日志turn18正文后的step/end到下一个step相隔104922ms，Host turn-stopping/enter/pre-execute均统一等网页phase回到assistant。新问题排入官方Inbox，普通聊天也被网页接管阻塞。用户最新澄清“冻结”指持续等待交还而非死机，故不增加overlay/Chrome原生输入修复范围。

本阶段只解除普通生成/独立资料工作的全局控制等待，保留真实CU的Done边界；不引入调度器，不改DSH依赖，不扩大网页权限。

## Native事实与退出

复用context.navigations现有强引用、workspace_control_owner、binding的epoch/phase/实际workspace_ui_epochs。增加一个binding布尔标志，表示该已ended的RID仅保留人控页持有事实；128条终态回收时跳过该标志，无需另建hold表。

1. 仅带expectedControlEpoch的自然End可在精确epoch、human、inputStopped、无starting/RPC/导航待停时进入保留。taking、旧epoch、未知停止不能放行。End仍设置ended并调用既有StopWorkspaceActor，正式ACK前不回复ended。
2. 保留仅用于阻拦/交还和人控UI，不能满足RequestOwnerCurrent或任何读取/输入授权。有效性按原窗口、同一绑定、确实已参与的实际物理页核对；不凭URL或UI布尔值授权。
3. UI更新允许已ended的保留绑定继续投影human（无输入阻拦overlay）。仅现存实际参与页，不对历史Owned页扩散。页关掉/移出原窗口则移除投影；最后页消失清标志，不留下永久锁。
4. 普通新RID的control采样遇到该hold时不Claim、不改旧owner，返回effective phase=human以及新RID自己的epoch；这是新RID的控制可用性采样，不是旧RID权限或新授予。新RID自然End可按自己epoch正常结束，绝不清旧hold。
5. Claim、PrepareActionRunner、BrowserMutationPending和workspace控制入口识别该hold。hold存在时实际CU不派发；独立搜索/文件/生成不等待。保持已有保守的每窗口输入所有者模型，本阶段不并发两个Actor。
6. Done作用于已结束hold时核同页/同epoch/选中页、确切停止ACK且无pending，只清标志/本binding投影；绝不Resume旧runner或复活旧RID。活任务Done继续原流程。
7. 无epoch的显式End、撤权、surface/窗口销毁仍沿现有精确owner清理，需包含带hold的ended绑定。条件End重试幂等，不能把重复自然End变成强制清hold。

## Host责任

enter短采样真实phase，不等待。模型上下文持久采样phase，明确human时不使用该工作页输入，但可回答和使用独立工具。

retire先短采样再CAS End，不先等待assistant；CAS冲突重采样（可取消），Native负责是否可安全结束。

pre-execute基于已注册工具名及实际operation形状保留网页控制等待：workspace_action、真实导航/输入/截图等仍等；独立search/file/read工具不全局等。workspace list/download_status无需等，read保留现有Native门，不擅自放宽；网页输入等待用官方preparationSignal而非只用整个turn信号。等待结束后epoch变化仍取消旧操作要求新观察。

## 验证门槛

先添加红例：human未Done时正式旧轮可终结、下一普通问答可回答；新RID输入同页零派发；新RIDcontrol/自然End不抹掉旧hold；Done后旧RID不可恢复，新RID须新观察。taking、旧epoch、丢停止ACK仍不能假结束；显式Stop/revoke/关页可正常清理。保留现有活任务Done、Stop、物理输入数、Inbox身份和读授权断言。

新增Native跨RID原生回归和Host官方loop测试，标准构建后真实侧栏Flash低思考复测原失败与接管/下一题/交还组合，整浏览器截图和正式日志分别留证。不得仅mock放行human或改旧断言制造PASS。

当前只是待独立审查的方案，未实现这些Host/Native变更。


## 最终收紧合同（覆盖上面的候选方案）

按最新安装Muse 2.1.42的客户端代码，taskRetiring与taskRetired会删除任务/页映射、清heartbeat和dispose overlay；userControl只用来避免退休时关闭用户正在用的标签。Meta官方说明任务完成后归还Chrome控制。代码取证：`.artifacts/notice-closeout-20261206/muse-control-2.1.42/index.json`，独审 `2026-12-07-human-hold-retirement-review.zh-CN.md`。它们不能证明Muse服务端的聊天调度，未做CU。

采用最小修法：活任务human时真实网页工具仍等Done，enter与独立生成/资料工具只短采样；持久给模型的phase必须真实。自然结束直接采样并CAS End，允许human且inputStopped、无starting/RPC/handle/导航待停；仍由原StopWorkspaceActor真实ACK决定ended。taking/旧epoch/丢ACK不放宽。完整End清UI，保留用户标签，迟到Done不得Resume旧RID。下一用户问题取得新RID、新epoch，必须重新观察；不延寿旧任务或保留结束后的隐形锁。

控制分类使用注册工具名和结构化operation，覆盖既有BROWSER_ACTION_TOOLS、workspace_action、close_tabs、download；workspace list和download_status不等，read/open/navigate/show/adopt等保守沿原Native门。只读viewport screenshot不创建Actor，不因此添加控制等待。未增加cap版本，本阶段只声明同版Native+Host成套验证，不承诺新Host混用旧Native的人控终结已修。

已取得最小红绿：`workspace-control-retirement.test.ts` 在旧实现2FAIL/1PASS（human End一直等到取消，丢ACK也未到达条件End）；候选3PASS，另补控制工具分类一项。Native正反资格、正式Host及真实侧栏仍须分别验证。

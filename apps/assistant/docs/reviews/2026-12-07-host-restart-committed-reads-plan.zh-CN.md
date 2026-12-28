# 服务重启后保留共享的读取恢复：修改前审查

范围只修已经真实复现的发送前拒收。r3/4/5在真实服务替换后，历史Y有一个已共享页、无附件，纯文字提交仍在正式用户消息前失败；草稿保留。原共享名单保留修复没有补新Context的read grant。此前HostRestart原生用例重启后先发manual Pins，因此未覆盖用户直接继续。

## 输入、职责与输出

- Native仍活着的同一Profile、实际窗口/标签和`AssistantTabData.shared`是已经提交的共享关系；Host目录、历史URL、模型输出都不能新增关系。
- 仅`ResetForServiceRestart()`重建当前窗口Context时，根据当前Native关系重建新代际只读grant。复用`Grant::AddPin`生成新边标识、`TabDocument`核现有实际文档、现有permission revision；不搬旧Grant、stamp、token、source/action lease。
- Node保持现有metadata投影及严格reference proof，不增加乐观授权或另一套恢复状态。新请求仍走原reference-scope/read，旧请求仍失效。
- 普通`Reset()`/Profile销毁、历史切聊、catalog刷新、read查询均不触发这个恢复；关闭/已撤销/不同Profile或窗口的标签不进入当前集合。只恢复共享关系，CU/Actor/任务批准按原机制退休。

## 最小候选

在Native Broker服务重启路径中，新Context完成`SyncTabs`并通过原weak/reset generation守卫之后重建。沿用Reset现有pages采集，临时附带原weak window/tab，恢复必须仍是同一实际窗口/标签/contents；关闭或移动不恢复。同时把旧TrackedTab现有的`detached`订阅移到Reset栈上临时保活，跨过旧context销毁与`context_closed`回调到新订阅建立，保持原有detach清共享行为，连移出又移回也不能复活。只保留这份已有清理订阅，不延长旧context、capture、grant或Actor生命周期，不新建第二套监听/权限库。

枚举合格live tabs当前`shared()`分组。每个SID新建grant时不超过现有64会话与32页限制；非法/超限集合整体不恢复，不截断成伪完整集合；已有新grant不覆盖。对每个有效成员用现有`AddPin`生成新边；文档可读才写当前document，不把URL或当前页替代为授权。禁用旧initial-observation自动恢复入口，grant获得新permission revision。构造自身不写`shared`、不发布网页输入、无外部异步回调。

若复用位置会越过新意图/强Reset、或容量/支持页面存在反例，先改本方案；不能为补验直接恢复旧权限或让proof忽略grant。“只恢复读前提”不意味着Grant类型永远不能参与后续CU：既有session级许可保持原合同，旧lease/Actor和task级许可必须失效，无动作许可时新action仍拒绝；恢复自身不创造动作许可。

## 证据门

1. 新原生回归只在重启前共享；Reset→新Surface/View lease→新原生document身份后直接申请proof/read，期间没有manual Pins、切回勾选或私有grant setter。对旧产品先得到精确`not-shared`红。
2. 修后同用例真实读出A正文，旧Context/proof继续拒绝；补撤销为空、B未共享、导航/关页后当前文档、非当前选聊的SID及普通Reset负控。保原manual-version新1、容量和跨窗口隔离检查。
3. 标准Native构建与相关原生回归后，真实Flash低思考侧栏重放r4/5：服务替换、不重新共享，切Y发送原草稿，正式RPC只一次且完成；再切A核撤销/草稿，整浏览器截图与正式日志保存。未发送图片跨Host限制原样记录，不冒称整图恢复已实现。

当前只写红测并编译，产品恢复函数尚未实施。

# 模型配置刷新与凭据分类：实施前合同

2026-11-27。两个已确认P2，当前未实施；先固定根因、责任边界和红例，不扩大为SDK升级、自动合并、凭据存储改造或模型下载。

## 刷新冲突

原真实编译表单复现表明：列表读到model-providers revision2，而打开的dirty编辑器仍基于revision1；连续save正式拒绝，关闭/重新编辑后才提交2。旧版本拒绝本身是正确防覆盖保护，不能直接改revision去让旧字段覆盖新字段。官方dsh-settings的CAS在ConfigEditor.edit内部实施；Host还有前置检查，两个都保留。revision属于整个model-providers设置条目，不是每连接，也不是全部产品设置。

本次选择让“重新读取”具有明确的重载语义：编辑器有未保存修改时复用现有confirm，询问放弃未保存修改后重新读取；拒绝则不发请求，草稿、Key、模型参数及revision全保留。确认也不立即清草稿；state成功且代次有效时，才按请求前捕获的原source.id从新快照整体加载source/字段/模型映射/Key提示/revision。clean editor直接同ID整体重载；新增仍以新快照建立空的新建基线。原ID已删除则清理关闭并提示，不悄悄转新增。

populateEditor只同步填充，不确认、不发请求、不取消；原用户编辑入口仍confirm+invalidate，刷新成功直接填充，避免给完成的state多发cancel。请求中继续输入/关闭继续由已有generation退休迟回，读失败不得清Key/dirty。协议候选只在实际重载成功时更新，不能在保留草稿时丢掉原协议值。

这是明确放弃/重载的产品交互选择，不是每种安全方案的唯一选择。两位独立审查先核CAS与现有入口；根选择此方案而非只加文字指引关闭重开，原因是用户应能通过“重新读取”从冲突中恢复。没有隐式rebase或新合并状态机。

## 凭据错误分类

同版官方INVALID_CREDENTIAL表示凭据已提供但格式不可用，在发请求前拒绝；MISSING_CREDENTIAL是引用未解析到值；AUTH是服务拒绝访问。原实际probe使用合成非法header Key，HTTP0次，却返回TRANSPORT，明确误导。

保留官方独立码与固定文案：“API Key 格式无效，请检查连接配置并重新填写”；缺失则提示配置Key。probe、模型列表发现、聊天终态、诊断导出/时序白名单及真实重试进度各在自己的呈现出口补这两个已知码，不反射message/cause/Key/引用名。不重复官方normalizeApiKey正则，不改变保存校验/凭据引用、正常401/403分类或取消优先级。不把它加入默认可重试集合；显式always真产生重试时只补准确原因。

直接依据：本机官方dsh-llm 0.2.2-rc.1 error.d.ts明确该独立码不在默认retryable集合，pi-ai内部复用官方normalizeApiKey与assertUsableApiKey。完整同版源码位于Temp/aegis-dsh-full-frontend-rc1-20261126下固定commit66491b05...。正式code负责分类；错误正文不能冒充code。

## 最小验证与风险

刷新：同ID全量新基线、仅另一连接变化仍遵守全条目CAS、dirty确认拒绝零请求、读失败保留Key、等待读取期间输入退休迟回、源删除不变新增、刷新后再次外部修改仍拒绝、地址/协议变更不得空Key复用。先实际表单红例，必要时对接真实Host设置服务，区分受控请求与真实浏览器。

凭据：官方HTTP适配器非法合成Key→准确码/HTTP0；合法Key+401仍AUTH；前置与执行中取消仍CANCELLED；实际保存坏Key后聊天正式错误、零自动重试；同SID更正Key后可恢复；消息正文伪装码不能重分类；诊断保留准确码并去除canary。真实Ollama仅作合法连接路径回归，合成Key只发给loopback测试服务，不能发真实供应商。

改动前后均保留原证据，不因新测试通过覆盖原失败。资源TS属于浏览器UI，修后需按现有assistant-dev入口计划/增量构建匹配资源，再做实际Aegis模型设置链；普通assistant构建不能证明chrome://settings已更新。现有有限TLA模型只对映其已有合同，不冒充全部DOM/网络状态证明。
实施前追链补充（仍未改产品）：官方modelCatalog按provider隔离失败，坏Key进入failures，合法route不会一起失效；picker.ready要求已选模型在groups，故“先保存坏Key再打开UI”的发送不能直接到turn/error。原拟用例这条前置已修正并单列：从合法目录建立会话，再由另一设置入口改坏同route，可按普通prompt到正式错误；普通prompt不调用仅用于selectModel的requireModel。

另确认一个同根因展示缺口：已有坏Key连接、catalog只有failures时，产品菜单误称“尚未配置模型”。最小补充是在既有catalog.failures非空时显示固定“有模型连接暂不可用，请打开设置检查。”，空groups且无failure才称未配置；不解析failure.message猜Key，不自动fallback、不修改SDK。新增实际Host双route反例：坏默认孤立、send不放行；另一合法route仍可显式选择并完成问答。这是产品目录反馈，不把它写成初始坏Key聊天终态。
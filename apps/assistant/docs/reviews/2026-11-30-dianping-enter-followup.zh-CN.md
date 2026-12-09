# 点评回车授权、自动中断与榴莲后续复盘

日期：2026-11-30。运行证据来自独立 Profile 的正常 Aegis、snapshot139、已验证 Native 构建、Flash 低思考。当前修改是尚未部署到用户窗口的候选，不把受控测试当真实网站验收。

## 问题与责任边界

| 问题 | 已确认事实 | 判断与处理 |
|---|---|---|
| 已允许 CU，按回车仍反复确认 | 榴莲 T2 填写回执为 session 许可，随后仍出现 browser-submit 单次卡片 | 产品授权策略叠加。候选让 Native 已验证的普通 GET/无表单 ENTER 复用现有 task/session CU；声明 POST 的表单仍逐次确认。 |
| 搜索实际成功，助手自己停止 | 榴莲批准后44ms、芒果批准后36ms返回 unknown/inputStopped=false，随后 executor-retired hook 结束；用户确认且提供结果页截图 | 不是用户 Stop，也不是10秒模型超时。未知回执与真实页面效果不一致仍未修复，不能因删确认卡片就宣称解决。 |
| 店铺详情打不开 | 正式观察119给出完整66S链接，模型122/123改为56S；后续真实节点点击才打开66S | 错误地址首先来自模型，暂无工具改写ID证据；不添加店铺、搜索词或强制工具顺序补丁。 |
| 抓取返回登录页，被解释成当前浏览器未登录 | T5独立Firecrawl请求的仍是56S；另有渲染警告。当前Aegis正确66S后来可读 | 抓取环境与当前浏览器登录会话不能混为一谈；无法凭它确定反爬或当前浏览器登录失效。 |
| 刷新已发生，界面仍说未确认 | T8 seq282为document-changed/new-document/inputStopped=true；285是同tab新doc正文 | execution-records对reload/traverse保守固定unknown，属于显示口径问题；不是这次Native unknown。需单独收敛显示合同，不能将页面变化等同用户目标已完成。 |
| 模型说弹窗关闭 | 刷新后正文不再含App提示且店铺内容可读；未取得刷新后独立像素/视口证据 | 有文字层后读事实，不能断言完全无据；遮罩像素消失与滚动回顶尚未独立验证。 |

## 本次候选的输入、处理、输出

1. DSH仍负责原始CU批准、正式事件与终态；不修改官方包、不新增授权状态或队列。
2. Native仍负责实时普通输入控件、焦点、文档、权限版本和单次challenge/指纹。Host接收其已解析预览与当前有效许可，普通GET/ENTER不再发起另一张卡片。
3. 声明POST或没有有效task/session许可时，原单次提交确认保留。没有新人工确认时不制造approvalOutcome或approval/decided事件。
4. Stop、撤权与准备后失效检查保持；unknown仍停止写操作且不重复提交。这次不把unknown改成成功，也不按网站/关键词判定用途。
5. 初始授权说明与模型工具合同同步表明普通按键可发送请求；GET/ENTER不被宣称绝对只读。现有敏感控件检查不等于能识别所有网页脚本的副作用。

## 验证记录

- 新的两项普通GET/ENTER不重复确认测试，在修改前snapshot140实际失败：新审批数1不等于0。
- 使用项目标准 `node scripts/build.mjs` 构建隔离候选，保留既有匹配锁定依赖；未替换正在使用的snapshot139。主工作树依赖不匹配的构建失败保留，不关闭完整性检查。
- snapshot142相关7文件测试151/155。4项均错误地把watch接口首个空快照当成确认卡片；在完全未修改的snapshot139重跑同4项，均同因失败。测试改为沿官方version等待真实pending，原卡片身份、授权前无派发、拒绝与持久化断言保留。
- snapshot143标准构建通过，相关7文件测试158/158，无跳过。覆盖普通Enter的Stop/revoke准备窗口、POST逐次审批、迟回和unknown不重放。
- 独立复审要求把unknown后普通聊天从“有终态”加强为“completed且实际回答42”；该断言已补，snapshot144标准构建与对应单项复测1/1通过。143与144之间只增加这项测试断言，生产实现相同。
- 尚未用候选在真实点评复测；本文件不宣布真实网站验收通过。

## 自动中断下一步

现有只读恢复仅为特定select/navigate建立目标，Enter没有对应后继文档证据。优先研究在停止ACK确认后，通过Native精确见证的后继文档复用一次性只读恢复；仍保持写退役。不能仅凭同源、同标签或时间很近就认领导航，也不能删除HasUserGesture守卫。

最小复现应覆盖真实TypeTool回车后异步fetch再切换新结果文档，以及手动导航、撤权、旧RID、迟ACK负例。本轮尚无这两次的Native导航VLOG，因此没有把旧dp04的gesture结论直接套用到本次。

## 可核查证据

- `.artifacts/cu-login-prep-20261130/user-enter-facts-v1.json` 与 `user-enter-facts-v2.json`：分时正式事件摘要，保留原始会话SHA。
- 同目录 `durian-followup-review.zh-CN.md`、`enter-approval-plan-review.zh-CN.md`、`enter-approval-implementation-review-b-v1.zh-CN.md`、`native-enter-recovery-plan-review.zh-CN.md`：独立审查及范围。
- 同目录 `enter-approval-tests-142.log`、`preexisting-approval-watcher-139.log`、`enter-approval-tests-143.log`：受控测试原始结果，失败不删除。
- 同目录 `enter-unknown-followup-144.log`：最终加强的普通聊天恢复断言；`enter-approval-final-review-b-v2.zh-CN.md`：独立实现与夹具复审。审查提出的恢复断言缺口已补并复测。
- 用户导出 `C:/Users/admin/Downloads/Aegis-session-1408319f-f9d3-46af-b766-25e1e228aa76.md` 与本轮提供的搜索结果、白屏、回车确认截图。

只读取用户授权的官方会话与附件；未读取或复制Cookie、认证凭据，也没有绕过网站登录、验证码或CU工具的访问限制。

# 原生恢复验证的测试探针边界

2026-11-28。用途是补齐待发恢复的真实 Native＋Flash 验证。不是新增产品功能，不改变正式问题、模型、提示词、工具或权限。

## 已有失败与新的可证入口

两次原失败 `pending-flash1/2` 保留；均未发起模型生成。第一次 Native 重载销毁旧 WebContents，第二次重绑已成功但没有取得启动观察器，具体原因未确认。这两次不能作为待发恢复业务成功或失败证据。

当前 `src/client/index.html` 只 defer 加载 `/app.js`；`src/server/app.ts` 从当前独立运行时读取 `dist/browser/app.js`；该脚本随后获取 `/boot`、加载官方模块、创建本页面自己的 Client。现有 `native-session-initialization.test.ts` 已在启动前通过官方 Loader 的 `ctx.inject` 观察公共 `ISessions`，不伪造目录、绑定、回执或服务。

此前尝试的 [Playwright addInitScript](https://playwright.dev/docs/api/class-browsercontext#browser-context-add-init-script) 是现成的页面初始化机制，但本次 Native WebContents 重建链上未取得观察器。官方 API 的一般能力不能代替本环境运行证据。

## 本次准入条件

1. 新独立 snapshot68，399 项源码/构建输入与未插桩的 67 逐字一致；先运行项目标准构建并保留原 build exit0 回执。不修改主工作树的产品代码、旧快照、已安装依赖、Native 或用户 Profile。
2. 仅在该测试副本的产物 `dist/browser/app.js` 前接入既有观察器。原产物完整复制到运行时目录之外，原 bundle 作为后缀必须逐字一致；原始、探针前缀、最终脚本的 SHA/长度和标准构建回执另行绑定。
3. 原 bundle 顶层以 `"use strict";` 开始。前缀也保留同等严格指令，再用独立 IIFE 隔离局部变量，不能因前置语句破坏原严格语义。这依据 [ECMAScript 对 Directive Prologue 的定义](https://tc39.es/ecma262/#sec-directive-prologues-and-the-use-strict-directive)，不是只核后缀字节便假定语义不变。
4. 在实际 Native 首次自然启动时观察同一产品 Client，不重载、不用 Playwright 注入、不再手工拼 CDP session router、不创建额外 Client/Host/page/context。保持原页面、文档和 SID；正式 SDK 负责保留、准入、投影和队列。
5. 探针不只是只读：它还对唯一测试排队消息的精确 SID/RID/mode 补入实际 selection header，属于明确的测试接线。请求 body/auth 和其他请求保持原样；不把这一步冒充 UI 排队验收，也不保存 capability/header 凭据。
6. 正式测试前必须证明观察器、实际 view 和 `retain.ready` 已就绪，原页/标签/SID 真实，且模型生成请求为零。实际服务返回的 `/app.js` SHA 与探针产物核对；脚本加载的网络时点仍以探针就绪及实际运行证据补充，不能单凭磁盘文件证明全部交付。
7. 原冻结业务断言完整保留：自然长回答、实际 UI Stop、真实原页导航、UI 继续、原 pending 一次消费且问题归属正确、首 HTTP 不含后来页面正文、答案 7/17、无无关工具或授权、完整 DOM 及原身份/退出门。

## 允许的结论

成功时称为“带受限测试探针的真实 Aegis、真实 Flash、实际 UI 停止/继续验证”。官方 API 排队是布置步骤。测试探针单独证明身份，原构建与插桩后的运行时分别记录。它不能替代未插桩原包、用户 Profile、所有取消窗口或所有模型的验收。

另行运行最新未插桩 67 的核心七问，验证聊天、搜索、共享阅读、当前页/新标签/自动共享及后续问题，避免用单个恢复场景替代目标全范围。所有新生成请求只允许官方 Flash、低思考，密钥从既有用户环境读取。

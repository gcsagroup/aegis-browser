# ADR-002：官方 Client 图加载，产品只适配构建与页面入口

日期：2026-11-06。状态：受控页面验证后采纳；Chromium WebUI 与真实物理载体待验。本决定推进 ADR-001 中尚未验证的正式图加载，不改变运行与状态归属。

## 输入、职责与输出

Host 的官方 `ClientModuleRegistry` 从实际 Loader 条目生成图、资源批次和注入。产品的 Host 入口只提供包元数据与 Client 资源，不伪造任何服务。

页面使用公开的 `dsh-client-web/injections` 执行官方注入；`bootAssistantPage()` 将官方 facade 创建的 ModuleSystem 交给官方 Loader，由它激活整张图。输出是已激活的官方服务及消费它们的产品插件。任何必需插件缺失或未激活，启动就失败。

`__DSH_TRANSPORT__` 只在官方 facade 接受本次创建后绑定。重复启动不能改写已被接受的连接，不另建一套启动或连接状态机。

## 决定与取舍

1. 产品 Client 构建成官方注册工厂，页面壳单独编译；运行时仍由官方 ModuleSystem／Loader 加载，不手工调用工厂。使用已发布的入口，不依赖 npm 中缺失的私有源码路径。
2. 平台表采用官方公开的 `staticModules` 输入，只提供当前图需要的 8 个真实命名空间：React、JSX runtime、ReactDOM、ReactDOM Client、Cordis、Zod、Client Store、UI Slots。表及实际图在回归中核对。新增插件时重新检查依赖闭包，禁止用占位对象填表。
3. 不导入整个官方 Web 产品根入口。它会额外引入本版未用的界面与构建依赖；本版只复用正式注入、模块和服务。官方 renderer 依赖仍正常装配，不以空服务替代。
4. 固定 Cordis Loader 成品包含 Node 后端导入。浏览器构建只对该确切导入文件的五个已知 Node 模块采用受限适配，沿用官方 Web 构建的后端发现常量。`createRequire` 及实际文件后端调用会抛错；其他导入者或新 Node 模块使构建失败。这不是通用 Node polyfill，也不是原生安全边界。
5. 执行基线以精确 npm 版本、锁文件 integrity 与实际图标记为准。参考源码 `fcc0ad46…` 与包内构建标记 `c59d10a` 分开记录，不改写官方标记来假造一致。

## 验证与边界

实际 Host 图和资源在单一 jsdom 页面运行域中加载，页面没有全局 `process`／`require`／`fs`。传输用真实官方逻辑流的进程内载体，按接收端运行域解码 JSON；没有建立真实 HTTP 监听器。

成功用例要求 Client 收到预期持久回复、`completed` 终态且无模型错误；只看到“已接受、空闲或 turn/end”不足以判断成功。失败提供方、缺少资源、缺少注入、并发重复启动及额外 Node 导入另有反向回归。

本阶段没有证明 Chromium WebUI 的 CSP、Trusted Types、动态模块策略或隔离；没有证明 SDK 所有 native-import fallback 被禁用；没有验证真实模型、文本增量显示、附件二进制、跨进程背压、进程异常或浏览器权限。上述验证通过前不把此壳开放给普通网页。

审查与反例见[Client 加载阶段记录](reviews/2026-11-06-client-loader.zh-CN.md)。

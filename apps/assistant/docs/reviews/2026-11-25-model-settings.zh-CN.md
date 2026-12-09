# 目标 3：模型配置与设置入口

2026-11-25；工作树 `codex/assistant-foundation`，基线 `032a05dd223c74200e94becb8a696bd17ab67436`，当前包含未提交改动。本记录不表示原生浏览器已更新。

## 输入、输出与责任

浏览器 AI 设置接收当前 Profile 用户输入的名称、协议、地址、Key 和模型；原生代理只转发固定配置命令，不给 renderer Host token、文件路径或任意 RPC。Host 验证草稿，调用官方 settings/ConfigEditor、credentials、pi-ai 发现和隔离的真实模型测试。Session、Agent、日志与终态仍归官方 Host，表单只管理草稿和回执显示。

借鉴 Gemini/DSH/Nanobrowser 的既有实地观察、CodeBuddy 源码，以及普通聊天产品 Open WebUI/Jan 的配置文档。选择连接列表与单个编辑区，主字段直接可见，高级能力折叠；旧翻译/摘要等设置收进独立折叠区。侧栏删除重复模型/共享设置项，改为打开浏览器 AI 设置；会话模型与共享控制保留在输入框旁。

## 实施与独立审查中确认的缺陷

| 确认依据 | 修复及验证 |
|---|---|
| 旧 runtime-profile 每次重写用户 patch；ConfigEditor 只从正式 bundle 合成可编辑继承层 | 应用自己的 composition bundle，生成层与用户补丁分开；重启不覆盖用户层；真实官方 Host 回归 |
| `default(B)` / `remove(B)` 并发及删除当前默认 model 可留下悬空默认；SDK 后台保存不等待 RPC | 官方默认服务的小子类只围住真实保存 Promise，管理写共用同一短围栏；冲突拒绝 BUSY；提交前拒绝删当前默认；受控暂停真实 ConfigEditor 回归 |
| 子类入口 name 与旧官方 default patch name 不同 | v3 首次复制 v2 全量补丁并只迁移该 name；旧目录不改，已有 v3 不再读旧备份；实际重开回归 |
| 同地址编辑会重置未暴露的两项超时 | 保留原值；地址/协议变化不带旧 header/compat/key；保存与测试时都由 Host 校验凭据复用条件 |
| Key 与设置是两个存储；回执丢失后误删新 Key 会让已提交路由断键 | 每次替换用新引用；失败仅在磁盘与 live 均不引用时清理；不确定则保留；真实调用验证旧键保持及已提交新键不被删除 |
| 新会话缓存旧 catalog.default，Host 已更新而 UI 显示旧模型/思考档位 | 每次绑定刷新目录、失效旧响应；加载完前禁止发送和模型切换；多视图、冷恢复及思考开关回归 |
| 普通启动可能无 Runtime；SPA 换分类后旧取消被路径拒绝 | Runtime 判空；新请求仍要求 AI 设置路径，退休已有请求只接受同一受信任文档；回调再次检查当前文档/服务。仅源码审查，未原生运行 |
| 旧地址的迟回及已完成候选列表可污染新草稿；无效默认禁用修复按钮 | 草稿版本/取消使旧操作失效，地址/协议/Key 变化清空候选；允许给同连接有效模型重新设默认；实际表单 TS/HTML 的内存 DOM 回归 |

两处旧模型投影 fixture 拦截 stream/open，但实际载体早已是 stream/read；测试改接真实载体，保留“回执先到不能解锁发送”的断言。两视图写同 CID 草稿触发既有 CAS 冲突，测试明确断言提示与本地输入保留，再验模型投影，没有去掉冲突机制。

## 实际验证

- 标准 `apps/assistant/scripts/build.mjs`：通过。使用项目私有 Node v24.22.1、固定 DSH 0.2.2-rc.1；未修改官方安装包。
- 浏览器表单单文件严格 TypeScript 检查：通过。不是整个 Chromium WebUI 构建。
- 最终 11 个相关测试文件 **52/52 通过，0 失败、0 取消**：`.artifacts/exa-firecrawl-native-20261124/goal3-regression-final.log`。覆盖 Host/HTTP/compiled Client、实际表单源码、官方投影、启动与授权回归；不与早期重测计数相加。
- 受控本机服务收到真实模型请求及 Key，测试只发固定短文字；另验证未配置 Host 的真实空会话禁止发送，配置后目录刷新、正式回答到达；关闭重启后仍能调用。
- 状态/patch 不回显 Key；另一 dataRoot 不继承模型与凭据；迟到结果、取消、401、空回答、错误协议、保存冲突、提交回执丢失有回归。
- 标准 Native `assistant-dev.ps1 -Action plan -NativeScope ui ...` 仍被 `chrome/browser/devtools/protocol/devtools_protocol_browsertest.cc` 既有无关变更挡住，日志 `goal3-native-plan.log`。没有覆盖该文件、扩大白名单或绕过构建入口。

## 保留的限制

新增用户连接本阶段要求 Key；官方 pi-ai 的 OpenAI 兼容协议省略 Key 后真实调用失败，不塞假 Key、不借其他产品凭据。原有公司服务的无认证适配器保留。获取列表不能替代真实模型测试；高级能力由用户按服务文档声明，短文字测试不验图片/长上下文/推理能力。

credentials 本地后端是当前 Profile 的文件存储，不宣称系统钥匙串或额外加密。替换/移除后不立即清理旧引用，防止断掉已准备请求；未引用凭据暂保留。移除确认明确告知不会擦除本机密钥。

**未验收**：真实第三方账号、原生 C++ 编译/测试、真实设置页入口、Native Profile/文档拒绝、物理窗口与视觉体验。用户已明确要求无法完成的验证记录并跳过，继续下一目标，不等待手测。

最终独立有限复查通过，已读取 52/52 终态日志并复核实际源码，未发现当前范围内新的确定缺陷。目标 3 工程阶段收尾，自动通过不冒充整机产品验收。

# 浏览器内置助手的 LLM 交付方式：六款产品对照

核对日期：2026-11-26。范围是普通用户使用的浏览器助手，包括首次使用、账号、模型运行位置、自填 API Key、本地下载和相关设置。依据为官方使用指南、隐私说明、套餐表及端侧 AI 文档；本轮没有安装或实际操作六款浏览器，不把文档核对称为实机验收。没有修改产品代码、依赖、模型配置或下载新权重。

## 结论

这六个样本中，普通用户入口以厂商提供的在线服务、或者第三方聊天服务为主；自填开发者 Key 和本地模型不是这些入口的共同前提。浏览器也可以支持端侧模型，但必须区分主助手、本地功能/API，以及高级用户自己运行模型三件事。不能从“内置”“历史保存在本地”推断主助手在本机推理。

Aegis 应先确定向普通用户交付哪一种可用服务，再决定设置页。我的建议是借鉴 Brave 的默认服务与高级连接分层、Chrome 的浏览器权限入口，以及 Opera/Edge 对本地模型的按需管理。采用在线默认还是本地默认，仍取决于可运营的公网服务、成本和本机通用模型实测；本轮不批准任何具体模型接入。

## 用户是否应该下载本地模型

有成熟先例，不属于反常做法。Edge 在需要时按设备条件下载，Opera Web AI 在用户主动开启后下载，Chrome 端侧 API 也有首次下载与就绪状态；这些是端侧功能的交付流程，不能推成它们的主侧栏默认全部本地运行。[Edge 下载机制](https://blogs.windows.com/msedgedev/2026/11/19/hybrid-intelligence-on-the-web-introducing-aion-instruct-and-prompt-api-in-microsoft-edge/)、[Opera 启用流程](https://blogs.opera.com/news/2026/10/webai-local-ai-for-the-web-now-in-opera/)、[Chrome 端侧 API](https://developer.chrome.com/docs/ai/get-started)

产品判断：对普通用户，合理入口是浏览器先解释用途、大小、设备要求和数据去向，用户点一次启用，浏览器负责下载校验、安装加载、进度、失败恢复与删除。用户不需要知道 GGUF、推理服务器或 API 协议。下载完成后本地模型可以在无推理服务网络连接时工作；联网搜索和网页访问仍受各自网络依赖约束。

让用户自己找权重、装框架、启动服务、配地址，适合作为高级自管选项，不适合作为普通消费者第一次聊天的必经步骤。Brave BYOM 的本地示例正属于这类可选配置。[官方流程](https://support.brave.app/hc/en-us/articles/34070140231821-How-do-I-use-the-Bring-Your-Own-Model-BYOM-with-Brave-Leo)

是否把本地模型作为 Aegis 默认，仍须用候选通用模型验证中文对话、目标工具、延迟和目标硬件；不能仅因“4B体积小”就承诺完整 Agent。以上是建议，尚未实现或验收。


## 默认入口对照

“未要求 Key/下载”指官方普通使用流程没有这一前置步骤，不代表该浏览器没有任何高级接口或内部模型组件。地区、账号、平台和订阅可能影响具体功能。

| 产品与范围 | 普通用户怎么开始 | 模型服务由谁负责 | 自填 Key／本地下载的位置 |
|---|---|---|---|
| Gemini in Chrome 主助手 | 符合条件的用户登录 Chrome，首次点击 Ask Gemini 同意启用，然后提问并管理共享标签 | Google 的 Gemini 服务处理共享内容；不是让用户部署 Gemini API | 普通流程未要求开发者 Key 或下载主模型；Chrome 的端侧模型 API 是另一条能力。[使用指南](https://support.google.com/chrome/answer/16283624?hl=en)、[数据说明](https://support.google.com/gemini/answer/13594961) |
| Edge Copilot 主助手 | 当前专用指南要求个人 Microsoft 账号登录 Edge，再打开 Copilot | Edge 决定发送哪些获准上下文，Copilot 服务接收并回答 | 普通流程未要求 Key 或下载模型；Edge 的本地 Web API 单独交付。[使用指南](https://support.microsoft.com/en-us/edge/copilot/getting-started-with-copilot-in-microsoft-edge)、[数据边界](https://learn.microsoft.com/en-us/legal/microsoft-edge/privacy) |
| Brave Leo 默认服务 | 首次启用确认后即可使用免费层，无须 Brave 账号；更高限额有 Premium | 默认模型由 Brave 的服务基础设施托管；聊天历史可仅保存在设备 | BYOM 是可选高级入口，可接本地框架或远端 API。[当前帮助](https://support.brave.app/hc/en-us/articles/20958609786637-How-do-I-use-Brave-Leo) |
| Opera AI 主助手（原 Aria 产品线） | 点击 AI 按钮即可免费聊天，不要求 Opera 账号；账号提供历史等增强能力 | Opera AI 引擎连接多个模型服务；FAQ 明确存在 Opera 与模型方服务器处理 | 默认流程未要求自填 Key 或本地模型下载；Web AI 端侧能力另行启用。[产品页](https://www.opera.com/features/opera-ai)、[当前 FAQ](https://help.opera.com/en/browser-ai-faq/) |
| Comet Assistant | 面向用户提供 Perplexity 服务与套餐内的助手能力，而不是开发者 API 接入向导 | 按任务需要向 Perplexity 发送必要页面上下文 | 本轮核到的助手及套餐文档未要求用户配置推理 API Key 或下载本地模型；不能据此证明不存在任何实验选项。[数据说明](https://www.perplexity.ai/help-center/comet/en/articles/12867415-comet-assistant-privacy-data-use)、[当前套餐](https://www.perplexity.ai/help-center/en/articles/11187416-which-perplexity-subscription-plan-is-right-for-you) |
| Firefox 的 AI chatbot 侧栏 | 从侧栏选择聊天服务，随后按该服务的账号与条款使用；是否要求账号因服务、任务和地区而异 | 用户所选的第三方聊天服务 | 是选择服务，不是输入模型 API 地址，也不是下载 Firefox 自带完整 Agent 模型；不把该侧栏等同于其他 Firefox AI 产品。[当前帮助](https://support.mozilla.org/en-US/kb/ai-chatbot) |

## 必须分清的细节

### Chrome：主助手与端侧 API 并行存在

Gemini in Chrome 的共享页内容与 URL 会由 Gemini 收集处理。浏览器设置的 AI innovations → Gemini in Chrome 管理入口显示和权限；会话中管理共享标签。它不是面向消费者的 API Key 设置器。[使用与设置](https://support.google.com/chrome/answer/16283624?hl=en)、[数据处理](https://support.google.com/gemini/answer/13594961)

Chrome 的 built-in AI APIs 则允许网页/扩展调用设备上的模型，首次使用需下载，并有设备与语言条件；文档区分不可用、需下载、下载中、可用。这里能借鉴的是下载和就绪反馈，不能把 Nano/API 的本地运行结论套到 Gemini 侧栏。[端侧模型与下载](https://developer.chrome.com/docs/ai/get-started)

Gemini 还有按套餐及功能区分的使用限额，达到限额会告知用户；“浏览器内置”不等于不限量或无需运营成本。[自动浏览及限额](https://support.google.com/chrome/answer/16821166?hl=en)

### Edge：不要拿旧 Phi-4-mini 资料代替当前主助手

Copilot 的普通使用流程由账号和浏览器上下文权限构成；向服务发送上下文不等于同步整个浏览器。当前使用指南与较旧隐私页的具体设置路径/上下文字段可能不同，产品设计只借鉴边界，不照抄旧开关。[当前入口](https://support.microsoft.com/en-us/edge/copilot/getting-started-with-copilot-in-microsoft-edge)、[隐私说明](https://learn.microsoft.com/en-us/legal/microsoft-edge/privacy)

2026-11-19 官方更新已把 Edge 端侧小模型从 Phi-4-mini 换为 2.3B Aion Instruct，并说明按需下载、设备筛选及关闭后移除；Prompt API 为 origin trial，Decisions API 为开发者预览。这是网页 API 的交付说明，不是 Copilot 主侧栏已经改成本地模型的证据。[最新端侧公告](https://blogs.windows.com/msedgedev/2026/11/19/hybrid-intelligence-on-the-web-introducing-aion-instruct-and-prompt-api-in-microsoft-edge/)

### Brave：最接近我们要参考的产品分层

免费 Leo 不要求账号，但默认模型仍由 Brave 托管。“聊天历史仅在本地”说的是保存位置，不能解释成不经过云端推理。[当前帮助](https://support.brave.app/hc/en-us/articles/20958609786637-How-do-I-use-Brave-Leo)

BYOM 另外放在 Settings → Leo：远端连接由用户填写地址、模型和凭据；本地模式示例要求先安装运行 Ollama、拉取模型，再连接 Leo，本地服务不要求认证时 Key 可空。换言之，Brave 把开箱服务和高级自管连接分开，没有要求所有消费者先搭本地服务器。BYOM 直连也不自动继承 Brave 默认服务的隐私代理。[BYOM 官方指南](https://support.brave.app/hc/en-us/articles/34070140231821-How-do-I-use-the-Bring-Your-Own-Model-BYOM-with-Brave-Leo)

### Opera：当前本地能力确实存在，但不要混到默认助手

当前 Opera AI 的普通入口是免账号在线服务。[当前 FAQ](https://help.opera.com/en/browser-ai-faq/)

2026-10-27 的 Web AI 是另一条早期预览：用户在设置主动开启后，浏览器下载兼容模型，网站/扩展通过 API 使用 Opera 内置推理引擎，无须用户另配本地服务器或 Key，并受设备与平台条件限制。它比让用户先安装 Ollama 更接近“产品管理本地模型”的交付方式；不能据此说 Opera AI 主侧栏默认离线运行。[Web AI 公告](https://blogs.opera.com/news/2026/10/webai-local-ai-for-the-web-now-in-opera/)

### Comet：免费浏览器、助手套餐和开发者 API 是不同商品

当前套餐表把 Browser Agent queries 单独列出，Free 栏为 No，其他套餐列额度；旧的“浏览器免费开放”公告不能证明今天所有自动化功能免费。API Platform 另面向开发者，不能把 API 付费/Key 当成普通助手的使用步骤。[当前套餐](https://www.perplexity.ai/help-center/en/articles/11187416-which-perplexity-subscription-plan-is-right-for-you)

Comet 按请求需要发送必要页面上下文，提供助手开关、站点屏蔽及首次启动代理的许可选项；设备保存浏览器资料与在线处理助手任务可以同时成立。本轮没有复现全新安装登录流程，故不声称所有平台的强制登录时机已实机确认。[数据与许可说明](https://www.perplexity.ai/help-center/comet/en/articles/12867415-comet-assistant-privacy-data-use)

### Firefox：有价值的低门槛入口，但产品责任不同

Firefox 允许用户选择外部聊天服务，服务方的账号、限额和条款仍由服务方负责。这个样本说明浏览器可以提供聊天入口而不自营推理服务，但本轮文档不能证明它具备与 Aegis 一样的跨页操作合同。不能把“嵌入一个网站”直接当作现有 Agent 后端的替代。[官方指南](https://support.mozilla.org/en-US/kb/ai-chatbot)

## 对照 Aegis 实际代码

代码身份：codex/assistant-foundation，HEAD 032a05dd223c74200e94becb8a696bd17ab67436；工作树有既有未提交修改。本轮核对的是当时磁盘文件，不把 HEAD 当作干净源码快照。

- Host 挂载官方 DSH 模型适配与凭据服务。用户连接与部署连接分开；现有“模型连接”承担高级配置职责，而不是用户账号/套餐后台。[host.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/host.ts:108)、[model-settings.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/model-settings.ts:44)
- 当前自定义连接的保存、获取模型列表及测试均会经过 draftKey；auth=none 被拒绝。共享请求类型保留 none，但当前 WebUI 草稿固定 auth:key；不能据此声称普通用户已经能直接添加无认证本地服务。这是本轮源码发现的方案差距，尚未复现 UI，未修复；也不代表公司部署适配器必须用 Key。[model-settings.ts](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/model-settings.ts:75)
- 本轮未取得可随公网发行使用的厂商服务、账号、额度与持续运营交付证据。不能把公司局域网接口当作消费者默认服务。
- 先前 4B 研究资产及现有接线核对，不构成已交付通用本机模型的证据；本轮没有新下载或真实模型能力测试。[已有状态报告](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/docs/research/2026-11-26-llm-reliability-and-local-4b.zh-CN.md)

## Aegis 建议方案：待确认，未实现

| 交付层 | 用户看到什么 | 谁负责、接收什么、输出什么 |
|---|---|---|
| 默认助手 | 初次打开说明服务与数据范围，然后启用/登录即可；不先要求 API 地址和 Key | 若走在线：产品提供可公网使用的受管服务，服务接收获准上下文并返回流；若走本地：产品负责兼容模型、引擎、下载校验、加载与资源状态，返回本机推理流 |
| 可选本地能力 | 支持的设备可主动下载；显示大小、进度、加载、不可用原因和删除入口 | 本机管理器拥有模型资产和所属引擎；不另建聊天轮次、历史或任务重放队列 |
| 高级连接 | 自定义 API／连接已有本地服务，明确模型、认证和能力测试 | 现有官方适配及凭据服务负责格式、流与秘密引用；保留用户自管连接能力 |
| 浏览器 AI 设置 | 入口/快捷键、默认共享、操作许可、站点限制、本地资源及服务入口 | 浏览器拥有权限和 Profile；侧栏提供当轮共享与操作状态，避免两份互不一致的开关 |

这是从样本归纳的建议，不是行业强制标准。若公司愿意运营公网服务，建议默认采用受管在线服务，把自填 Key 放高级设置；没有这项承诺时，先评估通用本地模型的基础能力与硬件交付，再决定是否本地默认。4B 的参数大小、别家采用小模型或旧 CU 专项分数，都不能代替普通对话、搜索工具与网页操作的真实验收。

本地推理只改变 LLM 的计算位置，不自动让联网搜索、网页抓取离线可用。当前搜索/获取服务仍要单独声明依赖和故障边界。未经允许不能从本地模式静默转云端；在线额度不足、设备不支持或模型加载失败，都应有明确状态和恢复入口，不伪造已完成。

## 验证与待办边界

已做：六款官方产品流程/数据说明核对、当前关键端侧更新及套餐核对、Aegis Host 与模型设置源码核对。未做：六浏览器实机首启、账号/付费测试、各地区可用性验证、新模型推理或产品验收。没有改产品，因此没有为本轮文档调研重复构建或跑产品测试。

下一步先把默认服务责任、允许的数据范围和基础能力验收定下来，再评估具体通用模型/引擎。继续复用官方 DSH 的会话、流、停止及恢复职责，不因增加本地模型再维护一套 Agent。

独立审查已读取实际文档、关键官方页面与当前源码：主结论无阻断；审查建议区分共享类型中的 none 与 WebUI 固定 auth:key，已按实际文件复核并改准。审查仅覆盖本轮研究和源码陈述，不代表六浏览器实机或 Aegis 产品验收。

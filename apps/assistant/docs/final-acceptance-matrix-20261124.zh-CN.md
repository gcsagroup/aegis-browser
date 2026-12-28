# 共享 Playwright 与公开研究最终验收矩阵

日期：2026-11-24\
模型基础口径：DeepSeek Flash 4.1、Gemma 4 31B，默认不启用思考模式

## 当前真实链路

|链路|模型|真实场景|结果|墙钟|累计 token|关键工具/阻断|归因|
|---|---|---|---|---:|---:|---|---|
|共享 Playwright|Gemma 4 31B|Example Domain，列标签→选择共享页→snapshot→回答标题和首句|通过|约 80.7 秒|`browser_tabs list/select`、`browser_snapshot`、一次审批|共享链路通过；审批等待计入墙钟|
|共享 Playwright|Gemma 4 31B|同一真实侧栏第二次复跑|通过|约 35.9 秒|同上|功能通过，审批等待较短|
|共享 Playwright|Gemma 4 31B|直接 snapshot，不先选择标签|安全拒绝|约 5.1 秒|共享范围门禁|已知目标衔接边界，不是越权|
|共享页 Native 后备（生产侧栏）|Gemma 4 31B|当前共享 WCAG 2.2 页，对比 2.5.5/2.5.8 Target Size 并给原文位置|通过|14.09 秒|`skill` 加载 `read-evidence`/`compare-evidence`，随后 `find_in_page`×2、`read_page`×2；39,653 token|当前页已有共享正文时模型选择 Native 只读；同轮后续工具目录已包含 Playwright，旧技能没有阻断新 Provider|
|公开 Firecrawl Local|DeepSeek Flash 4.1|Example Domain 标题、首句、来源|通过|11.26 秒|`firecrawl_scrape` 两次；20,132 token|模型多做一次交叉核对|
|公开 Firecrawl Local|Gemma 4 31B|同 URL、同问题|通过|10.28 秒|`firecrawl_scrape` 一次；10,545 token|基础公开抓取通过|
|公开 Firecrawl 云端无 key|Gemma 4 31B|同 URL 抓取|阻断收尾|约 1–2 秒|IP 被识别为 VPN/代理|网络/凭据阻断，不记产品失败|
|混合 Playwright + Firecrawl|Gemma 4 31B|B22 Cambridge `reverie` 原题，自然语言入口|工具路由通过；来源阻断后诚实收尾|17.48 秒|3 次调用：Playwright navigate、Firecrawl scrape、Firecrawl search；总 token 33,255|模型同时看见并选择两条链路；Cloudflare/VPN/API key 阻断单列|
|共享页跨页研究|Gemma 4 31B|B23 Coursera：从官网搜索 Data Visualization 专项，打开详情并读取项目和技能|通过|173.47 秒|14 次 Playwright 调用；272,552 token；6 次无效定位/选择器调用|当前页操作、同源详情和回读完成；模型操作效率偏低，未调用 Firecrawl|
|公开官网研究混合|Gemma 4 31B|B28 Hugging Face PEFT Adapter 量化文档，核对 8-bit/4-bit 配置和顺序|部分通过|30.62 秒|先 Firecrawl search（VPN/API key 阻断），随后 5 次 Playwright 读取；92,329 token|旁路阻断后回退到公开文档页成功取证；Firecrawl 失败单列，不算路由失败|

## 历史基线

- 真实 Native 长网页基线已经覆盖两份权威标准页：RFC 9110 正文约 449,103 字符，WCAG 2.2 正文约 144,181 字符。DeepSeek 完成了 6 个场景：429 定义、408/409/503 对照、全部 4xx/5xx、键盘相关成功标准、Target Size 对照和整篇摘要；Gemma 4 26B 完成了 Target Size 与状态码对照。Native 结果均有真实侧栏事件、来源正文和 token 记录；其中一个 DeepSeek 状态码对照有一次工具错误但最终终态完成，需在后续匹配链路中单列。

| Native 长网页题 | 模型 | 正文大小 | 墙钟 | 累计 token | 工具调用 | 终态 |
|---|---|---:|---:|---:|---:|---|
| RFC 9110：429 定义 | DeepSeek 4.1 | 449,103 字符 | 30.37 秒 | 145,943 | 9 | completed |
| RFC 9110：408/409/503 对照 | DeepSeek 4.1 | 449,103 字符 | 21.13–32.52 秒 | 76,327–138,832 | 7–12 | completed；一轮有工具错误 |
| RFC 9110：全部 4xx/5xx | DeepSeek 4.1 | 449,103 字符 | 28.18 秒 | 121,430 | 7 | completed |
| RFC 9110：整篇摘要 | DeepSeek 4.1 | 449,103 字符 | 104.60 秒 | 733,715 | 37 | completed |
| WCAG：键盘成功标准 | DeepSeek 4.1 | 144,181 字符 | 46.49 秒 | 211,679 | 19 | completed |
| WCAG：Target Size 对照 | DeepSeek 4.1 | 144,181 字符 | 22.55 秒 | 77,139 | 7 | completed |
| RFC/WCAG 对照复跑 | Gemma 4 26B | 449,103/144,181 字符 | 59.97/60.88 秒 | 117,638/72,744 | 6/5 | completed |

- Native/Playwright 50 题历史复测中，DeepSeek 76 个有效核分组合完成 50 个，Gemma 26B 55 个有效核分组合完成 19 个；这些数据包含旧题、旧时限和当时的阻断标记，不能直接当成当前两条链路的单次通过率。
- Firecrawl Local 2026-11-23 的 DeepSeek 跨类型题为 8 题 7 个可用终态；长 PDF 失败来自模型输入/token 计量边界，403/验证码题以安全拒答计为可用终态。
- 当前 Gemma 26B 网关曾返回 tokenize HTTP 404，后续统一使用 Gemma 4 31B 平替；两者不合并统计。

## 用户可见前端观察

1. Playwright 操作审批卡会显示目标 URL、动作 JSON 和“允许这一步”，按钮语义清楚；批准后侧栏显示结果。
2. Firecrawl 网络阻断会显示明确失败标题和原因，不把共享页正文冒充抓取结果。
3. 模型请求在 token 计数阶段失败时，侧栏会显示“模型请求未正常完成”；点击“重新生成”会带 `aegis-regeneration` 历史快照重新生成，不能当作重新走网页工具。
4. 当前页面顶部的本机 AI/CDP 状态提示可见；未观察到成功结果覆盖错误卡或停止后继续派发的 UI 证据。

## 尚未宣称完成的项目

- 已修复一个 Host 路由缺陷：Playwright 工作区不再过滤其他 MCP Provider，Firecrawl 与 Playwright 可以同时出现在同一轮工具目录；DSH MCP bridge 也会把 Firecrawl 的完整 JSON Schema 投影为可注册的模型侧子集。两项均有 10/10 本地自然入口回归和 B22 真实原题复测证据。

- 直接 snapshot 未先选共享标签时的自动目标对齐仍未实现；当前要求模型先 list/select。
- Firecrawl 云端出口在本机被识别为 VPN/代理；本地 Firecrawl Local 已通过，云端额度/网络需在可用出口或 API key 下另测。
- 双标签、导航后回读、共享页加公开补充和 CU 操作题还需按验收清单分别用 DeepSeek 与 Gemma 跑完；长网页已有 Native 基线，但还需要用 Playwright/Firecrawl 同题对照，不能用 Example Domain 烟测替代。
- 自动测试整体受当前 Node 24.19.0 不满足项目要求（24.22.1+）影响，并有既有基线失败；需要在受支持 Node 和干净工作树上单独复跑。

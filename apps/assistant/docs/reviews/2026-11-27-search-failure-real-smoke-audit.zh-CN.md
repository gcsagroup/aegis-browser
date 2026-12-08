# 搜索失败短状态：真实模型窄场景审计（2026-11-27）

结论：两个有效样本均通过本次窄场景检查。**真实模型实际调用搜索、正式错误入档、短状态可见而来源按钮隐藏；授权重开不重搜、不换 SID；下一问回答15且当前轮无工具、无搜索状态。** 这不是查询到真实新闻的验收。

范围是实际 Aegis `chrome.exe`、真实 Host/Client/UI 与真实 Ollama。搜索 Provider 刻意抛出 `SearchProviderError('rate-limit', 429)`，没有执行真实 Exa 搜索或复现 Exa 网络故障。本次也不是 Native broker、原生侧栏、Profile 导航或 chrome-untrusted 验收。审计只读既有产物、静态驱动及源码，未启动服务、模型、浏览器、网络请求或构建。

## 有效样本

两组正式用户消息都逐字为“查下今天 OpenAI 有什么新闻”“那算了，7加8呢”，分别始终使用各自一个 SID。

| 样本 | 首轮真实行为及正式事件 | 失败 UI / 授权重开 | 同 SID 第二轮 |
|---|---|---|---|
| g4-search-fault3 / gemma4:31b | 2282ms；web_search 1次，tool/result seq11为 `AEGIS_SEARCH_RATE_LIMIT`；turn/end seq16 completed | “搜索遇到问题”可见；状态容器可见，来源按钮隐藏，dialog关闭；重开后搜索计数仍1 | 1051ms；正式答案15；0工具；end seq25 completed；当前状态为空且隐藏 |
| ds-search-fault1 / deepseek-v4.1-flash:1017 | 6918ms；web_search 4次，错误 seq12/13/18/23均同码；首两个调用属于同一step；end seq28 completed | 同样的短状态与隐藏按钮；授权重开后搜索计数仍4 | 1097ms；正式答案15；0工具；end seq37 completed；当前状态为空且隐藏 |

合计5次真实模型工具请求/5次正式错误，4个正式 completed。错误来源为受控 Provider，不是5次真实外网限流响应。两个模型均说明无法检索，没有虚构已取得的新闻；DS 多次尝试后本次仍收敛，但不能外推为所有限流场景都会快速结束。

独立从 events 重建的首轮搜索投影分别有1/4条失败记录，sources均0；第二轮搜索投影为空。记录中的正式 assistant/message 与报告答案一致，本地用产品 Markdown 渲染器重算后，去掉行内短状态的 UI 文本与正式答案一致，4/4吻合。

已独立查看四张截图：两张 failure.png 均能看到灰色短状态，没有空来源按钮；两张 next-chat.png 显示15，当前回答旁无搜索状态。旧轮失败记录应留在旧轮，不要求整份历史删除该事实。

重开使用 driver 已持有授权的 `open()`，重新提供启动 capability 后恢复同一 SID；静态驱动的计数断言、完整正式事件中工具总数及下一轮0工具互相吻合。没有以新 SID 或重搜挽救旧结果。

## 身份及退出边界

两组保存的驱动 SHA256 均与 driver-at-run.mjs 一致；以下3项 source/dist 身份起止相同，审计当前重算也匹配：

| 路径 | SHA256 |
|---|---|
| src/client/turn-evidence.ts | `e44cbe40a2c043431e943c9e6102ad701e32ce57dd4ddd655597839a633f6dcd` |
| dist/src/client/turn-evidence.js | `a65353b5e22f9e8565a10269605ce7b4dabdc1f920fe3f22035bf98aea862643` |
| dist/browser/app.js | `980758edfd79d4fe92cf46e20ff9e63dc7958a72fb6c4284b0b35d6f3a143baa` |

实际浏览器记录版本为155.0.8059.80；当前 `chrome.exe` SHA256 与两个报告相同：`61c4f30fea713b75856d19af51c503d275293ffca986471e79f3c5ce1e6229fc`。这里只核这3项及浏览器二进制，没有扩大为202路径冻结审计。

两份外层 runner exit文件均为0，consoleErrorCount均0。driver finally 调用了 context/browser/app/Host 清理，但会吞掉清理错误，且没有 OS 退出或 close ack 记录。因此**只能报告 controller exit0、清理已调用，不能宣称浏览器 OS 正常终止或无 forced kill**；与先前 Native gtest 样本的退出证据不同。

## 保留的驱动失败

- g4-search-fault：ESM 载入 playwright-core 的 chromium 取得方式不匹配，记录 TypeError、0业务轮次、外层exit1，不计产品失败。
- g4-search-fault2：第一轮已真实完成并显示短状态；随后裸 reload 等待超时、外层exit1。当前 [app.ts:193](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:193) 读取一次 capability 后即移除 URL hash，并要求初始化时有合法 capability。v3改用既有授权 `open()` 重开符合入口合同，未改产品来绕过授权。

本报告没有复制 URL fragment、凭据、完整设置或 stderr 原文，也没有读取 Profile 凭据存储。只把当前受控故障的可见状态与后续聊天恢复视为已验证，不扩成真实 Exa 可用性、实际新闻准确性或 Native 整链验收。

## 证据

- Gemma：[report](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/g4-search-fault3/report.json)、[events](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/g4-search-fault3/events.json)、[runner exit](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/g4-search-fault3-exit.json)、[failure.png](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/g4-search-fault3/failure.png)、[next-chat.png](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/g4-search-fault3/next-chat.png)。
- DS：[report](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/ds-search-fault1/report.json)、[events](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/ds-search-fault1/events.json)、[runner exit](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/ds-search-fault1-exit.json)、[failure.png](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/ds-search-fault1/failure.png)、[next-chat.png](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/search-feedback-20261127/ds-search-fault1/next-chat.png)。

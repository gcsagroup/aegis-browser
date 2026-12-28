# 收口窄方案补充审查（2026-11-27）

结论：**可按当前界面合同修正所列过期测试驱动；oversized blocked 来源事实继续保留为未修阻断，不能仅以“先 parse 再裁剪”批准实现。** 后者尚缺解析资源预算、持久承载和超限未判定的消费合同。本轮仅新增本报告；未改产品/正式测试、未构建或启动 Host、模型、浏览器，也未重跑红例。

本补充可由根任务链接进修复依据台账，不编辑其正在维护的台账。判断来自当前源码、相关测试和已保留的受控正式事件；不将其他 Agent 的归因直接当事实。

## 过期驱动：可修，但不得削弱的断言

| 待修测试 | 已核当前合同及最小驱动 | 必须继续验证 |
|---|---|---|
| app-behavior 两处双 Esc；manual interaction 的 stop 分支 | [app.ts:1203](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:1203) 的 Esc 仅关闭弹层/菜单或取消图片操作；已经没有“连续 Esc 停止任务”。[app.ts:1213](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:1213) 的公开菜单 stop-current-task 转给现有 Stop。草稿使 Stop 隐藏时，通过 more→可见且 enabled 的 stop-current-task；Stop本身可见时保留其现有入口 | 不直接调用隐藏 stop.click 或 Host.cancel 代替用户动作。先核 active/running 与可操作菜单，再点一次；正式 turn/end 必须 user-aborted，确认 idle、部分文字保留、草稿逐字不变、SID不变、没有额外生成。manual oracle 的原消息/RPC/正文身份检查不删。对应旧行 app-behavior:159/193、manual interaction:251 |
| file-app 无 Native 的设置断言 | [app.ts:556](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:556) 只在 hasNativeBrowser 时给 openSettings；[conversation-settings.ts:80](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/conversation-settings.ts:80) 因而隐藏 configure。无 Native 的 fixture 应验证设置入口隐藏、没有旧 conversation-settings dialog；不要为保留旧断言额外装 Native | 原“普通聊天只一次模型调用、无 read_document、无工具调用”保留。可记录零 settings HTTP 请求，防止隐藏入口仍发起命令。Native 正向固定设置导航由已有独立用例负责，不用此用例冒充覆盖 |
| interleaved settings 故障 | 这是有 Native 的 fixture。通过 more 打开现有合并菜单，再点固定 conversation-settings-open；设置命令失败由 operationError→[app.ts:1677](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/app.ts:1677) 的 #status 展示。移除不存在的 dialog/.menu-row/dialog.close 驱动 | 核该入口可见、只请求一次、#status是安全错误且无私密原错；旧 generation 信号仍未 abort、SID和双方草稿不串、后续正式回答/调用数及共享边界不变。不能只让 fetch 返回失败便宣称用户看见了错误 |
| firecrawl 旧 notice 文案 | [firecrawl-host.test.ts:17](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/tests/firecrawl-host.test.ts:17) 已有“成功RPC但 blocked 页面读取失败”的事实断言；用户删除重复说明段落后，不应再要求 row.notice 包含域名。可改为结构化 evidence/回执正确且无重复 banner | 保留 pageReadFailed=true、失败 host 为净化后的公共 host、下一实际模型请求 outcome=failed、searchAttempts 与正文读取分开、raw MCP isError=false 的传输事实；保留 SECRET/PRIVATE/验证码正文不泄入宿主摘要/展示的检查。不能删 blocked 断言或把 failed 改 returned 来过测试。零来源失败缺简短可见状态是另一个既有UX缺口，不能都归成旧文案断言 |
| model-picker 仿真容量 | [独立容量诊断补记](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/docs/reviews/2026-11-27-round2-a.zh-CN.md) 已核同 Node24.22.3：未知容量 auto 换模后正式 MODEL_SWITCH_COMPACTION_FAILED，显式容量组成功。SDK context 可选；当前产品 company/user 路由另有容量合同 | 仅在本用例 setup 的 resolveModel 声明仿真容量，并核它确实出现在 resolveModelInfo；不改全局 FixtureModel、不关闭 Host 公共压缩、不伪造真实模型容量。保留未知容量的正式拒绝/零第二次生成边界。选择回执 accepted 不当作第二问完成 |

这些是修正**如何驱动或观察当前合同**，不是更改业务期望。测试标题也应改为最终实际覆盖内容，不能保留“旧弹层/旧快捷键已验证”的文字。修改后重跑受影响小集合即可；没有证据要求为这些驱动重构产品。

## oversized blocked：红例已独立核实

已读固定目录 [result.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/review-freeze/round2-c-public-read-red/result.json)、peer.mjs、probe.mjs、peer-body-receipts.jsonl，并程序化核对 [official-events.json](C:/Users/admin/Documents/ChatGPT/aegis-browser/.artifacts/settings-repair-20261126/review-freeze/round2-c-public-read-red/official-events.json)：seq11/17为两份blocked裁剪回执，seq14/20的下一请求宿主事实均returned；seq23普通正文对照与seq26汇总也为returned。probe 使用真实官方 Host/Client 与 stdio MCP、受控只读模型，不是实际云模型或真实网页。两份 blocked:true JSON 各130030字节，分别把字段置首/尾；普通正文对照130015字节。三者经产品120000字节前缀裁剪后都成为不完整 JSON。两个 blocked 期望失败，普通正文对照保持 returned。完成终态不能修正这些错误来源事实。

调用链闭合：

1. [firecrawl.ts:100](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/firecrawl.ts:100) 的 boundedContent 先把大结果切成 notice+前缀+来源URL；post-execute:171-177 采用此 content。
2. [public-read.ts:2](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/public-read.ts:2) 在文本非空时先置 textReturned=true；超过120000字符直接跳过结构解析，或对截断后的无效JSON parse失败，最后都返回 returned。
3. [public-read-receipts.ts:30](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/host/public-read-receipts.ts:30) 从正式 result 重新分类；[transcript.ts:168](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/src/client/transcript.ts:168) 也用同一函数。因此缺陷已跨过模型事实、展示与重放边界，不是仅一段提示语。

## 下一独立小阶段的最小可维护边界

方向应是“从完整规范结果提取已知结构事实，再独立裁剪展示正文”，并继续复用官方 post-execute；但以下三件事必须先闭合，当前不建议写补丁：

**资源预算。** 不写新的流式/正则JSON解析器，不无限 JSON.parse。优先检查官方 MCP 已验证的 structuredContent（实际存在且符合这份 provider 合同时），否则只在明确的累计文本字节、文本块数量预算内对完整文本使用标准 JSON.parse；预算是整个结果而非每块可无限叠加。需要在字符串复制、Buffer分配、join或parse前作有界准入。当前120000字符与120000字节是两种单位，不能混用。

已安装 MCP SDK 的 [shared/stdio.js:2](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/node_modules/@modelcontextprotocol/sdk/dist/esm/shared/stdio.js:2) 默认读缓冲为10MiB，且支持覆盖；这是传输缓冲合同，不是 Host 二次解析的自动安全预算。没有证据说明所有 Local/自定义部署上限1MiB，也不能套用搜索 provider 的1MiB限制。下一阶段需确定产品自己的有限预算及成本依据；此处不替产品拍定数字。

**持久事实。** 官方 [ToolExecutionSuccess.value](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/node_modules/@deepseek-ai/dsh-tools/lib/types/contracts.d.ts:289) 明确是 execution-local、不会进入 durable events。MCP bridge 的原 value 可保留原 content块/structuredContent，适合在执行边界检查；只把结果藏在内存 Map/value 中不够。[PostToolDecision](C:/Users/admin/Documents/ChatGPT/aegis-browser/apps/assistant/node_modules/@deepseek-ai/dsh-tools/lib/types/contracts.d.ts:338) 支持 content/value/附加context，不能直接假设能改 meta。方案必须说明正式tool结果或现有宿主事实如何保留分类，并使下一模型请求、UI、导出、冷恢复走同一解释；不要靠裁剪提示文案的 regex 重新猜状态，也不篡改 MCP 原RPC成功/失败。

**未判定语义。** 预算内完整结构明确 blocked:true，才有对应结构依据；普通大正文在可判读预算内不能因“被裁剪”一律算失败。超过判读预算、结构不可完整核对时，要区分“工具确实返回了数据”与“未判定目标正文状态”，不能默认为 returned 或失败，也不能把字节超限声称为目标站点 blocked。当前 failed/returned/empty 三态不足以无损表达这一情况。新增状态及其持久载体/向后兼容消费者需要单独设计，不能在本阶段仓促另造协议、伪装成功正文或直接把未判定改成 canonical tool error。

如果能复用同一上游文档合同，以有界、仍有效的结构化投影保留已判定字段和正文前缀，应优先于新增一套状态库；但超预算未判定的持久表达仍需明确。这里是下一阶段待验证方向，不是对某个字段/协议的实现批准。

## 最小验收与收口判断

保留当前首字段/尾字段两红例和同大小普通正文对照；另外至少覆盖预算边界内/外、累计多块、Unicode字节边界、格式异常、合法纯文本合同、已有structuredContent、真实isError与用户取消。每个结果同时检查正式calls/results、下一实际模型输入、UI事实、导出/冷重放；敏感query/片段不进入净化来源事实。资源用例要证明超预算不继续复制/解析、无迟回或新自动重试，不能只测一个结果字数。

本阶段可以单独修正旧驱动，再如实重跑；**来源事实红例未修，仍阻断宣称该来源可信性机制已通过。** 不以扩大解析上限、随机换文案或测试改绿代替设计。IPv6/DNS/redirect、下载、后台授权和模型摘要质量仍不在这份窄方案范围内。

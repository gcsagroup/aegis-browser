# 普通聊天上下文增长：只读证据

2026-11-26。结论：`mt-g4a1` 的动态上下文确实逐轮保留，但不是网页全文或 skill catalog 反复注入。先修统一压缩策略覆盖实际用户模型路由的问题；本文不增加去重修复。本轮只读取文件、重放官方纯函数和查看留存截图，没有运行 Host、模型或浏览器，也没有修改产品／测试／dist。

## 原始样本与哈希

真实样本为 MCP、Ollama `gemma4:31b`、同一 SID 的24轮普通自然聊天。SID：`session-c002ec7a-cb14-41aa-bef0-c4ef48084f13`。前23轮正式完成；第24轮可见告别文字，但只留下 `assistant/attempt`，正式终态为 `CONTEXT_WINDOW_EXCEEDED`。

| 文件（相对仓库根） | SHA-256 |
|---|---|
| [.artifacts/settings-repair-20261126/mt-g4a1/journals.json](../../../../.artifacts/settings-repair-20261126/mt-g4a1/journals.json) | `be0743ae4f30a856e79e92a6fc2b56e1bbf8f5464ccff61dc42baef71294f027` |
| [同目录 cases.json](../../../../.artifacts/settings-repair-20261126/mt-g4a1/cases.json) | `bca03db4b4481a42f9b8222f760d9fb4ed841b578c0f39deebd1a6f5da3b3675` |
| [实际第24轮截图](../../../../.artifacts/cu-browser-expansion-20261117/feedback16-ordinary-gemma-20261118/runs/mt-g4a1/multiturn-24-goodbye.png) | `852acbc0ca013eb13aefac4a3baa200d83ac4d424c588c132606b4bbe6141ed9` |

运行二进制与 runtime 身份另见样本 [native-location.json](../../../../.artifacts/settings-repair-20261126/mt-g4a1/native-location.json) 指向的 manifest／runtime-hashes-before.json。实际运行 Node v24.22.3；本轮离线重放 Node v24.19.0。

## 消息和序列化：没有仅凭 tokens 猜重复

官方 `foldSurface` 得到74条 retained message、0 replacement：1 system、24真实 user、24 runtime-context、1 skill-catalog、23正式 assistant、1 tool-registry developer。字符量按 JavaScript UTF-16 length 计算，不是 token 或 UTF-8 字节：

| 模型消息／动态 section | 数量 | 合计字符 | 不同文本数 |
|---|---:|---:|---:|
| 真实 user 文本 | 24 | 158 | — |
| 正式 assistant 文本 | 23 | 4834 | — |
| runtime-context 完整消息 | 24 | **49533** | 24 |
| skill-catalog | **1** | 851 | 1 |
| working-directory:current section | 24 | 5280 | **1** |
| aegis.browser-reading-scope section | 24 | 9168 | **1** |
| aegis.playwright-workspace section | 24 | 5808 | **1** |
| aegis.search-policy section | 24 | 8472 | 24（每轮 UTC 更新） |
| aegis.browser-turn-context section | 24 | 18549 | 24 |

网页 literal 正文只有第1份的25字符；后23份都是 `textOmitted`，正文字符为0。第1份 runtime-context 为1969字符，第2份及最后一份为2068字符：此小页面中，bodyRef／说明与当前事实元数据大于省下的25字符。不能将49533字符称为24份网页全文；用户消息 source 中的捕获回执是日志来源信息，也没有把其 JSON 再算成一份模型正文。

调用链行号（本轮读取的固定安装源码）：

- [dsh-agent-loop lib/index.js](../../node_modules/@deepseek-ai/dsh-agent-loop/lib/index.js):333–347 仅当完整动态字符串相同时不生成新 snapshot；860–866 将变化的 snapshot append；1078–1088 用 `session.deriveMessages()` 构造正式请求。它不会因为文字写着“supersedes earlier snapshots”就删除旧节点。
- [browser-context-retention.ts](../../src/host/browser-context-retention.ts):103–121 已省略相同正文，保留 bodyRef 和本轮事实；[browser-context.ts](../../src/host/browser-context.ts):368–371 注册 required 动态 section；[search.ts](../../src/host/search.ts):26–29 每轮更新 UTC。RID、文档与权限事实不能用 URL 去重替代。
- [dsh-llm-pi-ai lib/index.js](../../node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/index.js):1281–1301 组合请求；1370–1386 将 user 正文转成 Pi 消息；[pi-ai openai-completions.js](../../node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js):915–943 保留 user 文本，不按 runtime/source 去重。实际纯转换验证49条 user（含动态上下文和目录）→49条，50542字符逐项相同。

正式 request/header 只有 seq11 与23两份：初始20工具、第二轮增加 read_history_source 后21工具，tools JSON 为11267→11650字符；request/context 仅 seq12 一份，窗口32768。这些记录是请求元数据，不能按日志份数当成额外聊天消息。工具 schema 是持续请求开销，但本样本没有每轮向聊天正文追加完整工具目录。

## cache、容量、overflow 与 threshold

seq224 的 attempt stream 报告 `inputTokens=1141, cacheReadTokens=32032, outputTokens=15, totalTokens=33188`。安装的 Pi 解析器在 openai-completions.js:1157–1180 从 prompt 中扣除 cache 得到 uncached input；`utils/overflow.js:153–158` 对 stop 使用 **input+cacheRead=33173>32768** 判 overflow，**不包含15个输出 token**。DSH adapter 在 lib/index.js:1487–1495 映射为正式错误。因此可见一句完整告别文字不等于正式 assistant/message 已成功提交；没有证据把它说成远端 HTTP 拒绝。

官方纯 token projection 重放累计 uncached input=38395、cache read=419072、cache write=0，缓存比例为91.607%，UI显示92%。最终 pressure/projected=33173、window=32768，UI clamp 为100%；第23轮 projected=32069，显示98%。**留存截图实眼核对也正是“缓存命中92% / 100%”，同时有红“这轮回答未能完成”。缓存复用减少重复计算或计费，并不从上下文窗口扣除缓存部分。**

UI [session-statistics.ts](../../src/client/session-statistics.ts):60–76 分别显示累计缓存比例和官方容量参考，没有展示 compaction threshold，也没有将缓存量当剩余空间。

本样本当时没有有效的70%压缩 threshold：

- [company-model.ts](../../src/host/company-model.ts):93–99 只为部署 seed 路由生成精确 modelPolicies；[bootstrap.json](../../../../.artifacts/settings-repair-20261126/mt-g4a1/bootstrap.json) 是 aegis-company/unused-bootstrap，实际 request/header 与私有 Profile 的 cordis.patch.yml 则为 aegis-user-…/gemma4:31b、32768窗口、4096 maxTokens。
- [dsh-compaction-basic lib/index.js](../../node_modules/@deepseek-ai/dsh-compaction-basic/lib/index.js):63–64 的全局默认 headroom/maxTokens 为65536；95 精确匹配 provider/model 才覆盖。124–134 在计算 threshold 前先校验 pressure budget：`32768−4096−65536=-36864`，会抛 TargetPressureConfigError。839–850 捕获后 warn 并继续，同一目标只 warn 一次。正式日志没有 compaction 事件，与该路径一致；warning 本身因原 stderr 无落点而未观测到，不能声称已捕获。
- 入口并非没接：[server/main.ts](../../src/server/main.ts):103–108 → [host.ts](../../src/host/host.ts):148–151 → [product.ts](../../src/host/product.ts):12–14 → HistoricalCompaction。观察时 dist 有同样接线。overflow retry 明确为0，是保护当前工作不被辅助总结替换的既有选择，不是新的恢复动作。

## 可复盘的纯重放

以下核心命令已实际执行成功；从仓库根在 PowerShell 运行。它仅读原日志并调用官方纯 fold/projection/serializer，不启动 Context、Host、adapter、工具或网络。为阅读加了换行，计算与本轮命令一致：

```powershell
@'
import {readFile} from 'node:fs/promises';
import {foldSurface,deriveEventMessage} from './apps/assistant/node_modules/@deepseek-ai/dsh-session/lib/index.js';
import {tokenUsageProjectionDefinition as U,contextPressureProjectionDefinition as P} from './apps/assistant/node_modules/@deepseek-ai/dsh-token-meter/lib/types/usage-projection.js';
import {convertMessages} from './apps/assistant/node_modules/@earendil-works/pi-ai/dist/api/openai-completions.js';
const es=JSON.parse(await readFile('.artifacts/settings-repair-20261126/mt-g4a1/journals.json','utf8'))[0].events.filter(e=>Number.isInteger(e.seq));
const by=new Map(es.map(e=>[e.seq,e])),f=foldSurface(es);
const ms=f.nodes.map(s=>f.projectedMessages.get(s)??deriveEventMessage(by.get(s))).filter(Boolean);
const txt=m=>(m.content??[]).filter(b=>b.type==='text').map(b=>b.text).join('');
const cs=ms.filter(m=>m.source?.kind==='runtime-context'),groups={},sections={};
for(const m of ms){const k=m.source?.kind??m.role;groups[k]??={count:0,chars:0};groups[k].count++;groups[k].chars+=txt(m).length;}
for(const m of cs)for(const s of m.source.sections??[]){const g=sections[s.name]??={count:0,chars:0,unique:new Set()};g.count++;g.chars+=s.text.length;g.unique.add(s.text);}
const bodies=cs.map(m=>{const p=JSON.parse(m.source.sections.find(s=>s.name==='aegis.browser-turn-context').text);return {chars:txt(m).length,full:p.sources.filter(s=>typeof s.text==='string').length,omitted:p.sources.filter(s=>s.textOmitted).length,bodyChars:p.sources.reduce((a,s)=>a+(s.text?.length??0),0)};});
let u=U.init(),p=P.init();const occupancy=[];
for(const e of es){u=U.apply(u,e);p=P.apply(p,e);if(e.type==='assistant/message'||e.type==='assistant/attempt'){const v=P.wire.view(p);occupancy.push({turn:e.data.turn,...v,uiPercent:Math.min(100,Math.round(v.projectedTokens/v.contextWindow*100))});}}
const total=U.wire.view(u),input=total.uncachedInputTokens+total.cacheReadTokens+total.cacheWriteTokens;
const route=es.findLast(e=>e.type==='request/context').data;
const users=ms.filter(m=>m.role==='user').map(m=>({role:'user',content:txt(m),timestamp:0}));
const wire=convertMessages({id:route.model,provider:route.provider,api:'openai-completions',reasoning:false,input:['text']},{messages:users},{supportsDeveloperRole:false,supportsMidConvoSystemMessages:false,supportsMidConvoToolAdditions:false});
console.log(JSON.stringify({surface:{messages:ms.length,replacements:f.replacements.length,groups},runtimeSections:Object.fromEntries(Object.entries(sections).map(([k,v])=>[k,{count:v.count,chars:v.chars,unique:v.unique.size}])),browserBodies:{first:bodies[0],second:bodies[1],last:bodies.at(-1),totalFull:bodies.reduce((a,b)=>a+b.full,0),totalOmitted:bodies.reduce((a,b)=>a+b.omitted,0),totalLiteralBodyChars:bodies.reduce((a,b)=>a+b.bodyChars,0)},serializerUserOnly:{before:users.length,after:wire.length,allTextIdentical:users.every((m,i)=>wire[i]?.content===m.content),chars:users.reduce((a,m)=>a+m.content.length,0)},tokenTotals:total,cacheRatio:total.cacheReadTokens/input,occupancy:occupancy.filter(v=>v.turn>=14)},null,2));
'@ | node --input-type=module
```

重放模块校验：`dsh-token-meter/lib/types/usage-projection.js` SHA-256=`a91e1aa1c8f96bf5008380d477c523b2d0885509035505adf769796424ae2fdd`；`pi-ai/dist/api/openai-completions.js` SHA-256=`df81627c173163d0b918692f4a3b87e22cbdb5883b809e4d70d6152d1e68d948`。此重放的 serializer 校验只针对 user 正文，没有冒充完整实时 HTTP payload 捕获；现有数字 request probe 明确不保存 prompt/headers/body。字符量也不能直接替代精确 tokenizer 结果。

## 收口范围

先验证 commonpolicy 对设置中新建／切换的实际用户路由提供有效预算，并沿官方压缩引擎收敛。重复静态政策属于后续独立成本问题；本报告不主张删除当前 RID／文档／权限事实，不把省正文改成按 URL 去重，也不以加大窗口掩盖漏压缩。

根任务报告 commonpolicy 的23/23受控及72/72相关检查已通过，真实29轮复测进行中；这些不是本报告独立执行的验证，尚不能记为真实复测通过。

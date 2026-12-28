# 第二轮补审：五个测试辅助脚本

2026-11-27。根任务补齐分组第二轮未覆盖的5个路径，读取冻结源码、实际diff及调用者；没有运行这些旧手动模型脚本，不修改产品/测试/dist。对应机器清单为review-freeze/round2-root-tests.json。

| 路径 | 核读范围与结论 |
| --- | --- |
| tests/support/app-page.ts | 全文及diff。afterResponse是明确的测试回包gate，发生在真实fetch返回后；不能拿它当Native/真实浏览器。Origin显式模拟、禁止外站、pagehide需收到close、当前文档/存储均隔离。gate由具体测试负责释放，挂住gate会制造测试超时。 |
| tests/manual/composer-feedback.ts | 全文。只显式CLI运行、隔离Profile、真实配置、JSDOM；结果含正式终态和标题，不是桌面画面。catch会exit1；首问过快则可能未命中插话而不是产品错。fetch包装测headers等待，不是完整流时长；最新等待诊断以只读数字探针为准。 |
| tests/manual/firecrawl-health.ts | 全文。25秒是探针信号，不是产品全链期限；只打example.com且不写用户Profile。发现下面的条件性错误正文脱敏缺口，不能把成功退出当目标抓取成功，必须看isError/hasExampleHeading。 |
| tests/manual/product-acceptance.ts | 全文分段读取。synthetic docs/JSDOM/手动假授权明确标注，与Native授权不等价；正式日志和副作用分开。很多题含防幻觉指导，是历史受控基准，不能替代本轮用户风格自然题。quality=false记录结果而不设exit1，退出0只代表驱动结束，必须另读每题正式结果。75/180秒为测试停止预算，wholeTurnResearchDeadline=false，不得倒写为当前产品总截止。 |
| tests/manual/wire-diagnostics.ts | 全文及product-acceptance调用点。明确synthetic opt-in，会保存合成payload并用TransformStream观察SSE，因此有观察干预；不是现在默认只读model-request-diagnostics。headersMs含预请求payload写盘，usage整对象保存并非数字白名单，不可拿它作无干预性能证据或用于真实用户页面/聊天。 |

## 条件性手动探针问题

P2 · `tests/manual/firecrawl-health.ts:27`把远端错误前800字符存盘并输出，只删除URL及fc-形状字符串。配置允许其他形状的Key/Token；若上游错误回显该凭据，现有替换不能保证脱敏。这是手动辅助脚本风险，不是默认产品日志已泄露；未使用真实密钥去诱发回显。后续应优先只记录稳定错误码/阶段，若确需摘录则统一使用显式已配置secret集合脱敏，不能靠Key前缀正则保证。未修前不用此旧探针处理可能返回真实非fc凭据的服务错误，当前独立数字诊断不依赖它。

## 证据解释限制

- product-acceptance先建立服务后在主try之外读取旧图像asset；缺失asset会中止旧脚本，不是模型/产品错误。composer脚本也存在初始化前部清理覆盖范围小的维护限制。这些旧手动工具不纳入本轮通过统计，也不作为新发包入口。
- 原532项集合中的13失败仍全部保留；本补审不通过改断言抹去失败。11条过期界面/停止断言与1条仿真容量问题应按当前合同修测试；1条零来源搜索失败暴露真实的既有UX缺口。
- 五个路径的第二轮核读补齐覆盖，不代表五个旧手动脚本已重新执行或适合直接验收所有新版本。

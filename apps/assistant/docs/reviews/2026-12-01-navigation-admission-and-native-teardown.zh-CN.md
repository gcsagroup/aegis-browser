# 导航接纳与原生退出清理：修复、因果验证与交付边界

日期：2026-12-01。分支：`codex/assistant-foundation`；基线 HEAD：`e77937677116a368a53136feef5a4c755283087d`。本阶段恢复用户明确要求继续的三项调查，先调研、复现和独审，再修改。既有其他脏改动不属于本阶段新增实现。

## 交付结论

| 项目 | 本阶段结果 | 不能扩大成的结论 |
| --- | --- | --- |
| 导航后普通文字被拒 | 已修正可复现的来源戳与会话选择键耦合；真实 Native 先拒后收，正式 Host 接纳与当前文档快照均核实 | 历史 GitHub 那次没有保存具体子门，不能反推它唯一由同一时序触发 |
| `ApprovedEnterStopsAfterWindowLosesForeground` 退出失败 | 已验证测试生命周期同步：真实 MSAA 晚释放时 `2→0`，持续持有仍失败 | 不声称查明历史外部持有程序或修复整个产品 AX 内存管理 |
| `CreatedTabClickIsCanceledIfWindowLosesFocusBeforeDispatch` 退出失败 | 同样用原叶、原断言验证真实 `2→0` | 不把初始即为0的自然通过当修复证据 |

本三项范围可按上述边界收口。标准 TypeScript / Native 构建、自动回归、真实原生侧栏与真实 Flash 低思考均有独立记录；不等于整个产品、所有网络环境或员工人工验收通过。没有提交 Git commit、替换用户 Profile 或启动用户验收窗口。

## 1. 先查成熟做法，再确定边界

- Chromium 将文档身份与标签／进程区分；新文档不能复用旧文档的权限对象。参考 [RenderDocument 官方说明](https://chromium.googlesource.com/chromium/src.git/+/refs/heads/main/docs/render_document.md)。因此修复必须保留 document、sourceRevision、grant、ref 及原生最后校验。
- 页面 commit 不代表此后永久不变；不采用固定 sleep 或等待整个网络空闲来修接纳。参考 [Playwright 导航生命周期](https://playwright.dev/docs/navigations)。Playwright 只作机制参考，未替换 Aegis 原生执行。
- Microsoft 明确说明，`LresultFromObject` 会增加 COM 引用，调用方／MSAA 运行时负责其引用释放；窗口销毁与引用归零不同步。参考 [LresultFromObject](https://learn.microsoft.com/en-us/windows/win32/api/oleacc/nf-oleacc-lresultfromobject)、[WM_GETOBJECT 引用所有权](https://learn.microsoft.com/en-us/windows/win32/winauto/how-to-handle-wm-getobject)。
- Chromium 自身使用 `RunUntil(GetCounts().ghost_nodes == 0)`，超时仍失败。参考 [上游 Views 无障碍事件测试](https://chromium.googlesource.com/chromium/src/+/9a13c4d6ac4c228f92b2c9a9ab672565954b6941/chrome/browser/ui/views/accessibility/dump_accessibility_events_views_browsertest_base.cc)。本阶段沿用已有测试收尾模式，没有修改生产引用计数。

## 2. 导航拒收：谁拒绝、为什么、怎样修

### 因果取证

先用最新运行时重跑原八轮，未自然复现；再在真实 Native 页面连续更新标题，七轮均正常。这些成功没有关闭旧问题，也没有支持“页面任意后台更新都会拒收”的猜测。

随后用 CDP 仅暂停本方实际 prompt HTTP 请求：保留原问题、RID、发送键、标签和会话，在请求进入 Host 前让同一真实标签换文档，再放行。无变化正控正常接纳；换文档时196ms左右拒收且草稿保留。没有注入工具结果、正式事件或模型回执。

带安全文件探针的真实 Native 复现给出了具体分支：

```json
{"stage":"selected","previousMatchedKey":true,"currentMatchedKey":false,
 "sameTab":true,"sameSession":true,"matchesSession":true,
 "sameNativeSelection":true,"sameSourceStamp":false}
{"stage":"bind-selected","code":"stale-document"}
```

也就是说，Node `BrowserSessionService.selected()` 刷新后只因来源戳改变就更换了选择键，尚未走到 Native navigation-bind，更未进入官方 Host。临时 stderr 探针原本被 Native 的 NUL 句柄丢弃；这次仅在诊断运行时把固定字段、最多32条写入独立 Profile 文件，正式源码已清除探针。

证据：`.artifacts/navigation-recovery-20261201/held-source-v2/` 与 `.artifacts/rcu-dec1-navheld2/Default/AegisAssistant/runtime/admission-probe.jsonl`。

### 最小修复

现有 `native-browser.test.ts` 已有“same tab navigation retains the session key”的合同，但旧测试未启用新版 navigationStamp，因此漏掉实际新版路径。共享本来也跟随 tab：`context.ts` 更新当前文档，不删除共享关系；已发送的旧快照保持原文档。

只修改 `session-service.ts` 的选择身份更新：

1. tab、SID 或 Native selectionStamp 变化，生成新 key，继续拒绝真正的切标签／ABA／会话换绑。
2. 仅 sourceStamp 变化，更新当前 Selection 和版本通知，保留 key。
3. 新请求仍从最新 sourceStamp 建立 navigationAnchor，原生严格校验和读取 `authorize→pins` 建立新文档证明的链路均保留。

没有新增第二种 key、旧 key 容错表、自动重试、关键词规则或新的 Native 接口。读取、截图、引文、linked sources、CU 的独立文档校验不变；绑定／读取准备之后再变更来源，仍按原安全规则拒绝或丢弃，不能复用旧 grant。

独审逐个核对所有 selected/key 消费者，确认手动 share/openLink 表达的是标签／明确URL意图；文档型操作均有独立 document 或 scope 证明。报告：[navigation-fix-review](../../../../.artifacts/navigation-recovery-20261201/navigation-fix-review.zh-CN.md)。

### 修前红、修后绿

新增 `browser-navigation-native.test.ts` 回归保持同一份断言：换文档后 key 应保留，新RID必须绑定不同 sourceStamp、相同 Native selectionStamp。标准构建后先运行得到真实业务断言失败，再修机制。

真实 Aegis / Flash low 对照完成：

| 在途操作 | 修后结果 | 实际总耗时 |
| --- | --- | --- |
| 不改变页面 | 正式 completed，一次用户消息 | 1504ms |
| 同tab更换文档 | 正式 completed，一次用户消息，当前快照为新文档 | 1034ms |
| 同文档跳转片段 | 正式 completed，一次用户消息，文档ID保持、URL片段更新 | 685ms |

`native-scope-verification.json` 进一步核对正式消息附带的浏览器快照：三轮均 ready；第二轮文档ID改变，第三轮保持；URL分别为 `/`、`/?new-document`、`/?new-document#section`。不是仅凭界面有回答就算通过。

## 3. 两项退出清理：修复的是测试生命周期

原两叶正文业务断言通过，原失败仅为 `ghost_count=1`。仅“同一程序后来通过”无法证明解决，因此这次在标准构建后保留三类实验。

`AssistantConsentBrowserTest::PostRunTestOnMainThread()` 先执行原基类关窗，再记录真实 ghost 计数；非零才通过现有 `base::test::RunUntil` 泵消息等待归零，沿用原30秒上限。没有 Reset、强行 Release 他人引用、关闭 MSAA 或跳过全局断言。

| 条件 | 原 Enter 叶 | 原 created-tab 叶 | 解释 |
| --- | --- | --- | --- |
| 无额外客户端，各3次 | 3次 `0→0` | 3次 `0→0` | 仅自然未复现，不归功于等待 |
| 真实跨进程 MSAA，关窗后约150ms释放 | `2→0`，等待153ms | `2→0`，等待158ms | 实际捕获已销毁节点的晚释放，两叶业务及全局断言通过 |
| 取得接口但关窗前即释放 | `0→0` | 未额外重复 | 排除仅开启MSAA读取必然导致残留 |
| 持续保留引用反例 | `2→2`，约30482ms后FAIL | 未额外重复 | 原RunLoop超时、RunUntil false、全局ghost失败均保留 |

MSAA helper 在同一 STA 取得／释放自有代理并泵消息；只枚举本次自有子进程的线程窗口、校验PID，不遍历读取桌面，不输入，也不改变原 UIA 隔离。操作的是自己的 COM 引用，不调整 Native 计数。配置 Delay=60000 的反例实际在测试失败退出后约31.9秒释放，不写成“实持60秒”。没有做旧EXE与新EXE同helper的严格成对比较。

原历史外部持有者仍未知。但“窗口销毁后仍有真实 MSAA 引用，消息循环继续后释放”的原因类别、正确等待位置，以及持续泄漏仍失败的边界，已经在两条原叶直接验证。独立复审批准此项有限收口：[ax-fix-review](../../../../.artifacts/navigation-recovery-20261201/ax-fix-review.zh-CN.md)。

## 4. 构建、实际多轮及失败分类

- 标准 Native 构建回执：`.artifacts/build/assistant-dev-20261201T033248785Z/receipt.json`，测试目标及 chrome 均 exit0。测试EXE SHA256：`43b04a9a44ace6a83396a3c63782e44ab17a2d5cef3ea576826444d8ec5ff223`。所有叶执行前后身份一致。
- 标准 TS 构建及运行时完整性检查通过；使用已有验证过的冻结依赖，没有修改安装后的官方包或绕过检查。425个源码输入与主仓库匹配；最终仅整理缩进后再次构建，`session-service.js` 与真实复测时字节相同。
- 两组相关自动回归分别 **94/94、211/211**，有重叠，不相加冒充独立用例数；0跳过。覆盖来源、选择epoch、导航、读取、共享、引用、截图、取消、历史与接纳。证据为 `boundary-tests.log`、`navigation-tests.log`。
- 真实 Native 两个保护叶分别独立进程通过：`SameSessionSelectionABABeforeBindRejectsOldSnapshot`、`LateBindRpcCancellationRetiresTokenWithoutNavigation`。没有因本修复放宽 ABA 或取消。
- 原八轮原话、原顺序、原 Stop 时机复测：数学→ResNet来源→当前tab打开MDN429→Retry-After→换话题缓存→打开GitHub→普通长问并主动Stop→新数学题。7轮 completed、1轮按测试计划 aborted，均正式接纳；目标实际打开、换话题没有续做旧网页操作，原生正常退出，无强杀。记录：`original-sequence-fixed/report.json`。
- 另有三轮真实在途文档对照，见上。模型请求观察器保持仅 `deepseek-flash`、thinking enabled、low，未换其他模型、未用更强思考兜过产品问题。Profile只配置支持档位的明确子集，使辅助标题请求同样符合low限制；不宣称完整模型目录或所有档位验收。

本阶段遇到并保留的失败：

1. 先前未构建的滚轮测试用了不存在的 `TestFuture.Set`，编译真实失败；按固定版本头文件改为 `SetValue`，断言未改，再走标准构建。
2. 新增TS测试最初缺少已有非空前提的类型标记，类型检查失败；补齐后重新构建，修前业务断言仍红。没有把编译失败算业务红例。
3. 首次真实绿色对照误把 Host 的 runtime-context `user/message` 也计为重复用户发送。核对正式事件后，只统计 `source.kind=user` 的真实用户消息，仍要求恰好一次；失败原报告保留。
4. 一次把两条 Native 叶放进同一 `--single-process-tests` 进程，命中 Chromium“每条browser test必须新进程”的硬检查。这是测试控制错误；改为各自独立进程后，两条原保护断言均通过。
5. MSAA持续持有的FAIL为刻意负例，证明没有吞错误，不加入正向通过数量。

完整证据根目录：`.artifacts/navigation-recovery-20261201/`。旧失败、修前红例、独审报告和本阶段所有失败均保留。本阶段未新增TLA+模型，也不把自动回归写成形式证明或员工人工验收。

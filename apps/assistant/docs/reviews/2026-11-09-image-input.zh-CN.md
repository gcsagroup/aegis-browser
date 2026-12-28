# 截图与图片输入交付记录

日期：2026-11-09。分支 `codex/assistant-foundation`；DSH 保持 `0.2.2-rc.1`。源码、模型、编译和窗口分别判断；产品源码已完成，原生窗口等待用户验收。

后续状态：用户首次窗口实测发现选区偏移和灰罩，本次初稿不能视为原生验收通过。随后修复已获窗口确认，最新255项回归、三格式多图和实际日志见[框选修复记录](2026-11-09-capture-geometry-fix.zh-CN.md)；下文保留初稿当时的证据范围。

## 实现与职责

- 浏览器使用既有 Chromium `ScreenshotFlow` 框选当前网页区域；窄通道绑定 Profile／窗口／CID／标签／文档。导航、关闭侧栏或取消时撤销采集；分块读取校验顺序、大小、SHA256 和 PNG 尺寸。
- 界面支持＋框选、粘贴图片、缩略图／大图预览、分别删除、最多四图及仅图片发送。IndexedDB 只保存各 CID 未发送的 Blob；发送快照以外的后续输入保留。
- 官方 Client 上传得到同 CID receipt，官方 Host 负责图片准入、规范化、正式 image ref 和历史存储。历史读取增加正式同会话归属检查，不能借另一个 CID 读图。
- 上传阶段停止归本地上传 AbortSignal，接受后停止归官方 Session。关闭界面不把已经接受的轮次伪装成取消；上传失败保留草稿，不移除图片后偷偷只发文字。
- 带图片的本轮不自动读取共享网页正文，既有共享集合供后续普通提问使用。原生采集只涵盖当前可见网页区域，不采集整机屏幕。
- 多轮图片超出提供方预算时，挂载的同版本官方 `image-offload` 负责持久选择、投影和重试；历史图保留，界面据真实事件提示省略，不自行删图或改写请求。

设计见 [ADR-008](../ADR-008-image-input.zh-CN.md)，复用核查见 [图片模块复用](../research/2026-11-09-image-module-reuse.zh-CN.md)。没有新增另一套模型循环、正式聊天库或附件主库。

## 独立审查与修正

服务器、草稿、原生通道、UI 分别由独立审查者沿调用链复核，发现并修正：

1. 原生隐藏侧栏仍缓存 WebContents：增加 surface visibility 撤销，避免隐藏后继续采集。
2. TCP 请求体尚未读完时，界面撤销不能唤醒上传：改成有界流转发，并测试真实 TCP 下停滞上传的取消。
3. 上传中停止按钮时机，以及 A→B→A 后丢失失败提示：先登记上传状态，错误按 CID 归属。
4. 官方已经接受而草稿清理失败：明确提示“消息已经发送”，不引导重复发送。
5. 真实浏览器发现 CID 已选但官方 binding 尚在加载时粘贴会被静默忽略：本地图片草稿允许在 CID 确认后添加；正式发送仍等待官方 binding。

原生首次编译发现固定 Chromium 的 GURL API 与 include 差异，保留失败日志，使用小补丁 0357 修正；没有修改依赖包或清空构建树。

## 已有验证证据

| 层次 | 结果与范围 | 本机证据 |
| --- | --- | --- |
| 最终标准应用回归 | `corepack pnpm test` 252/252，0 失败／取消／跳过；97 项源码／脚本／测试／依赖输入无漂移；Node v24.19.0 | `.artifacts/reviews/assistant-image-input-2026-11-09/final-result.json`、`final-pass-inputs.json`、`final-standard-pass-test.log` |
| 原生通道合同 | 14 项通过：NTP 独立截图权限、旧端不调用新 RPC、分块攻击、取消／释放、丢回执撤销、仅附件不读网页 | `.artifacts/reviews/assistant-capture-2026-11-09/capture-contract-test.json` |
| 真实 26B 正式链 | 基础合成图片识别出 53220／3 红／2 蓝；官方 completed、历史附件与存储相符；Host／Client 冷重开能读图且不新增推理 | `.artifacts/reviews/assistant-image-official-real-2026-11-09/official-chain-result.json` |
| 真实 Chrome 界面 | 实际 IDB／解码，粘贴预览、损坏 PNG 拒绝、完整 reload、两次进程间草稿恢复、仅图发送、正式历史大图；受控 FixtureModel | `.artifacts/reviews/browser-image-smoke/run-nIsRkN/receipt.json` |
| Chromium 编译 | GN gen --check 通过；修正后 6 个增量步骤完成，测试对象 1 个编译完成；未执行 C++ 测试 | `.artifacts/build/assistant-dev-20261109T042413718Z/receipt.json` |
| 官方 image-offload | 受控预算触发同轮重试，恰一条正式选择事件；历史两图仍可读，冷恢复后不重复事件且能继续完成 | `apps/assistant/.artifacts/image-offload-check/image-offload-test.log` |

最终完整回归的首次尝试为251/252：新增 UI 测试只等新 CID 出现便点击仍被禁用的 Send，尚未进入目标上传场景。独立复核后改为等待实际可发送条件；定向4/4通过，再执行最终整套252/252。保留首次日志 `final-standard-test.log` 和定向 `ui-recheck-test.log`，不把未通过的首次运行抹掉。

26B 的“一次请求”只指最终独立运行。此前一次已收到正确 completed，但冷读／收尾等待的原因未查明，其临时数据被测试脚本清理；缺失证据保留在 `manual-attempts.json`，不补造计数。默认回归和 Chrome smoke 均用受控模型，不等同于真实模型质量测试。Chrome smoke 对应当时记录的 bundle 哈希，晚于它的 UI 小修另外由最终回归覆盖。

原生收据的 `productCommit=f0bf282` 是构建时的父提交，功能当时仍为未提交输入；实现身份须结合收据逐文件哈希和本次 Git 提交，不可说父提交已经包含本功能。44 项原生输入、9 项产物及前收据／GN 输入链已被独立核对。

## 尚未扩大承诺的部分

- 实际 Aegis 原生框选窗口、Esc／导航／关闭取消和系统剪贴板仍须分别确认，不能用 Chrome headless 代替。最终构建版已按标准脚本启动，DLL SHA256 为 `9051DE8EC1C880327FD4C976189DFD03A2BF6BC4218D29D35AF483D3D17F7F45`；CU 识别到构建版新标签窗口，但取状态时因无法可靠识别当前浏览器 URL 而停止，未继续点击或框选。已向用户提供一次性操作验收步骤，不标为窗口通过。
- 未发送图片草稿依赖当前 loopback origin；完整 Host 冷重启的 origin 可能改变，尚未交付跨 origin 草稿恢复。正式历史附件的冷读已经单独验证。
- 本轮输入上限为每图 5 MiB、16M 像素、单边 8192，最多 4 图／合计 12 MiB。官方规范化目标为约 4M 像素／4 MiB，不能承诺原始小字无损。
- 复杂中文小字、多图推理质量、2B 自动兜底、模型选择器、图片／长文／视频定位、视频完整理解及 Computer Use 动作没有在此交付。

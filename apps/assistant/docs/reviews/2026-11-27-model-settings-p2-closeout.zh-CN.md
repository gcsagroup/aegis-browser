# 模型配置 P2 阶段收口（2026-11-27）

结论：本批模型配置修复已完成两份独立源码审查、受控回归、匹配 Native 资源构建，以及真实 Aegis / Ollama 的标准配置完整链路。本阶段通过不代表侧栏整体发布验收；执行过程 UI、最终连续多轮与停止/继续/压缩组合及新候选包仍在后续门槛中。

## 问题与方案

1. 重新读取只换列表，打开的编辑器仍带旧字段/revision。保留 DSH 整个 model-providers 条目的 revision/CAS：用户明确放弃草稿后，读取成功才按同 ID 整份重建编辑基线；拒绝、读失败或期间又输入时保留草稿；连接已删除则关闭，不能偷转新增。不自动抬 revision 或合并旧字段。
2. 官方 INVALID_CREDENTIAL / MISSING_CREDENTIAL 原来被产品归成网络故障或普通失败。复用官方验证和错误码，在测试、发现、正式错误提示及诊断白名单做固定安全映射；不另写 Key 格式规则，不改变存储、重试或取消。
3. 目录已有失败项却显示“尚未配置”。读取官方 catalog.failures，提示有连接暂不可用；保留其他可用模型，不从错误正文猜原因，不自动替换默认路由。

职责仍为 Host 执行与持久化、DSH settings 最终 CAS、Client 展示、Native Profile 与设置路由。本批没有改 SDK、Host 轮次或浏览器权限。

方案和两轮独立依据见同目录 model-settings-p2-plan、model-settings-p2-review-b、model-settings-p2-review-c 文档。

## 实际验证

| 层级 | 结果 | 边界 |
|---|---|---|
| 修改前受控回归 | 22 项中 7 过、15 失败；另经驱动修正的正式凭据文案单例仍红 | 原失败与测试装配修正日志全部保留 |
| 修改后受控回归 | 构建 exit0；111 项中 110 过、1 失败；修正异步等待驱动后该目标单独 1/1 exit0 | 未伪称一次 111/111。刷新 9 项包括真实 Host 最终 CAS 冲突；测试用 HTTP adapter 不是真实 LLM |
| Native 构建 | assistant-dev.ps1 NativeScope all，receipt status built；设置 TS 非 deferred，resources.pak 已更新 | ui scope 不包含设置资源，故本次用 all；未清树或覆盖同事只读 Native 输入 |
| 真实配置链 | ds3：9852ms，exit0，1 case 0 failure/error，真实 DeepSeek / Ollama | 添加、无名称/ID获取、真实测试、保存、编辑再保存、刷新、同 SID 草稿返回、选模、真实回答、跨窗复用 |
| Native 路由/编辑生命周期 | routes1：5752ms，exit0，1 case 0 failure/error | 单独进程；该项不冒称真实云模型完整链 |
| 身份/密钥 | 两组 runtime 前后无变；公开 QA 8 文件扫描未发现实际 Key | 独立 Profile 不进入候选包；没有读取/修改用户 Profile |

Native 通过未直接触发新 dirty-refresh 确认及并发冲突的全部分支；该边界目前由实际 overlay DOM 与真实 Host 的 9 项受控测试覆盖。不是逐项 Native 窗口验收。

原 Native 失败保留：ds1 把两个 browser testcase 放在同 single-process-tests 进程，触发 Chromium 单例 FATAL；ds2 已收到同 SID completed 的真实回答，但测试 journal reader 对 265 字符路径报不可读。短独立临时 Profile、同资源同 runtime 的 ds3 通过；具体 Win32 reader 根因未证实，不能把推测写成已定位产品缺陷。

## 固定身份与证据

- 源码基线 HEAD 032a05dd223c74200e94becb8a696bd17ab67436，codex/assistant-foundation；继承的大量 dirty 改动未重归本阶段。
- `.artifacts/model-settings-p2-20261127/freeze/manifest.json`：204 路径，SHA-256 7472b903779852e58c8b8b9f3a761ea111977365df5a2979db8f7f37d6443d80；相对上一冻结实际差异 11 路径（8 生产、3 测试），不是整个 dirty tree。另有本阶段审查过的既存错误码测试，不能重复充作新增差异。
- Native receipt：`.artifacts/build/assistant-dev-20261126T181032321Z/receipt.json`；其 browser verification 字段仍 not_run，独立 QA 的 XML/report 补证，不回写冒充原构建执行。
- resources.pak：5d251251e694dbe3df0631b7e03189471d6c09eda59850fef76a16273a630daf。
- 原始 red/green/final-target 日志、Native ds1/ds2/ds3/routes1 的 report、XML、运行时清单和截图：`.artifacts/model-settings-p2-20261127/`。

本阶段冻结后再实施执行过程显示。整体试用包必须绑定新 UI 的最终身份重新验证连续操作；不能发旧候选或将本页当整体无缺陷保证。
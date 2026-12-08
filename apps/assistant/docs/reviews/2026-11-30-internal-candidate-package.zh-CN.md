# 2026-11-30 内网候选包核验

候选包已生成，并通过包内运行时检查、标准 Native 设置链、解压逐文件核对与异位置启动。未上传、分发或推送，不代表人工界面、异机、多人并发或复杂 CU 已验收。

产品代码为 `745ceb67`，对应 snapshot128。打包没有继续修改产品逻辑，也没有沿用旧试用包的助手依赖。

## 使用入口与边界

- ZIP：`.artifacts/lan-pilot-20261130/Aegis-Pilot-20261130-candidate.zip`，568,325,826 字节。
- SHA256：`1a698e9d5c9bd1b58a0fffbbffdf19b4dd4f7fcfac53f478e73cdef5a03d3d43`；同目录有 `.sha256` 文件。
- 解压后运行 `Start-Aegis.cmd`。首次从侧栏模型菜单进入配置，添加自己的 API 连接；包内没有默认公司模型或任何密钥、账户、Profile、聊天记录、模型权重。
- 默认试用数据目录为 `%LOCALAPPDATA%/AegisPilot/20261130`。升级包时保留此 Profile；它与已有浏览器资料分开。
- 先供 3–5 名同事验证聊天、搜索、共享阅读、模型配置与常规输入。复杂网页操作继续单独验收。

## 来源与复制规则

| 组成 | 本轮实际来源与控制 |
|---|---|
| 助手 | snapshot128 的受测生产 dist、assets、skills、patches、锁文件和元数据；排除编译后的测试与 `.artifacts`。`check-runtime.mjs` 所需 `src/host/runtime-integrity.ts` 与配套脚本一起复制 |
| 依赖 | 固定 Node 24.22.3、缓存的 pnpm 9.15.0；`prod/frozen-lockfile/ignore-scripts/ignore-workspace`，关闭自动安装 peer，使用 copy/hoisted。锁文件安装前后不变，未升级版本 |
| 浏览器 | `assistant-dev-20261130T053329712Z/receipt.json` 所指输出；依标准构建环境新导出的 GN 清单复制 4,769 个唯一非 PDB 文件，receipt 的九个运行产物逐项核 SHA |
| 附属服务 | 旧 11/27b 包仅提供未变化的 Firecrawl Local、MCP 3.41.0 与 npm/npx；逐文件核旧 manifest，未复制其 assistant、Profile 或模型配置 |
| 启动器 | 核旧启动器原文件 SHA，随后只更改独立 Profile 日期；服务路径由新目录中的 launcher 按自身位置生成 |
| 文件元数据 | 仅处理候选目录内 32 个 PE/启动器文件，先核来源、单链接和边界，设 Medium 后再核字节未变；没有修改源码、系统策略或父目录权限 |

排除了安装器专用的 `assistant/node_modules/.modules.yaml`：其中的生产机 store 路径不参与 Node 运行。排除项、原 SHA 与理由单独记录；没有改真实模块文件。旧包与失败安装目录均保留。

快照运行清单 SHA256 为 `30dab5b9e1f2353ec89f453685c008b86943cc145fea6b08da24d6036e8ebb74`；新包内 manifest 为 `6d5cb752c9c9aab892b5b43f54e44b3723de3901f21384d0bcd915acfb111c86`。受测快照的 419 源输入、797 运行文件与包的 payload 数量含义不同，不互相冒充。

## 实际核验

| 检查 | 结果与证据边界 |
|---|---|
| 包内 Node / runtime guard | 完整性与直接生产依赖检查通过；没有放宽 patch/版本守卫 |
| 包内实际 Host | 新空 Profile 的默认模型、用户提供商和部署模型均为空；正式 assembly 中有 `web_search` 和 Firecrawl scrape/map，没有重复的 Firecrawl search |
| 离线 MCP | 实际固定 MCP 启动、列工具通过；环回目标被明确拒绝为结构化 `BLOCKED_TARGET`、HTTP 403，未将普通网络报错当保护生效 |
| Native 设置链 | 沿用已有 test-launcher，batch=1、jobs=1、retry=0，两个测试各自新进程、新 Profile。路由/编辑器 5,035ms，创建、无效 Key 拒绝替换、取消后旧连接及原 SID 草稿保留、正式受控回答 7,120ms，均 SUCCESS。模型是明确的受控 fixture，未冒称真实云模型 GUI 验收 |
| 文件与泄露扫描 | 31,813 个 payload、1,168,617,637 字节，原来源 SHA 全对；扫描现有三种 Key 的 UTF-8/UTF-16LE 与指定生产机绝对路径，零命中；无 Profile、链接、额外文件或大小写碰撞 |
| ZIP 独立审查 | 31,814 个文件＝payload＋manifest；中央目录无危险路径、链接标记、重复或大小写碰撞，成员/大小和 SHA 链一致 |
| 独立目录解压 | 解压至新临时目录，全部 payload 重新核 SHA、大小、成员与单链接，通过；解压后没有改 ACL、补模块或指回源码目录 |
| 重定位后的实际运行 | 包内 Node guard、原 launcher 的 CheckOnly、服务相对位置重建和实际 `chrome.exe` headless about:blank 启动通过；浏览器自然 exit0，用时 1,433ms。这是启动测试，不是人工侧栏操作 |
| 包外 cwd 的 Host | 从 Temp 运行，移除 NODE_PATH 和模型 Key，使用解压包自己的 Node/SDK/Host，实际 assembly、离线 MCP 与 BLOCKED_TARGET/403 再次通过，19,918ms |

长文本的 83 个唯一相关检查、真实 Native 输入/提交/后问与真实 Flash 压缩，见[长文本及真实压缩](2026-11-30-compact-text-and-compaction-validation.zh-CN.md)。本次重新打包未再调用真实模型，也没有把这些历史结果计为新包再次跑过。

## 原始失败与保留项

两次非标准 Native 控制器失败保留：首次用 `single-process-tests` 同进程执行两例，触发 Chromium 禁止重复创建 BrowserTest 的检查；随后单例 `native-key-02` 在 discover 等待超时，未定位到具体启动参数。包内 Host 同条件目录接口探针独立通过；恢复项目已有启动方式后上述两例均过。没有修改产品或放宽断言，不能把 key02 原件改写为 PASS，也不能声称已确定是哪项启动差异导致它。

人工验收仍优先看正常窗口中的模型获取、编辑/取消/返回，以及长文本粘贴、编辑发送、停止和换标签组合。OS 剪贴板手动粘贴、一次首次全文预览约 452ms 的迟滞、异机与并发、历史复杂 CU/Native 采样问题仍按原清单保留，未由本次打包消除。

证据均位于 `.artifacts/lan-pilot-20261130/`：`stage-v1.json`、`source-provenance-v1.json`、`normalize-v1.json`、`payload-scan-v1.json`、`host-source-v1/host-report.json`、`native-chain-03/report.json`、`archive-v1.json`、`extracted-v1.json`、`relocated-startup-v1.json`、`host-relocated-v1/host-report.json`。`host-relocated-invocation-v1.json` 是 Root 对实际执行工具调用的事后抄录，明确标注非 Host 自测的进程事实，记录包内 Node、Temp cwd 和移除环境变量的命令；报告本身只证明其实际 Host/MCP 结果。汇总为 `candidate-verification-v1.json`，不改包内已冻结 manifest 的历史阶段状态。原始失败见 `native-settings-01` 与 `native-key-02`；未计入最终标准 Native 成功数。

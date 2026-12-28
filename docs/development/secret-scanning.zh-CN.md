# 持续秘密扫描

Secret Scanning workflow 对 main/develop 的 PR（包括 Draft）、push、每天 UTC 03:17 和手动运行执行 Gitleaks。使用 GitHub-hosted Ubuntu runner，权限仅为 contents: read，不读取仓库 secret，也不上传原始扫描报告。现有 macOS quality/quality-gate 与平台报告工作流保持原职责。

Gitleaks 固定为 8.30.1，Linux x64 官方发布包 SHA-256 固定在 workflow 中。升级时同时更新摘要、重跑检测回归并核对历史误报。checkout 获取完整历史并禁用凭据持久化；脚本拒绝浅克隆，扫描全部已取得引用的历史，包含已删除的秘密。递归解码深度为 5，归档深度为 2。扫描错误和候选发现均使 job 失败；日志仅显示规则、文件、行号和提交，不打印匹配原文、秘密或提交正文。

## 本地复现

安装同版本 Gitleaks 后执行：

~~~bash
python3 scripts/ci/test_secret_scanning.py
bash scripts/ci/scan-secrets.sh
~~~

可用 GITLEAKS_BIN 指向已校验的二进制。回归在临时 Git 仓库中生成一次性密钥，检查干净仓库通过、已删除私钥仍被拦截、历史误报路径不能豁免新提交、行内 gitleaks:allow 不能绕过扫描，以及浅克隆拒绝执行。生成的密钥不会进入源码仓库或日志。

## 历史误报基线

2026-12-09，全历史扫描在 `d2146728` 的观察节点截断测试及 `2e2477f1` 的对应 Chromium 补丁中命中同一固定字符串。已逐字核对该字符串与 `a5235763` 中已审查的脱敏测试输入一致。两条指纹分别限定到测试文件第 813 行和补丁第 3953 行，行内容摘要记录在 `.gitleaksignore` 中。

.gitleaks.toml 只继承默认规则，不禁用私钥或其他规则。.gitleaksignore 只记录已审查的历史指纹，绑定精确提交、路径、规则和行号；不忽略目录、整个文件、整个提交或未来提交。禁止通过广泛排除测试目录或过滤列表消除误报。

2026-11-03 首次基线有 35 个独立指纹。相同行中的多个候选、同一代码在不同扫描范围中的重复项不会产生额外指纹：

| 文件/范围 | 已核实的原因 |
| --- | --- |
| agent_observation_unittest.cc 及对应 0142 补丁 | 秘密脱敏测试的固定输入 |
| farbling_unittest.cc 及对应 0052 补丁 | uint64_t 十六进制测试种子 |
| summary_policy_unittest.cc 及对应 0056 补丁 | 字母序列构造的 AWS ID 脱敏示例 |
| PIIScannerTests.swift、pii.test.ts | Bearer/query token 脱敏测试数据 |
| patches/archive/main-151/manifest.json | 补丁 SHA-256 摘要 |
| Tests/Fixtures/Localization/coverage.json | catalogKeysSHA256 本地化目录摘要 |
| prototypes/access-metering/sm00_synthetic_manifest.json | xrayBinarySha256 二进制摘要 |
| BrowserKit/Resources/easylist.txt | 注释及 GitHub URL 中的公开 Git 提交 SHA |
| BrowserKit/Resources/security-rules.json | 匹配跨越域名阻止列表中相邻的字符串 |

2026-11-10 为恢复的上游原始历史补充 21 个精确指纹，对应扫描器的 39 个重复候选。逐项核对精确提交、路径、规则和行号，命中行与已有基线中的同类非秘密内容完全一致；`.gitleaksignore` 注释保留对应的已审查提交短引用及行内容 SHA-256。另对首次基线修正提交 `699b2eb0` 注释中的 21 个公开提交 ID 误报逐行保留精确指纹；后续注释使用短引用。规则覆盖和新提交的检测范围保持原定义。

新增豁免前须检查精确提交和内容，记录非秘密依据。新提交中的相同测试数据会再次被检查，不能复制现有豁免自动放行。真实秘密须先撤销或轮换，再评估历史清理；不能以加入基线代替处理。

## GitHub 设置与审查

GitHub Secret Scanning、Push Protection 和 Generic/non-provider patterns 是服务端设置，YAML 不能证明启用。Generic patterns 的可用性取决于仓库类型与 GitHub Secret Protection 权益；个人仓库不能仅靠提交配置取得此能力。修改后须从服务器重新读取实际状态。

Codex Security Review 可补充审查秘密处理、凭据边界和 CI 变更；不替代持续模式扫描、GitHub 设置、必需检查或独立审批。本 workflow 使用独立的 gitleaks 检查名，不复用 quality-gate 名称；是否为 required check 须通过实际分支保护回读确认。

## 覆盖边界

范围是当前 checkout 能取得的 Git 历史，不包含未取得的已删除服务器引用、其他 fork/worktree、Actions 历史日志和 artifact、Release 附件或 runner/钥匙串状态。模式扫描也不能保证排除加密文件及任意混淆或拆分的秘密。

2026-11-17，提交 `f609c1cc` 内的桌面和 Android 离线 OCR 补丁出现 26 个 Sourcegraph 令牌误报。复核了提交及对象摘要、公开资源的编码行，并按供应商清单核对 10 个资源摘要。每条记录绑定该提交、文件、规则和行号，并附行内容摘要。

2026-11-24，提交 `519ef2b9` 内 `AccessLocalV2RayConfigTests.swift` 第 26 行出现 1 个 generic-api-key 误报。该值是 REALITY 公钥格式校验的合成测试输入，Base64URL 解码后为 32 字节顺序值 `0x00…0x1f`，不对应任何真实节点。记录绑定该提交、文件、规则和行号，并附行内容摘要。

2026-11-24,#401 squash 合并提交 `1068d42e` 中 `AccessLocalV2RayConfigTests.swift` 第 26 行再次出现 1 个 generic-api-key 误报。该行与已登记的 `519ef2b9` 第 26 行逐字相同(去除换行后的 SHA-256 均为 `dc0d1b8b…9659`),仍是 REALITY 公钥格式校验的合成测试输入。记录绑定该提交、文件、规则和行号,并附行内容摘要。

2026-12-08，助手集成提交 `d2146728` 的 `agent_observation_unittest.cc` 第 813 行出现 1 个 generic-api-key 误报。精确代码是脱敏覆盖用例中显式命名的合成输入，测试同时断言它不能出现在序列化观察中，不对应服务凭据。记录只绑定该提交、路径、规则和行号，并附原行 SHA-256；未来修改仍重新扫描，原断言与扫描规则保持不变。

2026-12-10，Windows 安装脚本及其两个 Chromium 补丁的三条历史记录命中了 JFrog 令牌规则。已分别核对历史行与实际打包的 Xray 核心，三处值均为同一发行文件的公开 SHA-256。基线仅记录对应提交、路径、规则及行号。

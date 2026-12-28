# 2026-12-03 上游同步与 push 准备

结论：可先准备可复盘的助手功能分支提交；**当前不能把 Chromium155上的验收视为已适配上游158，也不能直接合 main**。本次只 fetch/读 Git 对象和 GitHub 规则，没有 merge、SDK升级或 push。

## 已核身份与变化

| 项目 | 当前证据 |
| --- | --- |
| 工作分支/HEAD | `codex/assistant-foundation` / `e77937677116a368a53136feef5a4c755283087d` |
| 已 fetch 的 origin/main | `b34e91c56e96b07a83bfb5a3a285aa7baaed359e`，2026-12-02 |
| 共同基线 | `11bdd8698f63e572315cac917fbf83daf6a6f89c`，2026-11-03 |
| Chromium | 本地155.0.8059.80；远端158.0.8127.89 |
| 冲突探测 | commit-only merge-tree 有6个冲突；不包含当前大量未提交内容，不能冒称最终合并预演 |
| 助手目录 | 远端尚无这套 `apps/assistant`；助手独立 package/lock/patch 和 Node 合同必须保留 |
| 官方 DSH | 当前仍固定rc.1；最新见0.2.3-alpha.3，均属预发布；没有为了追新升级 |

主要集成风险为 Actor 的 GetTabs→GetActorSurfaces 接口、导航 delegate、settings 原生桥/GN资源和补丁序列。两份 series 不能拼接或按相同编号认同一补丁，也不能整文件选 ours/theirs。原155真实验收只能保留为该基线证据。

近三周上游 first-parent 86条记录，按日期可达851条、2277个净变化路径；这些是 Git 统计，不是功能数量。固定 DSH 新版发布说明涉及模型切换压缩、图片取消、流式与待发输入恢复，值得后续版本匹配验证，但发布说明不能证明本地对应缺陷已自动解决。

## 提交前应完成的具体事项

1. 把本阶段与更早 dirty 改动分别清点。助手、必要 Native overlay/GN、受控patch、测试和正式文档按逻辑提交；不要 `git add .`。排除 `.artifacts`、会话/截图/录屏、凭据、临时Profile与工具缓存。
2. 核最终提交与验收输入一一对应。当前冻结v38有468项输入；v36整轮UI854项中847过、1取消、6跳过，原件exit1保留。取消定位为测试误点禁用发送按钮，v37仅修测试前件、全文件27/27；v38在真实首次配置发现端点越界后，仅改两处CSS并补永久Renderer，旧CSS红/新完整文件2/2，355项生产构建仅CSS变化。不能拼成新的全量绿。当前外部测试引擎收据212544656Z修正真实首次配置的过时前件，9项155浏览器产品仍与181939产品基线相同。新v38候选精确复用已核production字节，无重装/升级，重新完成完整扫描、原生设置、Host、ZIP搬迁和真实Flash低首答；旧ZIP和失败原件保留，不继承旧包的PASS。
3. 跑适用的助手独立完整性检查、标准构建及核心回归；根 pnpm workspace不包含助手，根CI绿灯不代表助手已验。显式使用助手支持的 Node（当前24.22.1）和pnpm9.15。
4. 在单独集成工作树对准确158 commit组合上游与本地接线并重放补丁；有原生变化才执行相应增量构建。对最终158重新验证设置、会话/RID、导航交接、Stop/迟回、截图、下载和关闭。
5. 分支 push 备份/评审与 main 合并分开。实时 main rules要求PR、review threads解决以及quality-gate、Codacy、gitleaks；不能从旧Windows skipped check借验收结论。base/HEAD改变后按新身份重验。

本次独立只读审查见 `.artifacts/final-recheck-20261202/upstream-integration-risk-c.md`，原件包括 refs、交集、merge-tree输出、GitHub规则与DSH发行API。工作区数量是审查当时快照，不作为后续固定承诺。未清理、重置或覆盖现有工作。

2026-12-03 05:07再次 `git ls-remote --heads origin main`，仍为同一 `b34e91c56e96b07a83bfb5a3a285aa7baaed359e`。05:13只读GitHub releases API前三项仍以 `dsh-v0.2.3-alpha.3` 为最新（2026-11-28发布、prerelease=true），没有据此升级。为完成当前新用户验证，仅修现有原生manual测试的输入与过时前件，并独立增量构建测试引擎；是否仍与原9项产品产物完全相同，由构建后与执行前后的实测门决定，不先写通过。

06:14实核当前仍为 `codex/assistant-foundation` / `e77937677116a368a53136feef5a4c755283087d`，未提交、未push。v38实际首次配置40.250秒、正式Flash/low及完整DOM通过，执行前后9项浏览器产品、运行时和新ZIP均相同；这只补全当前155候选的证据，不构成158兼容或main合并许可。完整当前身份及保留项见[验收交接](2026-12-03-pilot-candidate-handoff.zh-CN.md)。

最终定向 `git diff --check` exit0；Git同时提示CSS和永久Renderer测试文件下次处理时会转换CRLF。当前验收绑定的是已冻结的实际工作区字节，未为消除提示而全局改换行；后续提交/重新检出后须重新核输入与构建身份，不仅以旧HEAD或语义相同代替字节校验。

# 模型目录 bulk 独立实现审查 B

结论：C 的行式目录、全量草稿保存、过滤显示、取消与迟回围栏及最后两处 UI 事件增量未发现剩余阻断。发现的全状态回包预算缺口已由真实 Host HTTP 红例确认；根授权 B 补 Host 预算，A 独立审查后再补齐首配失回执第四组合。本报告对 C 是独立审查，对 B 自己的预算实现不是第二份独立验收。最终构建/目标回归、真实 Native 目录验收按其原日志另行记录，不用源码审查冒充通过。

## 输入与作者边界

对照 `.artifacts/model-catalog-bulk-20261127/source-before/` 原件与实际当前代码，读完 Native TS/HTML、C 的 Host bulk 区域、新 bulk 集成测试、form 全文及 refresh 迁移 diff。A 的默认服务删除两次官方写入另审，本报告不将其归为 C 的变更。

| 当前审查文件 | SHA256 |
|---|---|
| Native `assistant_models.ts`（含最后两事件） | `e6a6e9ff36f695afe6fbcb2265e2e51386a0ca7d2b83cb7c4eee7846086a4925` |
| Native `aegis_page.html` | `e3bd995f88793c93f3dd52ca45342ef3404752aa8002f2fe1acccb129279e924` |
| `tests/model-settings-form.test.ts` 13项 | `f1690942bfc0027fade521d42b785fbf792ceb7219586ddfa192be80519d9c53` |
| `tests/model-settings-refresh.test.ts` | `277218651ac6fe8b01c621b7187f9353532d2818fcb74acb5fc6a2e3ac761c0a` |
| `tests/model-settings-bulk.test.ts` | `110f3bd8cc43bb54cd6cb2c38d422863272d479f972577594a76a94b668dd4e2` |

Host 已合入 A/B 后续修正，不能再用整文件 hash 当作 C 单独快照；C 转交时为 `6626998811104ad80ca447de8875974cd8c8ce9c4daffbf5b45998dcc0dfecdb`。B 预算最后交付 Host 为 `0df29ef8e391c30a41b5ccaf522beef4d48815dfb900b63a1997bf7fe7b481aa`，预算独立测试为 `287131c7e0eaeb0cbf3f6cb33b5d6c9fe453c1f1d3cb093f84059c61e6284ad3`。

## C 的职责和边界

- `draftModels` 是唯一内存草稿；search 只算 `visible`，提交从完整数组取值。80项过滤成1行、编辑该名称后仍保存80的断言有效，没有把 DOM 可见行当存储。发现仅构造临时 merged，去重/数量/UTF-8预算全部通过才一次替换草稿；原手工项、已采用 caps、默认路由不会被新候选覆盖。
- 新连接零模型和空名称可发现，失败/不支持/空结果仍保留常驻＋。手工空/重复ID提交会提示；改已有 ID 回到32768/4096/text-only默认，改显示名不重置 caps。最后新增的 rich ID 改名测试实际观察这一点，补齐了仅测新手工行不足以验证的边界。
- 输入、删除、取消和 dispose 沿原 generation 退休旧请求；accept 前检查 disposed/current generation。新请求先返回后旧请求再来不能覆盖胜者。Native自身仍持 Profile/Document/bootstrap 权限，Host仍通过官方 discover/settings/credentials/CAS；没有另加模型执行或配置库。
- 搜索重画只替换目录行，搜索框本身不替换；行内输入不重画自身，保持键盘焦点。＋清过滤并聚焦/滚动到新增ID；删除转相邻可见行或＋。目录限制为 `min(320px,45vh)` 独立滚动。鼠标、键盘的真实触达和动画仍须 Native 验收。
- 两处最后增量已实际复读：删除成功回执仅在 `source.id === provider.id` 时清 own editor/Key/dirty；删除另一个连接只更新状态，不把旧草稿绑定到新 revision；删除失败保留。ID 输入同步更新删除按钮 aria-label，不替换焦点节点。

## 样式取证

发现并已落实局部修正：公共 `enhancements.css` 的 button min-height36 会压过单独 height28；最终 HTML 对发现、＋、删除显式 min-height28，对目录输入/搜索 min-height32。没有改公共样式或用运行时注入 CSS 掩盖。

`aegis_page.html:1` 的相对链接结合 settings.html 的 `base href="chrome://settings"` 解析为 `chrome://settings/aegis/enhancements.css`；Native `settings_ui.cc:250–251` 注册 `aegis/` 前缀，实际生成的 `aegis_resources_map.cc:9` 有该 CSS。源码无断链证据，但并不证明真实 ShadowRoot 已加载。预备 driver 被动收集 link.sheet/cssRules、计算字体/32/28尺寸、console与资源失败，并保留真实目录首尾截图与滚动尺寸；不注入CSS。

## 确认并修复的预算问题

原 C 限1000/请求128KiB/发现回包256KiB尚未覆盖整个设置状态：多个独立合法 provider 保存后，save/state 都返回完整所有 provider。真实当前 Host、真实 `/settings/models` HTTP 红例中，三次900模型请求各103573B均被接受；第三次save回311049B，随后state回310989B，而 Native `DownloadToString` 上限262144B。因此配置已落盘却读不回；这是继承的全state载体限制被 bulk 放大，不能全归测试驱动。

原件位于 `.artifacts/model-catalog-bulk-20261127/state-budget-red-01/`，exit1、Host dist hash起止相同、fixture Key、无真实模型/外网调用。已保存前两份/后三份的完整公开 JSON。

根批准最小修：用同一个 `publicProvider` 映射预检新增/替换后的整份公开 state，包含 Host 的 name=id 规范化、完整 notice、default 身份及 revision，写 credential/config 前拒绝超限；default改长前也检查；旧超限state给短结构化 MODEL_LIMIT。Native阈值、CAS、取消和 A 的 remove 写入顺序未改。A 抓到 B 初版漏“新default已提交但丢回执+长notice”第四组合，已加对应一条预检与近界正式回归；没有回滚已提交默认或伪造取消原子性。

## 实际测试证据与限制

独立读过 C 原始日志：旧表单80项获取后0行红、初步显式save80绿、最终 form-source-tests-02 8/8、03补成功清Key/dirty及坏default修复9/9、remove-editor-red 12项10过2失败、最终remove-editor-green 13/13。refresh迁移只更换真实 rows 观测/新增入口，原 dirty拒绝、Key、同ID整基线、删除、不重基与真实Host CAS断言保留。已移除控件的旧测试不再要求；Host test API仍在。

新 bulk 测试确实使用实际编译 overlay、真实Host和loopback服务，再由官方Client侧栏观察80个 provider模型，另外核1001唯一项拒绝、重复不占额度、UTF-8预算及配置字节不变。此处仅审源码与原日志，没有重新运行、构建或调用模型。根后续统一结果与 Native新receipt必须另核；这份审查不证明任意服务所有分页、每个返回模型都可调用或未知 caps 真实可靠。Ollama真实目录不足80时，不得据此宣称已做80项 Native压力验收。

## 后续原件补记

根 build06 与 Native资源build03完成后，统一 models-02 原始 `tests.log`/`result.json` 已独立核：48项47过1失败，0 skip/cancel/timeout、零漂移；唯一失败为第38项 `hookFailed`，堆栈在测试 after Hook 写 `owner.credentials.set`，Host已经由先登记的cleanup释放，服务 getter 因此为undefined。其业务主体与另外4个预算案例均已结束。B仅将 spy 还原放进业务主体 try/finally，先还原再Host dispose，所有业务断言不变；最新测试SHA `2cbd9bc33b76c5682fde1108151d93ca596ee8dfbe18dfe7fb227cfab5cab84f`。原47/48不覆盖成全绿，根另build07/目标5项核对。

第一次 Native目录尝试 mdcat1 在 helper 的 runtimeIdentity 阶段失败：recursive readdir 尚未按文件过滤 `dist/.artifacts`，与同时进行的测试清理home竞态，ENOENT退出。原 report steps0、没有Native manifest/进程归属或正式模型事件，源码调用顺序也在spawn之前。因此不计为产品目录失败，也不计为已启动Native验收。helper未修改，后续待所有构建/测试结束以新tag串行重试；原失败保留。

最终 models-03 原 `tests.log/result.json` 已独立核48/48、exit0、0 skip/cancel/timeout、hash漂移0，原models-02失败保留。mdcat2/3随后暴露的是测试入口错误：生产远程CDP安全过滤有意不暴露Chrome设置页，不能通过远程targets等到该页；没有将策略放宽或把Native引擎exit0充作业务成功。根授权更新已有进程内Native专项测试，详细诊断及边界见 `.artifacts/model-catalog-bulk-20261127/native-directory-entry-diagnosis-b.zh-CN.md`；待新验证EXE与真实结果另补。

# 模型目录与首次配置：阶段记录

当前产品代码已冻结，最终相关自动回归 **48/48**；进程内真实 Aegis 设置页完整链路 **1/1通过**。这是本阶段所列范围验收，不等于整个Agent或可见桌面人工验收；未更新或分发试用包。

## 需求与实际实现

| 用户问题 | 处理方式与依据 | 已验证的边界 |
| --- | --- | --- |
| 获取后仍要逐个添加；先填名称/模型 ID 才能开始 | 继续用 DSH 官方 discoverModels；空名称、空目录可获取。全部有效且去重的返回结果一次进入草稿，显式保存整个目录 | 实际 overlay 表单原红为80个返回、0条可编辑目录；修后实际 Host→表单→官方 Client 侧栏80个完整模型通过。发现不自动保存，也不发聊天 probe |
| 目录丑、大间距、模型多把页面拉长 | 按 CodeBuddy 所用 DSH ModelListEditor/ModelRow 的真实布局：ID/名称同行、32px输入、小型28px透明删除/添加按钮、右上获取；目录内搜索与限高滚动 | 搜索仅过滤展示，隐藏行仍全部保存；新增可见并聚焦、删除后邻行可达。样式源与实际 Native 画面分开验，不拿 JSDOM 当像素验收 |
| 旧折叠大文本框、候选单选、测试区仍存在 | 删除这几块常驻 UI；保留平层“＋ 添加模型”，首配0模型可手填。Host诊断test API不因移除界面被删 | 真实表单无旧控件、空态可新增ID/名称/删除；失败/取消/迟回/关闭保留正确草稿 |
| 唯一默认服务无法移除，回不到未配置状态 | 既有 Host 配置围栏内先核revision，正式保存空default，再CAS删除provider。不自动换到别家，不新建默认库 | 10项真实Host/Client回归覆盖冷重启、重加可用、非默认删除、半空拒绝、过期revision、并发、清空/删除失败及提交后失回执。两次官方写入不是跨entry原子事务；安全中间态可以是空default＋原provider |
| 编辑中的服务删后还留旧编辑器；删除按钮朗读旧ID | 仅成功移除当前编辑的source才清编辑器、Key与dirty；移除别的服务或失败仍保稿。ID输入同步更新该行删除aria名称 | 对应原实现两项真红保留；最终source表单13/13。旧资源构建不冒充覆盖后加两处事件 |
| 批量扩大后设置可能写坏 | 每provider数量有界；请求128KiB、Native回包256KiB维持原合同。保存前预检规范化后完整公开state，不裁剪模型；也检查default变化和所有首配回执组合 | 真Host/HTTP原红：三次各103573B合法save，第三次成功后回包311049B、后续state310989B超过Native256KiB。修后超限在credential/config写前拒绝。补name=id膨胀、变长default及default已提交但失回执＋长notice四态；旧oversize配置返回短MODEL_LIMIT而非大成功包 |

## 原生复用与职责

CodeBuddy引用为本机 `runtime/harness/node_modules/@deepseek-ai/dsh-client-ui-settings-models/lib/client.js` 的 ModelRow、ModelListEditor及其CSS；其缓存版本不是Aegis当前rc.1运行时，不据此升级依赖。只复用呈现与成熟交互，Aegis继续使用现有Native桥、官方settings/credentials/discovery/modelCatalog与既有侧栏选择器。没有新Ollama provider引擎、第三方UI库、目录主库或第二套请求队列；没有修改SDK/锁文件。

Native表单只持内存草稿；Host负责身份、revision、凭据及配置落盘；官方modelCatalog供侧栏按服务分组。缺失容量继续用现有保守缺省，不冒充服务能力探知。目录是配置接口返回的模型，不表示每个模型均已实测推理或工具能力。

## 验证与失败分类

- 最终 `build-07` 标准构建通过；`models-03` 同一候选48/48，0跳过/取消/源码与测试哈希漂移。覆盖模型服务、表单、刷新、80目录集成、删除、完整state预算、编辑迟回交错。此前`models-02`47/48的一红是测试清理在Host dispose后恢复服务spy，已用主体try/finally恢复，业务断言未放宽；原日志保留。
- Native资源两轮最终构建通过（原模板→两事件最终模板分别留证）。首轮构建被运行中的专属预览阻止，未绕构建守卫；只关闭经路径/Profile/PID核验的自建预览后重构建。没有改生产浏览器C++。
- 远程driver `mdcat1` 在运行前递归哈希扫描与单测临时目录清理相撞，未创建Native；改串行，无业务PASS。`mdcat2/3`真实侧栏的空配置、禁发与设置请求200已确认，内部页URL也进入浏览器记录，但远程`/json/list`看不到设置页。现有CDP安全filter明确拒内部chrome页，因此是测试入口错误，未削弱filter、放宽URL或远程强附加。
- 改复用已有 `AssistantSettingsBrowserTest.MANUAL_ConfigureRealModelFromSidebar` 的进程内WebContents/SettingsScript入口，保留原真实界面与跨窗口复用合同，只更新旧控件与新增全量/冷配置/删除要求。该项测试源码变化不等于生产C++变化，后续编译/实际执行单独补记。

## 真实 Aegis 最终结果

`nb-mc1` 使用 `assistant-dev-20261127T044737283Z` 完成的原生构建及当前仓库Host，20.889秒，Native正常exit0，XML 1/1、0failure/error/skip/disabled，无强杀，全部前后身份哈希一致。入口是真实侧栏“配置自定义模型”，通过进程内既有Native测试接口检查实际设置WebContents，CDP安全filter未改。

| 实际步骤 | 原始结果 |
| --- | --- |
| 零配置首次打开 | 正式state为providers空、default两项空；可输入、禁止发送，模型菜单配置入口可达 |
| 手动添加一行 | 实际“＋”新增、填写ID/名称、删除；旧测试区/大文本框不存在 |
| 空名称与空目录发现 | 服务返回25模型；实际可编辑目录与另一次正式桥发现的全部ID集合一致，不预置两模型或按64截断 |
| 保存、编辑与原Key | 全25模型统一保存；编辑重开与空Key再次发现仍保持完整集合，Key不回显 |
| 真实样式 | system-ui；输入32px、删除/添加28px且默认透明；公共CSS确实加载。目录25项、可视高度320px、scrollHeight1342px，独立滚动 |
| 返回侧栏 | 同SID/原草稿保持；按服务完整分组，每个ID及服务名搜索均可找到，不丢隐藏模型 |
| 普通真实模型 | 显式选择Gemma4，问“12减5呢”；正式header为该provider及gemma4:31b，turn1 completed；完整正式和DOM正文都是“12减5等于7。” |
| 重复打开设置 | 更多菜单、同Profile跨窗口复用同document，保留未保存草稿，不额外新建设置页 |
| 删除唯一默认服务 | 原XML saved_sdk_state.default.provider确等于唯一provider，随后实际确认删除；removed_sdk_state为providers空/default空，自己的编辑器、Key、dirty清理；侧栏禁发但仍可重新配置 |

实际Native目录为25个，**没有宣称80/1000个真实Native性能已测**；80项完整配置与侧栏验证来自前述受控Host/Client回归。截图在 `nb-mc1/screenshots/`，根已查看目录、选择器及删除后页面。该Native测试最后故意保持空Profile；给用户重新启动的是另一个原有专属预览Profile，经官方配置接口获取并保留25模型，未使用测试已删服务的空Profile冒充可用预览。

原生验证源码仅更新既有专项测试及两个测试include，没有生产C++变化。确认框超时异常路径的局部测试清理仍可改进；本次真正显示并接受确认正常完成，不把失败路径的潜在拖延改标通过。

## 原件与目前边界

原件在 `.artifacts/model-catalog-bulk-20261127/`；相关统一构建/单测在 `.artifacts/edit-admission-repair-20261127/`，原生资源receipt在 `.artifacts/build/`。包含source-before、实际红例、source表单13项、覆盖迁移表、完整state预算红、两轮独立审查与最终48项原日志。旧失败没有覆盖或改标通过。

本次真实可见桌面操作曾被Sky因URL置信度不足终止，未继续输入该窗口。开发测试只用自建Profile与受控入口，不冒充桌面人工验收。此前Gemma/DS两组编辑组合与42项有限TLC另见[编辑阶段记录](2026-11-27-edit-admission-repair-closeout.zh-CN.md)，不能相加成覆盖整个Agent的证明。复杂CU、原文件交付、多Profile/异机/多人并发与未覆盖网络场景仍按总台账开放。

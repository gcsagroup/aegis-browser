# 12月6日验收反馈：修复与验证边界

本记录对应本轮用户验收，不替代旧版本记录，也不宣布全产品全部通过。源码入口仍是本仓库；当前分支 `codex/assistant-foundation`，HEAD `e77937677116a368a53136feef5a4c755283087d`，工作树包含此前未提交改动。本轮未提交、打包、升级依赖或修改Chrome/Muse配置。

## 已修复并有对应证据的项目

| 项目 | 改动与职责 | 验证及范围 |
|---|---|---|
| 回复链接被忙碌门禁误拒 | Native只允许精确同View/SID、已结束当前输入的settled Actor继续在后台工作，同时处理用户链接。保留在途输入、停止ACK、其他owner、重入及旧Source门禁 | 原生合格红绿、关闭工作页后恢复/End/链接创建与复用、独立后审；真实六轮之后正式HTTP链接入口创建tab4。HTTP不冒充物理点按，标签创建不冒充正文已加载 |
| 已恢复的切页仍留下灰色未知提示 | Client只消解同turn/目标/输入代际、旧回执之后新发起且严格shown的展示提示；原unknown事实和事件不改 | 原真实journal重放及正负组合通过。导航、点击、提交等副作用未知仍显示，失败导航不因后来打开其他网站而被隐藏 |
| 蓝mask与接管提示 | Native原有整页左键接管不变，工作页背景透明、保留边缘、光标可点击、文字为“左键点击接管” | 当前Native构建；真实接管前整窗31蓝边且无scrim。全页左键/人工滚动/Done实际执行。合成截图不含独立OS按钮窗口，后者不宣称像素验收 |
| 正文跟随误锁 | Client不再把可见按钮的pointer/focus或底部无位移向下滚误认作用户回看 | 15项视口测试通过，主动上翻、嵌套阅读区、被动clamp和迟到锚点保护保留。真实末帧最新正文可见；没有全程逐帧滚动指标 |
| 本地视觉重复下载入口及冗长弹窗 | WebUI单开关触发既有确认框；Host显式许可/CAS/已有文件验证后启动安装。已安装不重下，精确job取消撤许可 | 受控小包和真实Host/WebUI控制器组合，Native controller编译；未重下用户要求自行下载的大模型 |
| 附件准备闪字与终态用时 | Client仅删除相应显示，保留上传、Stop、失败、草稿及真实时间记录 | 隔离UI/Host组合与真实末帧。没有删除业务流程或时间事实 |
| 结束后排队UI重新打开控制标记 | Native UI manager仅对Aegis更新捕获taskId，实际投递时核当前tab仍归同任务且IsActingOnTab；已结束/换任务/暂停沿用既有取消码，只丢旧写入，不清除新任务UI | 三种事件同源红绿、实际live按钮正控和结束后本browser按钮不可见；相关原生10项自然退出0。下文单列新构建及真实模型补验，不扩大为全部现场已根治 |

## 原反馈尚未唯一定位的项目

- **结束后仍控制的原现场归因：**用户已明确为网页蓝框和顶部接管按钮。原journal缺当时Native End/Stop ACK及UI快照，不能唯一归因。此前24轮未复现不能推翻反馈；现已用真实Actor复现结束后的排队UI重写机制并修复，见下文。ds19/20逐页展示会刷新UI，仍不能倒推其隐藏页在idle瞬间状态；不把本次有界修复说成所有A02情况根治。
- **后台任务抢页：**原第7轮为模型在后台navigate/read之后额外调用show。工具说明区分open/navigate/show，独立审查未找到当前提示冲突。三组“后台查找→继续”保持活动页、“给我看看”才展示；不新增关键词路由，不为模型偶发选择继续堆规则。
- **宜家stale：**ds19初始及后续页面stamp发生轮换，模型部分调用沿用旧stamp；list后再次导航成功，但随后show/read又过期。没有Native轮换原因的现场记录，不能唯一归因网站或产品。该轮浏览器交互没有完成，后续五轮能继续。
- **GTA6范围误用：**shared-source工具无读许可，不代表workspace不可读。简单曝光gate候选在官方prepareContext之前读取旧current，误挡首次补读，已完整撤回；不扩改DSH生命周期。

## 验证记录

### 构建与受控测试

- A02修补前的标准[Native receipt](../../../../.artifacts/build/assistant-dev-20261206T061541125Z/receipt.json)。测试二进制SHA256：`F8E8A0A1C96FFAE8055EFA4454EDB951953123D92E87995BF97D0253ABA1096C`，用于下述ds17—20及先前原生测试；不得冒充本次A02修补后二进制。
- [最终六文件136项](../../../../.artifacts/acceptance-feedback-20261206/final-scoped-tests.log)通过，0失败/取消/跳过；[视觉与视口48项](../../../../.artifacts/acceptance-feedback-20261206/recovery-and-viewport-green-r2.log)通过。集合存在重叠，不相加。
- [关闭/恢复/End两例](../../../../.artifacts/navigation-recovery-20261206/acceptance-close-qualified-r3/results.json)实际RUN/COMPLETED、自然退出0。保留原r1/r2失败及测试资格问题。
- [A02修补前二进制的多标签原生回归](../../../../.artifacts/navigation-recovery-20261206/acceptance-tab-churn-current/results.json)实际1项通过：真实后台Actor点击时，用户在三张普通页输入，切换、关页；背景目标、用户焦点/输入、Actor ID、epoch、SID/View保持，精确End后用户活动页保持。此为固定原生测试，不冒充真实模型并发。
- 新增[条件End ACK集成测试](../../tests/workspace-completion-ack-host.test.ts)，只改测试，产品/DSH没有改变。模型正文已正式写入且Client已收到、Native已收到同SID/RID/token/epoch的End时，ACK gate关闭期间Host/Client仍running、正式turn/end缺席；有效ACK才completed，坏ACK只能error且清理前没有额外无条件End。[原组合10项](../../../../.artifacts/acceptance-feedback-20261206/completion-ack-tests.log)通过。首次启动测试时构建命令尚未收最终exit，为消除资格疑问，实际收标准build exit0后[独立重跑新2项](../../../../.artifacts/acceptance-feedback-20261206/completion-ack-qualified.log)通过；不重复计成12种。此为受控Native协议合同，不证明真实Actor停止或原现场根因。

### 真实Aegis与Ollama

以下ds17—20使用授权key2、`deepseek-v4.1-flash:1017`、low；四组各六轮，同一修补前Native二进制，实际运行目录中列出的三个关键JS文件前后哈希不变。四组自然退出0、凭据移除/扫描0。不是所有产物的全量哈希验证；A02修补后ds21另列。

| 组 | 已证明 | 未证明 |
|---|---|---|
| [ds17](../../../../.artifacts/user-acceptance-20261205/navigation/ds17/report.json) | 六轮、后台保持活动页、明确展示才切页、终态当前工作页无控制 | feeder未实际派发接管，不计接管通过 |
| [ds18](../../../../.artifacts/user-acceptance-20261205/navigation/ds18/report.json) | 真实接管→人工滚动→Done新epoch→新ref观察及点击→same-document变更→新stamp读取；六轮后当前页无控制 | 原judge不接受same-document，interventionsCovered=false保留；商品旧顺序仍可见，不算排序业务成功 |
| [ds19](../../../../.artifacts/user-acceptance-20261205/navigation/ds19/report.json) | 六轮、显式后台/展示成对检查、末尾两页逐一查看无控制、正式用户链接新tab4、原tab3/文档/SID/View恢复 | 没有匹配成功Actor mutation，10项真实多标签扰动未执行；链接截图尚在加载，不算GitHub正文成功 |
| [ds20](../../../../.artifacts/user-acceptance-20261205/navigation/ds20/report.json) | 六轮、真实Actor1中10项用户多标签动作、同RID继续点击、字号标准→大有回执/截图、后台与明确展示、末尾逐页无控制、链接创建/原页恢复；原checks全true | 测试通过不代表所有网站/全部业务完成；两次find_in_page范围误用后模型自行换workspace继续，属已知工具范围易混淆，不改权限或强制路由 |

ds17/18/19原`formalChecksPassed=false / interventionsCovered=false`均保留，不能因为CLI退出0而改写成全通过。ds20使用与ds19逐字相同的runner、相同64控制/128截图与原超时，原checks全true；这是新一轮实际覆盖，不是改旧判据。网站拒绝、stale及真实失败提示不删除。退出阶段的官方control stream aborted日志也保留，没有据此声称用户前端报错。

关键整浏览器截图：[接管前蓝边31](../../../../.artifacts/user-acceptance-20261205/navigation/ds18/browser-window-31.png)、[未核实排序46](../../../../.artifacts/user-acceptance-20261205/navigation/ds18/browser-window-46.png)、[结束后宜家79](../../../../.artifacts/user-acceptance-20261205/navigation/ds19/browser-window-79.png)、[另一工作页80](../../../../.artifacts/user-acceptance-20261205/navigation/ds19/browser-window-80.png)、[新用户链接81](../../../../.artifacts/user-acceptance-20261205/navigation/ds19/browser-window-81.png)。

ds20追加67张整浏览器PNG：[新建普通页20](../../../../.artifacts/user-acceptance-20261205/navigation/ds20/browser-window-20.png)、[关闭用户页后的工作页30](../../../../.artifacts/user-acceptance-20261205/navigation/ds20/browser-window-30.png)、[结束后大字与“大”选中65](../../../../.artifacts/user-acceptance-20261205/navigation/ds20/browser-window-65.png)。正式seq47/48首次click applied后，10动作均running同RID；07:41:52.842干预完成，seq63/64随后click applied，seq87/88再观察同doc/stamp/Actor generation。节点26039标准true→false、26040大false→true，不只凭模型自述判字号成功。关闭原ACK为close-requested、settled=false，另有实际targetAbsent见证，不改写原ACK为已关闭。

### Muse对照

[三站实测](../../../../.artifacts/acceptance-feedback-20261206/muse-sites/findings.zh-CN.md)：B站未登录可搜索/播放，之后有登录弹窗；小红书搜索被登录挡住；大众点评进入滑块核实，长时间尝试后追问才解释。可借鉴遇阻说明、留下可见页面和换任务；不照搬持续尝试和模糊运行计数。没有控制网络/登录变量，不能比较风控率或推断具体触发原因。

## 收口边界

按用户最新授权，先收掉能稳定复现的持续残留，不为尚未出现的情形无限扩查。A02这条机制的修复、标准构建、原生红绿及独立后审已完成；原现场仍不能唯一归因，不能宣称全部A02已根治。修补后的Ollama多轮被服务月额度阻塞，未完成、未记PASS，也未换用其他Key或DeepSeek。旧ds20的真实多标签证据保留，但不冒充新二进制验收。

## A02追加：结束后的过期UI更新

### 职责、原因与改动

ActorTask先建立tab归属，再由官方dispatcher发出异步Start/Move/Click界面事件。UI manager计算状态后PostTask投递；RemoveTab/Stop却同步清理UI。合格红例用真实workspace owner、观察、实际点击和真实Actor，先证明运行中实际按钮可见，再在旧UI更新入队后立即走精确SID/RID/epoch的Native End。End ACK、runner idle/StoppedFor、Actor completed且tab已无task均通过，随后原排队事件却把有效border状态、handoff状态和本browser实际按钮重新打开。

只改canonical `actor_ui_state_manager.cc`：Aegis事件按值捕获taskId和tab handle，真正投递时复用Actor当前归属和`IsActingOnTab`。已结束或换任务返回`kTaskWentAway`，暂停返回`kTaskPaused`，目标消失返回`kTabWentAway`；不应用旧状态、不清空新任务、不重放输入。Glic原路径不变。没有新增运行状态机、固定延时隐藏、正文结束监听或宽松的Stop ACK。

### 红绿与审查

- 先前[首版测试](../../../../.artifacts/navigation-recovery-20261206/control-ui-red/results.json)和[一次定位修订](../../../../.artifacts/navigation-recovery-20261206/control-ui-red-qualified/results.json)在live按钮定位前置失败，没有进入End，**不计产品红例**。原因是Windows bubble有独立Widget/context及Aura root；最终按Views官方`GetAllOwnedWidgets`查询本browser实际拥有且可见的按钮，未删除live/terminal断言。
- 合格红：[Start](../../../../.artifacts/navigation-recovery-20261206/control-ui-red-owned-window/results.json)、[Move/Click](../../../../.artifacts/navigation-recovery-20261206/control-ui-red-events/results.json)，三例均自然退出1。每例live按钮数为1，结束后有效border/handoff状态及实际可见按钮均失败，不只是预期结果码不同。
- [标准green receipt](../../../../.artifacts/build/assistant-dev-20261206T101003298Z/receipt.json)实际built且构建进程自然退出0。测试二进制SHA256 `AEE39A6D3D9BBA690CC327C19CF28111AC1B30DCC07ECEB182D878B4442838A4`；manager当前、构建树及回执均为`9EFF463FB70190DB4477FC8DF09DBD9F6D9A639ADF5B945DD37EF3C457ABBCF6`。
- [原生10项](../../../../.artifacts/navigation-recovery-20261206/control-ui-green/results.json)全部实际运行、0失败、自然退出0：原三例，接管/交还、新旧epoch、无Actor接管后结束、多标签扰动、关闭工作页恢复、settled期间回复链接、Actor暂停和用户暂停。三例live实际按钮仍可见，End后全部原false断言通过。红绿workspace测试源码SHA均`D0D847A7AA81E902F22C375EEEA87D31F8683147E72C822902B40B51A42585C2`，没有放宽断言。
- 三例各保存live/ended整浏览器PNG与原生事实JSON。合成截图不含独立OS按钮窗口，Start红例ended PNG本身也没有独立拍到网页蓝框；因此证据严格表述为“有效border状态残留＋实际owned-widget可见”，不能说截图独立还原了用户全部原现场。
- 独立审查读取实际候选、红绿JSON、标准回执和源码哈希，前后审均通过。同task暂停再恢复的ABA、在进入manager前就已消失且缺Aegis身份的mouse事件未在此修覆盖；按用户边界不扩成新机制，后续出现再取证。

### 新二进制真实模型补验的限制

[ds21](../../../../.artifacts/user-acceptance-20261205/navigation/ds21/report.json)使用上述新二进制、原六轮问法、Ollama key2和Flash low。第1轮服务即返回HTTP 429，正文明确为`monthly usage limit`，官方终态为`RATE_LIMIT/error`，没有正常模型回复或Actor动作。记录[停止原因](../../../../.artifacts/user-acceptance-20261205/navigation/ds21/quota-stop.json)后主动结束测试，不继续重复请求、不换Key、不调用DeepSeek。

保留原至少四轮断言，提前结束使报告保持`FAILED_OR_INCOMPLETE`，不是产品缺陷判据，也不改成PASS。Native测试driver自然退出0，外层测试进程最终自然退出1；第一轮后当前页phase none、epoch空、actor absent。仅这次限额失败后的清理有证据，不能由此推断正常多轮已通过。三关键JS前后哈希相同，测试凭据已删除、凭据扫描0；5张整浏览器PNG（包括[第一轮后](../../../../.artifacts/user-acceptance-20261205/navigation/ds21/browser-window-2.png)）与官方事件已归档。模型额度恢复后仍需补新二进制的正常真实多轮。

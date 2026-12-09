# 剩余验收边界核对

本次只读核对已有原件和当前源码；未新增产品补丁、模型请求、Native构建或GUI操作。当前v49的浏览器PID45472及服务PID24156仍来自其独立预览目录；没有修改其冻结包或验收Profile。R27显示修改已编译，但尚未装入该窗口。各项范围按证据分别记载，不合并成整体验收通过。

| 目标 | 当前能证明的事实 | 尚未证明／下一步边界 |
| --- | --- | --- |
| UI与真实能力显示 | R27标准构建、控件和locale16项、Host／Client组合10项、运行中stop／guide2项通过；加强的迟到目录1项另行复跑通过，不重复累计。精确off+medium才显示Off／On，收起状态文字清空。 | 新文案的真实Native窗口验收未运行；不能把运行中的v49当作已包含R27。 |
| 连续导航及准备scope-changed | R24真实Native／Host／Flash对照确认同grant两次真实读取取消导致旧版失去观察身份；候选改为read-interrupted、空正文及精确当前身份。R26真实模型在此分支实际Observe后点击main，后续请求继续；业务44门通过。 | R26附加UI oracle有两处缺陷，原总体红保留；历史R16事故缺当时探针，不能倒推为完全相同根因。 |
| unknown不污染后续请求 | `unknown-owner-proof.tap` 11/11覆盖官方Host／Client与受控Native通道：未知后聊天、仅真实Stop ACK分支的新RID导航、手动换文档的新stamp、旧输入不重放。实际Native导航超时叶也确认unknown先于通道截止，晚响应不复活旧导航。 | 尚无本轮真实模型从该Native超时unknown再跨轮完成任务的完整证据。明确导航error与unknown必须分开。 |
| 手动换页、关闭及新标签身份隔离 | Native旧点击遇竞争主导航拒绝；关闭竞态返回stale-document；Host／Client下一轮手动换文档时接收新URL／documentId／sourceStamp，且不重放旧fill。 | 未覆盖真实模型在未知后由用户关页→新建另一页→继续任务的完整侧栏组合；不能用单个关闭竞态代替。 |
| GitHub深入与错误路径 | R9原journal已重读：错路径先正式派发，之后同问自主修正，6轮完成。R23独审记录原题8问55门通过，变体skill-loader实现文件未打开；R26实际主分支菜单点击另有Native证据。 | 错路径导航committed不等于独立观察HTTP404；变体文件未打开保留为未完成，不修改工具顺序强求通过。 |
| 死站后的继续 | R10原正式journal、Native序列和各RID已重新对齐：`.invalid`产生navigation.error且errorDocument=true；之后GitHub、算术、PowerToys等6轮均completed、同SID；两次后续导航committed。 | 是历史v44真实链路证据，不是v49新跑；不覆盖一直悬挂、连接拒绝或证书拦截，更不是泛化unknown恢复证明。 |
| 证书及网页弹窗 | 实际Native离开确认取消叶通过，保留旧动作不复活的断言；几何移动和HTML遮罩下拒绝旧ref、重新观察再操作亦有Native叶通过。 | 证书拦截页、系统弹窗和HTML遮罩不是同一机制；证书页面的真实模型多轮尚无独立结果。不得把绕过证书或网站限制作为验收要求。 |
| 人为／网站扰动与抢占 | R11原12叶有2红；R13同页和独立B页滚轮复测通过，鼠标叶仍红。R17实际Down送入Renderer并ACK，不支持paint holding过滤假说。R23变体前台端点实际为ChatGPT.exe，未达到要求的helper身份。 | 鼠标尚缺完整Widget→CSS映射及真实命中对象；不能凭手算点判产品坏，也不能判环境无关紧要。焦点因果owner未确认；数学轮已在helper启动前结束，不能算后台生成实测。 |
| 原生退出清理 | 已有单叶UIA隔离后仍保留2个ghost，30秒后不消失；COM引用未完全释放有源码依据。 | 引用owner仍未知，不能擅自加全局断开或强杀作为产品修复；测试 teardown 失败不自动等价于用户程序崩溃。 |

## 本次新核实的正式回执

派生原件：`.artifacts/current-navigation-sharing-20261203/r28-existing-navigation-receipts.json`。提取脚本只读取R9/R10隔离测试Profile的原会话日志及对应Native序列，按SID、显式输入seq／RID、正式turn/end、工具callId／result交叉校验，并记录原件SHA256；没有重跑网站或调用模型。

- R10：SID `session-c537b5ff-0ba5-43a5-b3c4-7fb8a6814a79`。首问RID `383ec20a-3d83-4bda-b489-2f93b572a908`，工具seq15／16为navigation.error；工具载体isError=false表示成功交付了该结构化回执，不表示网页加载成功。
- GitHub后续导航seq44／45、PowerToys导航seq70／71均committed；6个独立RID均有匹配completed正式终态，算术轮无工具调用。该证据补齐了台账里“还需分清error／unknown”的分类缺口。
- R9：第一问工具seq15／16提交`CustmoBot`，seq31／32提交正确`CustomBot`。两个导航回执均committed，不包含HTTP状态字段；旧“HTTP404已验证”说法已勘误。

## 收口安排

已有明确根因的产品修复保留；上表未证明的项目继续开放，不再为它们堆产品特例。下一次获得不影响用户的GUI验收时，优先复现真实unknown后跨轮／关页新建，再补证书边界和可准确观测的用户抢占；保留原失败、原输入计数、Stop ACK及owner硬门。当前用户窗口仍在使用期间不运行这些会抢焦点的测试，不把“暂不运行”写成通过。

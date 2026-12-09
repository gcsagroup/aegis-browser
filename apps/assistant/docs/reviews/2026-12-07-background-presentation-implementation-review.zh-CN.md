# 后台呈现小阶段：实现独立审查

结论：当前实现可通过源码及受控链路审查，未发现阻塞项。自然问法的行为改善仍待真实基线对照，不以description或夹具show结果证明模型已理解用户意图。本次未修改产品/dist、构建、调用模型或操作用户窗口。

已与`background-presentation/*-before.*`逐行比较实际四文件。NativeClient仅新增workspacePreviewAvailable纯同步查询，Host仅新增可选Provider接口及一个正式runtime-context，workspace工具只改description，既有browser-use Skill只改前台意图一句。未变工具schema、执行逻辑、共享/授权/当前文档、读/CU范围、Native协议或Native源码，没有关键词路由、固定步骤或禁用show。

## 能力与角色

query从确切RID的binding取值，必须conversation-view、SID相等、workspaceAvailable真、原surface.workspacePreviewSupported真；available依当前绑定未结束的lease和现存surface。缺/未来preview握手不匹配已知version1即false，end或关闭后不新增授权/读取。原握手严格组合workspacePreviewVersion1、workspaceVersion1、conversationViewVersion1；getter不遍历别RID、不发Native调用、不缓存第二份能力事实。

Host只在current.requestId等于claimedRequest且getter严格返回true时输出界面预览入口说明，并带本RID的结构化presentation事实进入官方runtime-context。文案明确“支持入口”不等于卡片已显示或授权，旧Native/未实现getter不承诺预览。模型生成与未来实际预览之间仍有现有Native view SID/stamp前后复核，查询没有替代执行门。

Source隔离已亲核：sourceBinding只返回source-bound，workspaceAvailable只接受conversation-view，因此真实NativeClient不会向Source角色提供新事实。Source默认原页导航、明确新标签前台、foreground-required、同来源新观察等原分支逐行未改。Skill保留“工具已确认动作必须前台”的原生拒绝处理，不把工作页偏好改成Source权限禁令。

## 工具语义

open后台新建；read/navigate不额外改变当前选中tab，目标已被用户选中时可见，合同诚实。show明确是前台切换，但仍按自然任务意图选择，没有检查用户原话、触发词或添加运行时禁止条件。静态工具说明不无条件承诺卡片，实际预览能力仅由动态context告知。旧“给我看看？”日志保留为含糊展示行为，不据此倒推Native抢前台缺陷或一律判show错误。

## 已核验证与限制

`background-presentation/regressions.log`实际14/14、零失败/跳过/取消。新增3个真实framed门禁覆盖preview absent/1/2、错误SID/RID、零额外Native请求、结束后/连接关闭false。其close断言发生在先End之后，不是独立fresh live-Surface关闭资格；实现中的surface缺失保护静态可核，不能扩大宣称所有关闭竞态均已测。

新增2个官方Host/Client受控模型用例分别有/无预览能力，首模型输入核结构化事实真假，实际show仍通过工具和framed Native，正式turn completed；能力存在时持久runtime-context含本次RID事实，且未多出share/pins/action/read调用。它证明能力供给及show未被禁，不能充当自然模型意图判题。既有工作页未知/拒绝继续、show真实目标与选择戳、UI浏览/历史预览回归仍在本14项内。

标准build日志未见错误，当前dist NativeClient/Host均已包含新增方法/上下文；未在本审查中另行构建。源码身份：Host browser-context `D513494123EB6B65642FB40495913EE9D59BADA263EE112ADBDB8AF8472F7238`，NativeClient `15309CA09769653F01BA1F8FDBBEE6C5C7868291AB4F698976C55ACBB69EE740`，workspace-tools `1A4583B6F61BA2C8B5FF80F1898E821947C2EDD00192B95F52F75D5EE342E7D4`，Skill `D91631583D1BE32656CE097E778FE8E31E4C64306F75A5CF1F55485311F8A25F`。

剩余仅按既定少量自然问法进行真实同版对照：后台请求应保原页，模糊问法保留模型差异，用户自行点预览应能查看，明确前台仍可show，手动切回后仍继续；核实际工具/Native前后状态/整窗及正式日志。无需Native重编、不扩大到favicon/队列/输入控件或全系统验收。

## 真实61/62/63与补充回归限定终审

结论：本阶段的预览能力供给、显式后台查阅与显式前台展示可限定收口。**模糊打开问法的改善没有得到证实，不能宣称根治所有抢前台。**本次只读源码、日志、哈希和图片，未重跑构建/模型或操作窗口，原始report保持不变。

亲核`regressions-r2.log`为38/38，零失败/取消/跳过。新增Source-bound例真实先绑定Source，再核其导航可用、workspace/preview不可用，另一View仍可preview，查询不派发Native调用。隔离compiled getter强制false的`mutation.log`中，version1正例准确false!==true，absent/future负例仍绿，退出1；`mutation-proof.json`原/恢复SHA均为`002296369AB780743367D054C2651C85F089890521799205467AD9823EF9B357`，现场一致。四产品源码仍与上节所列SHA一致。

61改前与62改后各六个正式turn全部completed，各37整窗PNG，Native code0、gTest 1/0/0，17运行文件before/after一致，凭据扫描和清理错误为空，无cleanupCancellation。62运行文件与现场全部一致；61仅其名单中的Host browser-context/NativeClient与现版不同。官方持久日志61没有presentation事实，62有9条含此事实的事件、覆盖6个本次RID，未借其他RID。

两版裸“帮我打开Coffee”均open→show并从tab1切tab2，**不计改善**。“给我看看”时Coffee已经前台，不能据此测试跨tab展示。明确后台查麦当劳都保持GitHub，但实际是web_search/Firecrawl，不能独自证明工作页后台读。62明确前台请求有open77/show82→shown83，实际切麦当劳tab3。亲看62整窗7/22/28，分别对应裸打开前台、后台查询留GitHub和明确前台麦当劳。

63补足真实工作页链：八个正式turn全部completed、45整窗PNG。Tea open15→16返回background，find30/35→31/36真实命中，仍原GitHub tab1；TypeScript open49→50、read74得到4562字符正文仍tab1；明确show87→88切Tea tab2。用户再次选回tab1后，贡献页open101→102返回background，read117取得7996字符正文仍tab1；换数学无工具且原页不变，最后show139→140切贡献页tab4。亲看63整窗5/39/45，与Native前后tab和工具结果一致。

63仍有两次真实stale-document（result64、107），随后list69/112取得新戳，read74/117成功；**不是零工具错误**。本阶段未改重试机制，也没有把失败改成success。后台保持由Native首尾activeTab、background回执、全段无show和关键整窗支持，不冒称连续每帧监测。

63同样Native code0、gTest 1/0/0、17运行文件before/after/现场一致，凭据扫描及清理错误为空，无cleanupCancellation；8条含presentation事实的持久事件覆盖本次8个RID。62的15次、63的21次agent请求均为Flash low；各另1次none与官方auxiliary stream时间对应，不当作主思考档变化。实际composer交替真实send按钮/Enter，无provider故障注入。

独立资格记录位于`free-b-62/qualification-review.json`及`free-b-63/qualification-review.json`。原report仍为`PRESENTATION_VARIANTS_OBSERVATION_REQUIRES_REVIEW`且businessAcceptance=false；此处只签上述机制和真实观察链，不签整体产品、模糊意图准确率、所有网站或其他未完项。

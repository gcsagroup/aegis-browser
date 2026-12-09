# 满额共享反馈：独立方案及UI红测审查

结论：收紧后的方案可实施，复用现有状态和picker即可，没有必要改Native授权、恢复旧creation intent或另建提示状态机。本阶段只收明确UI反馈和既有显式管理入口；极端报文另行记录，不以其拖延本UI阶段。最终修复版的正式构建/10组UI绿及真实侧栏补验仍待根代理完成，本节不是验收通过。

## 规则与实际授权边界

已亲读`assistant_tab_data.cc:236–244`：创建自动共享要求未消费、用户真实创建、原context/SID及`snapshot.manual_version==当前manual_version`。用户手动取消一个成员会推进manual水位，旧待消费新页未必仍可恢复。因此“腾位后自动补上当前新页”不是可靠合同；不能为实现提示而续旧意图。正确行为是提示实际满额/当前未共享，让用户在原picker中手动取消旧页，再显式勾选当前页。用户主动取消的页不复活。

输入只取已经通过parser验证的当前`NativeSurfaceState`：实际sharedTabs数量、实际activeTabId对应行、该行shared布尔值、已协商actualLimit（旧10/新32）。满额且当前行未共享才显示；不可读/current document=null也仍可显示成员事实，不声称能读正文。无当前、当前已共享、未满额均隐藏。临时remote选择不冒充实际共享成员数量；它只影响本轮引用与目录总数的既有发送保护。

会话/窗口切换沿原state版本、materialView和browserViewGesture；不缓存另一个计数或提示状态。进行中显示/管理不等于终止任务或授予输入权限；显式取消仍沿旧Native撤权规则，之后读取是否成功由原目标检查负责。本提示本身不发pins/read/action，不驱逐旧页、不锁住纯聊天。

picker总限额按actualLimit，remote自身10只在linked页显示专用提示，总目录满额优先；quick页不能把remote10误当本地目录满额。两种限制仍保留原数量断言。

## 实际首稿源码只读核对

已对照`capacity-feedback-baseline`亲读app.ts/index.html/app.css/ui-messages.ts差异。DOM为`#shared-capacity[role=status]`短文案和`#manage-sharing`，位于既有共享行内部；renderSharedPage每次从liveBrowser派生显隐，不新增存储或请求。管理按钮仅`openPicker`加`setPickerPage('all')`，方便原checkbox取消/添加。总数/远窗文案由renderPicker按真实page与限制派生，三语映射已加；`[hidden]{display:none!important}`仍覆盖新增flex布局。

新管理入口隐藏后的焦点不能还给隐藏按钮。首稿closePicker已在旧isConnected/disabled条件外增加`!pickerOpener.closest('[hidden]')`，沿原add-pages/input/messages后备焦点；state更新隐藏原拥有焦点的提示时也沿现sharedFocusTarget迁移。该修正与新入口直接相关，不需要新键盘协议。本审没有修改产品。

## 真正挂载App的准确红测

仅新增`tests/sharing-capacity-app.test.ts`，10组通过已有`openAppTestPage`挂载真实built App，走真实TCP与官方Host/Client、显式FixtureModel。Surface完整状态/share回执是受控投影，隔离UI，不冒称这些合成32行又一次证明Native32。原Native fixture仍独立，管理打开不产生sharing调用；实际发送例会真的进入官方Host并完成，不用按钮变亮代替成功。

为不将根代理正在修改的src编译进旧App，本审只用项目TypeScript转译这个新测试到artifact，改本测试静态本地import指向现有正式dist Host/fixture模块；没有构建或修改产品dist。旧App始终SHA256 `BCB24F689BE02A21FC25659799AC4ED6CC87ECC5890FB2459AB0B6BF8E2BBE72`，旧index为 `D24ED4A7B183B708DD7ADA35C16CB2715B12740E02613A90DFACB919848A29B3`。

合格红在`.artifacts/notice-closeout-20261206/sharing-capacity-ui-review/qualified-old-app-v3-red.log`：10例2PASS/8FAIL、零取消/跳过，19.8秒。纯聊天满额真实发送并收到FixtureModel正式回答、旧10总限额提示两个控制例通过；其他8例准确为旧DOM缺失或总32/远窗10仍共用旧总10文案。8个失败不是8个独立缺陷，不夸大问题数量。

同目录v1/v2记录原样保留：v1实际send因受控Native缺currentSource ready回执而准备被拒，v2改了ready后仍用无效control phase=none；这些是fixture资格问题，不算产品红。v3复用既有window-conversation-app的合法currentSource ready及active assistant控制回执，发送控制例已绿。测试源哈希为 `DE5BD18458567B3B4444B9A53EE6D9518175C8375C59D1CC606D9F6111D44477`。

固定10组覆盖：

1. 旧10满额/新32满额当前未共享：短行可见、实际管理click打开完整列表、当前不可加而旧成员可取消、草稿与原成员均保留、零自动sharing调用。
2. 满额普通自然输入从真实textarea/send进入官方Host并完成。
3. 管理中显式取消旧页只腾位，不自动补当前；关闭picker不把焦点还给隐藏manage，随后通过原checkbox显式添加当前并保留已取消旧页。
4. 总限额提示分别使用旧10、新32。
5. linked实际勾选10个remote，第11禁选；专用提示正确，返回quick后本地添加仍可用。
6. 不可读当前页仍有成员反馈，不预读/授权。
7. 未满、当前已共享、无当前三种状态不留旧提示。
8. Native所选聊天A→其他聊天→A时，提示与草稿各自恢复，不跨聊天残留。

这些是10组的并行主题归纳，不追加测试范围。正式源构建由根代理执行后应直接跑此文件及必要既有相关组合；不重跑未变Native大组。真实侧栏沿现Native060版本补满额新增、提示、原checkbox显式腾位/添加、发送和下一轮即可；JSDOM的管理真实click不能冒充物理浏览器手势，真实侧栏事实也不能拿来替代全部旧入口/冷恢复验收。

## 首次修复版四个失败的资格复核

根代理首轮正式23例19绿4红保留在`capacity-feedback-formal.log`。其中管理按钮点击后立即被document outside-click关闭，导致两例菜单hidden及显式取消例超时；此为新增入口消费者漏口，须将真实manage按钮加入既有outside-click例外，不能改测试跳过点击或直接操作隐藏DOM。根代理负责该产品修正。

第四个“Y里仍有A草稿”已独立定位为本审测试的启动资格不足，不是需要顺手修的产品草稿缺陷：

- 已亲读app.select，正常切换在任何await前同步设置editorSessionId、读取目标本地草稿并设置compactInput，之后才写messages.dataset.sessionId。因此不能不核调用条件就归因为“SID先变，草稿稍后清除”。
- 曾怀疑官方create复用blank；定向加other!=A前置后仍到原草稿断言，实际不同SID，已排除此假设。`cross-chat-qualification.log`保留，不把该猜测当根因。
- 本审setup只等Native Surface/current UI可用，没有沿既有window-conversation-app等待完整App就绪。实际定向日志显示旧等待点`newDisabled=true、draftState=loading`，仍处startup；此时输入触发initialInputEdited，后续Native选择仍以startup调用select，沿现有`startup && initialInputEdited`分支保留尚未归属完成的启动输入。测试却把它当已就绪A的草稿。
- 仅将共用setup加“新建按钮可用”的既有完整ready门，并保留不同SID前置；没有把失败断言改成等待期望空字符串。`cross-chat-qualified-ready.log`实际1/1通过：Y空字符串断言、提示隐藏、回A草稿恢复均原样成立。产品未改，未增新场景，也未以sleep掩盖失败。发送仍受既有initializing/persistentLoading门禁。

该修正已交根代理重新标准JS构建并重跑原23组合。原19/23及所有资格日志仍保留，不能在正式新结果未完成时称本阶段已全绿。

## 22/23后的焦点资格限定

outside-click修复后组合22绿1红，保留于`capacity-feedback-formal-final.log`。最后红是本审management例调用`page.closePicker()`后要求activeElement=add-pages，而实际body。该helper只是add-pages.click，不会替测试建立popup焦点；closePicker恢复规则本来就要求document有焦点且popup拥有activeElement。因此原断言缺少关键前置，不能据body结果直接称隐藏opener fallback坏了，也不能直接改成允许body。

只修同一例资格：记录原关闭点active/popupOwns，然后显式focus当前仍可用的popup checkbox，断言document.hasFocus、activeElement准确是该控件、popup确实包含焦点且无hidden祖先，再在该控件派发真正冒泡的Escape。原“菜单关闭、焦点准确回add-pages、没有hidden祖先”、后续显式添加和草稿断言完全保留，不新增场景。

`sharing-capacity-ui-review/popup-focus-qualified.log`对当前正式App SHA `13920D7E656BCE0B7D7216127E49F369E103D129F2CF32091EF33CEE31FE4113`实际1/1通过，诊断原关闭点明确`active=BODY,popupOwns=false`。这证明合格popup-owned Escape下现有fallback可用，不能把该局部绿泛化成所有焦点交互已验。根代理另发现renderSharedPage先hide再show提示会产生不必要DOM可见性切换，收紧为普通分支只写最终值合理；它和本次fallback测试资格应分别记录，不声称此日志已经证明了body产生的全部原因。

测试交回根代理再跑原23正式组合，不改权限/Native，不扩大焦点测试或再刷相同模型题。真实45的观察预算、46的无nonce JSON无效ACK分别保留未覆盖；亲读test main:4321–4342确认后者未调用ScenarioUserInput，不是产品unknown或CU断裂。为节省本阶段成本，建议新fresh运行减少非必要观察，而不新增测试驱动重试分支。

## 最终限定终签：23组与真实free47

结论：**本容量反馈小阶段可收口**。当前产品差异只在提示/文案/原管理入口及其outside-click和焦点消费者，没有新共享账本、授权、Native预算或自动恢复机制。首稿19/23、后续22/23和45/46原始失败全部保留，不追认为通过。本次终审只读源码、日志、报告与五张整窗，没有新跑测试/UI/模型/构建。

最终`capacity-feedback-formal-qualified.log`实际23/23，零失败/取消/跳过，34.2秒，含本审10组全部绿及原相关回归；标准JS构建记录为`capacity-feedback-build-complete.log`。已亲核源代码：manage加入原outside-click排除；普通renderSharedPage只写最终capacity显隐，不再无条件hide/show；hidden opener检查、总目录/remote提示独立、管理只进入原全列表均保持。

已亲看free47整浏览器34/37/38/39/41，并核`official-client-events.json`、原report和实际driver：

- 33个实际标签页、32个共享；第33当前页不共享，原32个没有被逐出。图34短行“共享已满，当前页未共享”和“管理共享”均可见，当前页身份仍在。
- 满额下真实textarea/send发送“先别管这些网页了，7乘8是多少？”，正式seq16 completed、回答56；没有因满额锁住聊天。第一轮Native前后均active=tab-33、enabled=false、共享tab-1至tab-32。
- 图37原资料列表显示“本轮最多使用32个网页”。Native实际复测走既有references入口与真实checkbox，不声称物理点击了新manage按钮；manage.click打开全列表仅由JSDOM真实DOM交互覆盖。
- 显式取消Tea/tab-1后，真实侧栏inspect记录31个共享，current仍unshared，输入仍“保留这句话”；driver检查Native enabled=false，没有旧creation自动补回。再通过原checkbox显式加入当前tab-33，回到32，tab-1仍未共享，草稿保留。图38/39与检查相符，图39提示已消失且草稿可见。
- 第二轮“先不看网页了，12加13是多少？”，正式seq26 completed、图41回答25。第二轮Native前后仍active=tab-33、enabled=true，共享恰为tab-2至tab-33，旧Tea未恢复。两轮没有tool call/result，不把本阶段纯聊天说成新的网页正文读取验收。

最终两轮Flash low配置、41整浏览器PNG和页面观察保留；本审仅亲看指定五张。原事件投影两轮均无actionNotice；图中无红字或结果未确认灰字。Native进程exit0、gTest1/1，cleanup空、凭据扫描零且临时凭据已删。14项运行文件before/after与现场逐项hash吻合。正式app bundle为 `95DA3FE3F7D4D0CDC221FA8A99DA933A3B1629E1B73C75A4EAFBFD971E077E36`，app.ts为 `155FEBF5412B0AE5388166ECE0A4B4763782ADD287EF8A0B6571EA96B3A738A1`。

本阶段没有构建Native；实际EXE仍是060011788Z的 `70BC6B629E61BB87FE9F5C8EED53A950612C8E987A7410575B9AB74CC1B69DBA`，canonical Broker仍 `07F3D486B890D6435BAEF205BEAF13ABA2ADE1215E5B4604015A05176A27DA84`，没有用放宽诊断观察/手势预算来过测，也未增加testIO重试分支。45的观察预算和46明确未派发IO失败不算产品故障，更不覆盖为PASS。

raw report保留businessAcceptance=false/REQUIRES_REVIEW，本文仅独立签短提示、动态限额、原管理入口、显式腾位/添加及下一轮这条链。Native极端报文、完整创建入口/冷恢复、MD勾选材料、来源图标/其余灰字、广回归清理与最后三遍全模块验收仍不据此通过。按用户收口要求，本项不继续扩场景。

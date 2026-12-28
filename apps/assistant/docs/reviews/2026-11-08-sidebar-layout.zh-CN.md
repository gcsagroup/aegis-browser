# 侧栏加宽与一体输入区

用户在2026-11-08恢复工作，提供Chrome宽侧栏和输入区截图，并确认已经关闭构建版。Root核对目标浏览器进程为0后修改，未终止用户程序。界面基准仍是浅色Gemini，深色保持同一结构；不加入尚未接通的语音、模型选择或技能入口。

## 本轮结果

- 原生助手的默认内容宽从360改为520 DIP，复用SidePanelEntry既有callback；旧Agent继续空callback。用户拖动宽度优先，窄窗口继续由Chromium布局限制。当前开发Profile没有保存的kAegisAgent宽度，因此不会以旧偏好盖掉新默认。
- 底部改为一体容器：上方共享数量摘要，点击展开已共享网页及逐项移除，下方＋、输入框、发送／停止。＋和@仍打开实际标签选择，长输入自动增高并有上限。
- 顶部显示当前聊天标题，历史选择收进“⋮”菜单；历史加载仍走原先的正式会话和原生新标签入口，不在UI中换绑网页。
- 消息节点、官方来源记录、发送范围、共享权限和停止链路沿用此前实现。浅／深色只更换颜色；长标题截断，标签列表可滚动，输入区与共享区分别分配高度。

## 调用链与边界

原生注册处只提供520 DIP的默认值。SidePanel优先读取`side_panel.id_to_width["kAegisAgent"]`，无偏好才使用该值并加边框；用户拖动保存、全局360 DIP最低值和窗口布局的上限全部保留。没有修改全局侧栏、Profile设置或窗口比例。旧／新助手目前共用entry ID，因此也共用已有宽度偏好，不自动清除。

界面只读取NativeSurfaceState与官方Client投影：共享摘要来自sharedTabs，移除仍调用原changeSharing且带sessionId／selectionKey。共享行缓存仅保存DOM、按tabId复用；切换会话关闭旧详情与菜单，并把仍由本视图拥有的焦点迁到可见入口。当前对话标题来自官方title或该会话首条用户问题的展示文本；未知页面等待归属时清理旧标题。

## 验证与独立审查

标准`pnpm test`完整 **94/94通过**，失败、跳过、取消均0。最终日志`.artifacts/reviews/assistant-tab-sessions-2026-11-07/app-layout-final.log`，回执`app-layout-final-result.json`。新增3个built UI＋TCP＋官方Host／Client＋合成Native回归覆盖：一体容器和共享移除不换绑；菜单键盘关闭、旧历史原生新标签；迟到移除不影响新聊天草稿。另在首例中检查详情控件聚焦时切会话，焦点回到可见共享入口。

独立审查找出隐藏详情／历史菜单焦点迁移，以及短窗口仅压缩外壳、内部输入行仍溢出的机制风险。Root统一关闭区域的焦点处理，将composer与共享区设为可缩的flex列、详情可滚、输入行不缩、textarea限20dvh；标签选择弹层改用视口高度上限，避免长footer把它推出顶部。另一审查者重新读取最终源码、实际94/94日志与dist，确认关键修正均进入产物、CSS／HTML与source相同；未操作真实浏览器。

`0347-aegis-assistant-panel-width.patch`已在独立GIT_INDEX_FILE中，固定Csrc HEAD叠加0343–0346后重放，并逐字核对目标overlay；证明`panel-width-patch-proof.json`。默认宽度callback独立源码审查通过，显式增加utility包含，没有新增BUILD依赖。

标准`assistant-dev.ps1`沿用前次已完成的GN图与固定HEAD/V8/参数，校验graph inputs未变后使用SkipGN，回执`.artifacts/build/assistant-dev-20261107T164609341Z/receipt.json`为built。4步CXX／DLL／EXE／导入重排完成，未清缓存或下载依赖。DLL SHA256 `77acb3681d3ffb9c61951be0059746ba8de9c2f82c7e1237b71d03dbbf824031`，`layout-build-execution.json`核对全部30条canonical与Csrc输入均匹配回执。

原生宽度提交`20dfc21`，前端提交`a8e8faf`，均在`codex/assistant-foundation`，未push。标准预览脚本已启动新版，实际启动进程16288；启动本身不证明新布局已经通过视觉验收。

## 用户窗口反馈与剩余项

本轮开始前，用户对上一功能版的三项窗口检查均反馈正常：顶部＋创建独立聊天；从A右键新开B继承聊天并保留A+B共享；切回A仍显示原聊天。Root核对该次stdio-v2启动、现有正式日志元信息，证据`user-g4-acceptance.json`；标签绑定行为依据用户实测，不冒称单靠日志证明。

新布局仍须用户确认实际宽度、一体输入区、共享展开、窄／短窗口、主题和键盘效果；JSDOM没有真实排版，不能证明像素与滚动通过。此阶段不做Markdown渲染、弹出窗口或完整工作区。公司Gemma误称当前页的语义问题、普通浏览器历史恢复与冷恢复缺口继续保持原结论，不能因这三项窗口反馈或94项通过自动转为全G4通过。

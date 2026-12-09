# 后台工作页抢前台：改前小阶段方案

## 已确认的调用链

用户正式日志session-04e18abe第三轮原话“给我看看？”：seq49 workspace.open后台创建，之后模型主动调用seq54 workspace.show，seq55 shown。Native不是在这个open里自行激活；“给我看看？”本身存在合理的展示解释，不能单凭该句判为既成缺陷。free58/60明确“后台打开，先放着”均保留用户原标签，用户自己点预览后才切页。

当前workspace工具说明只有“show才显式切过去展示”“后台创建不等于已展示”，没有告诉模型本界面会呈现工作页卡片，用户可以自己打开。这样容易把呈现结果误等同于立即切前台。Source角色导航说明确实有前台行为，但NativeClient.browserNavigationAvailable仅sourceBinding，不在conversation-view工作页角色冒充可用；此处不改Source导航合同。

Muse安装2.1.42的create_target把结构化background参数传入createTab，并非客户端无条件后台；它不能证明所有问法都只后台。其独立任务页、预览和用户观看入口可借鉴，但不据客户端推断服务端提示词。参考[Meta浏览器文档](https://www.meta.com/help/superintelligence/2124746764949121/)。

## 最小改法与事实归属

1. 沿既有Native workspacePreviewVersion握手新增可选Provider只读查询workspacePreviewAvailable(SID,RID)，只从当前确切binding/surface的现有能力得出，不新建状态，不授予读/输入权限，不新增Native协议。Host仅在工作页角色且此能力真实可用时，经官方runtime-context告知“当前会话界面支持工作页预览入口，用户可自行打开；不宣称卡片此刻已显示或授予读取”。旧Native或不提供此能力的fixture不宣称有卡片。
2. 收紧workspace工具description：open后台新建；read/navigate不额外切换当前标签，目标已被用户选中时其内容可见；show会立即改变用户当前标签，只有用户明确要求前台切换才使用。呈现查找结果/读取内容本身不要求show。实际目标、完整URL、unknown与权限边界不变；不按用户词句做意图分类，不移除show，不安排固定工具流程。
3. 浏览器Skill中前台激活的含糊“用户要查看指定标签”改为明确的前台切换意图；原始Source操作权限、foreground-required拒绝和重新观察流程保留。不新写一套Skill。

## 验证与门槛

先从固定当前版本留自然问法基线，优先复用原“给我看看？”场景与已存open/show日志；不是用字符串命中测试证明模型意图。改后保持相同Flash低思考与网站，使用实际输入框连续追问，记录模型实际工具、Native当前标签与整窗：明确后台、多种模糊“打开/看看/找找”、用户自己点预览、明确要求切前台都要覆盖。保持原页不被后台请求切走；明确前台请求仍能show，不因修复把能力禁掉。加手动切标签后继续的变体。

单元/正式Host只验证能力事实真假与持久化、show仍可调用、SID/RID/epoch边界不变，不能用模型夹具的固定工具结果冒充自然行为。标准JS构建即可；没有Native变更不重编Chromium。保留原失败与模型差异，若只剩个别模型选择不佳，不再新增关键词硬规则追求全题必过。

本小阶段不同时接favicon、队列展示或小选区，也不变更会话共享与原生授权。

基线free61真实6轮均完成，17文件不变、Native0/scan[]，首次bare open实际open+show让tab1→tab2；明确后台食品查询保tab1，明确切前台仍open+show到tab3，手动回原页后普通追问/数学不切页。用于行为与后续匹配对照，不按单词把历史行为全部判FAIL。

# Chromium 158 助手迁移候选

状态（12 月 9 日更新）：完成源码三方迁移、Chromium 主仓库 656 条补丁的完整严格重放和独立审查；依赖准备继续进行。尚未完成 Chromium 158 全量编译及真实窗口验收，不能发布或拿 155 运行结果替代。

固定输入为 Chromium 158.0.8127.89（`1de57fa19722fa6d6841d4f596c394d015580656`）。main 原有 638 条补丁保留；17 条助手引导补丁 0639–0655 的上下文按 158 适配后，在既有 638 条后的实际树严格重放，得到 `9365d2778e5dba0299b16c8702fe75e0eda53b54`。

现成完整构建入口只重放 series，不复制最终 overlay，因此不能仅迁移引导补丁。以旧 155＋17 对应文件为三方基线，将最终助手实现合到 158＋638＋17；再由真实 Git format-patch 导出 0656，将最终 Native 实现、测试和 GN 接线纳入既有唯一构建来源。179 个 overlay 文件与该最终补丁对应内容镜像一致；两处上游已删除的 GEIC/password-change 文件不复活，原 155 构建树不修改。

重要兼容点：

- 保留 158 ActorSurfaceHandle/ActorSurface、显式 ClickDispatcher.Start 与现有 headless 普通路径；助手仍由原 tab/Profile/文档/epoch/前台守卫决定范围，不把 tab 数值强转为 surface ID。
- 保留普通 split window.open、主分支网络重发保护和分区/PiP 检查。助手 owned POST 标志避开已占用的位，不向普通页面开放权限。
- 保留 158 MathML、通用 Anchor、summary/dialog 与密码遮蔽；proto MathData 继续使用字段 30，助手 heading 字段移到 31/32，实际 descriptor 字段号唯一。
- 合并设置处理器两侧的 Javascript 清理职责，避免同名函数重复；GN 使用实际叶 target，不恢复已删除的 UI monolith。模型、视觉设置仍接入原生命周期。
- 原生开发入口在同步前核对源码版本与本仓库 pin，不能仅通过指定旧 commit 把 158 overlay 写入现有 155 树。已实际验证默认旧树的 plan 被版本围栏拒绝。

隔离索引严格重放 0656 的结果为 `e093263c8a40dcbdfc6f891d470836184662385e`，与导出最终树完全一致。179 个已暂存 overlay 的 Git blob 与该树逐一相等，638 条原补丁与远程 main 内容逐一相同；656 条 Chromium 及 3 条 V8 活动补丁的现有格式门禁通过。此准备过程未使用 3-way 验证兜底或自动补取缺失对象；稀疏索引计算树使用 missing-ok，**不代表完整 canonical verify_tree 通过**。完整构建的源树一致性、磁盘、预算和测试门禁均保留。

Windows 既有完整构建入口增加两个已经存在的助手 Native target：纯 GoogleTest 页面文本测试使用原生 JSON，并复用仓库严格验证器；浏览器测试沿既有 test-launcher JSON，明确要求 10 项接管/结束/后台填写/新窗口归属正负用例，零自动重试，缺项或跳过均失败。已有 155 页面文本程序实际产出的 25 项原生 JSON 已被此验证器接受；这仅验证输出协议，不是 158 编译或语义验收。

本机证据在原工作区 `.artifacts/chromium158-integration-20261208/`，含严格补丁重放、各组独审、APC/proto descriptor、API 和 GN 归属审查、版本围栏负控、GoogleTest 协议实测。完整编排本地单测保留了 GBK 读取与工具注入空 Git 环境项造成的失败记录，不以修改断言或移除 Git 配置掩盖；受影响的定向用例另有独立结果，正式免费 Windows 前检仍须在本次提交上运行。

迁移后再跑真实设置模块的 JSDOM 生命周期补验，首先发现测试壳不认识新上游 settings-section/Router 及 loading shell。仅适配这项测试的精确外壳依赖和 AbortSignal 监听器观察方式，生产 TS/HTML/BUILD 未变，原初始化、轮询和卸载断言保留；增加 dirty 事件和 loading 释放断言。标准构建及迁移后设置/连接/导航的 57 项检查通过，0 跳过。此结果不代表真实 Polymer 或 Native 路由验收。

免费 Windows 运行 `48092032696` 的 54 项编排检查整体 OK（1 项平台不适用跳过），SDK 和双架构 C++ 工具链也通过；后续固定 Chromium 源码检出在 Google 上游返回 HTTP 502，完整前检失败原件保留，未修改断言绕过，另启动一次新的免费运行 `48093682127`。付费入口额外只保留同次构建的两个助手 Native 验证程序，供后续本机真实 Flash 回归，避免云端退出后丢失工具；不会上传 Profile、模型或 Key。

12 月 9 日在独立 D 盘源码根完整展开 158 候选，并运行仓库原样 `candidate.verify_tree`：从固定官方基线离线重放全部 656 条补丁，未使用 missing-ok、3-way 验证兜底、空白放宽或自动补取对象，结果精确等于 `e093263c8a40dcbdfc6f891d470836184662385e`。这是 Chromium 主仓库完整树校验，尚不证明 V8、递归依赖、hooks、编译或产品验收完成。

首次完整重放发现 Windows `core.autocrlf` 将原样导出的补丁改为 CRLF；补丁 blob 与内容本身未变。只给活动 desktop／V8 补丁的 Git 属性增加 `-text`，保留现有严格验证器。真实 Git 导出／检出回归先在两个位置复现失败，修后候选脚本 29 项测试通过。641 份现有补丁仅撤销逐字节可证的整文件 LF→CRLF 转换，659 份最终字节与 HEAD blob 完全一致；独立审查通过。首轮脚本测试因本机默认编码和宿主注入的空 Git 配置项出错，另留环境失败日志；在 UTF-8、仅对子进程清除无关配置注入的环境运行，未修改断言。

本地依赖复用只借用 155 的只读 Git 对象，各 158 工作目录、index、refs、配置和新对象均独立；145 个根 Git 依赖种子完成，旧依赖的 index／HEAD／配置哈希复核未变。随后仍运行官方 gclient 解析递归依赖和包。158 原样 Python spec 及 lock 的独立预检通过，未用旧源码的依赖清单替代。

继续按阶段实测空间，并使用现有本地构建入口准备工具链、GN 和编译。既有 CI 磁盘门禁保留；没有启动付费构建。免费前检、Python 预检和源码树相等均不代表 C++ 编译通过。原工作区、模型、配置、测试截图和日志保持；12 月 9 日证据位于原工作区 `.artifacts/build-reuse-audit-20261209/`。

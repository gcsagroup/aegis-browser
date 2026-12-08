# 阶段 1b.1：窗口选择与侧栏能力分离

结论：窗口 SID 归属、独立 Surface epoch 和 busy 回执闭环已完成限定实现、独立审查、标准构建、95 项协议/UI 组合、16 项 Native 回归。最新构建又完成实际侧栏六轮。真实关闭重开侧栏的完整 UI 补验、新标签创建归属及全目标三遍仍未关闭。

## 修改与责任

Native 已有 WindowContext 保存唯一所选 SID；每个 Surface 保留自己的 stamp、可见性与能力。关掉 Surface 不丢窗口选择，重开产生新 stamp。读取、导航请求、预览与状态的五处 SID 消费统一读 context，不能只有 state 正确、实际读仍看旧 Surface SID。

不同 SID 的 CAS 遇到有效 ViewOwner 租约时明确 busy；相同 SID 仍先验证 CAS，再幂等。结束租约的旧 RID tombstone 不形成永久忙碌。获准切换先同步提交 SID 与所有同窗 Surface 的新 stamp，再调用可能重入的退休/预览清理。旧 SourceOwner、pins 与 CU 权限不迁移。

协议审查额外发现 busy 不在 JS NativeChannel 固定错误白名单：一个合法拒绝帧会令整条 channel 关闭，原请求与其他 pending 返回 service-lost。修复只注册该已知错误，不泛化接受任意错误字符串。NativeClient 仅在 busy 且 delivery=refused 时保留旧请求；丢回执、坏回执或只是名为 busy 的取消仍退休旧租约。

原 1a 准备保护又暴露一个不同边界：Native view 已确认改变时，prepared 不能保护失效的整个旧 epoch。现在只有读到实际不同 SID/stamp、并核实 caller/Surface 仍有效后，复用已有精确 Surface+旧stamp 退休；不是任意 stale catch 都清理。四种并发赢家/取消回归仍保留。

## 差异证据

- 三个新增 Native 用例在旧实现实际 0/3：替换 Surface 不保留 SID、同窗新 Surface 无共同选择、已成功 ViewBind 时其他 Surface 的不同 SID CAS 未拒 busy。日志 `window-conversation-red.log`。构建前误启动的 0 匹配输出另存 `window-conversation-prebuild-no-tests.log`，不计为红测。
- wire/lease 初始两个日志受 fixture 将 busy 改写为 stale 影响，不算合格。修正测试编码后，`window-conversation-busy-wire-qualified-red.log` 精确复现 service-lost；仅补白名单时，`window-conversation-busy-lease-qualified-red.log` 精确复现旧请求被误取消。
- 独立组合曾 43/44，保留 `window-conversation-busy-independent-review-43of44.log`；旧 view 明确失效的清理修复后独立 48/48，日志 `window-conversation-busy-independent-review-final.log`，不把两次相加计数。
- 标准脚本 Native receipt：`.artifacts/build/assistant-dev-20261206T164306831Z/receipt.json`，built；`window-conversation-green.log` 为实际 16/16，包含原同窗/跨窗引用、旧权限与请求目的负例。
- 标准 JS 构建成功，相关 13 文件组合实际 **95/95**，无跳过/取消。`window-conversation-final-suite.log`。增加启动资格：Native 已选 A、物理当前 B 在 UI mount 前已存在；实际构建 UI 不选择 B，后续发送正确读取 A。没有重复改造已存在的 startup materialView guard。

前一构建 1a 有三项 AX ghost=1 退出失败且重跑仍失败；这次无 COM 相关修复却全部通过，只能说明间歇现象，不能称根因已修。原失败日志不删除，退出清理继续待核。

## 最新实际侧栏

`free-b-17` 固定上述 Native 和最新已构建运行时，再执行相同六轮：1 次显式 HTTP401、5 次真实 Flash low 完成；当前 GitHub/资料 Tea 分离、撤销/恢复、关 Tea 后新话题继续均通过。25 张整浏览器截图，正式事件、读工具、Native 身份和前台页断言保留；driver 自然 exit0，运行时前后哈希一致，临时凭据删除与扫描0。

路径 `.artifacts/user-acceptance-20261205/navigation/free-b-17/`，其中 report.json、local-reference-real.json、official-client-events.json、window-snapshots.json 与 browser-window-25.png。没有 CU/CDP 操作 Aegis；通过原生固定测试控制器调用实际侧栏输入/发送处理，官方 Client 仅观察。

此组是新构建下资料链路和连续轮次回归，不包含真实 UI 关闭重开侧栏，也没有在其中触发跨面板 busy；前者仍待补验，后者由合格真实 Native+framed 及适配器测试提供限定证据。没有把这组计为全目标最终三遍。

## 仍未处理

1b.2：创建瞬间归属、地址栏/右键/普通用户链接等各入口、首次空 view seed CAS、停止按页创建多余正式 SID。阶段2：显式新聊只种当前页、保留旧资料、历史/编辑、Native 恢复、以及多 Surface 共用 runner 的清理隔离。阶段3/4/5：目录与读取预算分离、原跨窗实测/图标/灰字、固定最新构建的三遍完整验收。

尤其现有 CloseSurface/hide 仍有 context 级 actions/permission 清理，此小阶段没有宣称所有多 Surface 控制均已隔离；当前选择不持久到 Broker Reset 或浏览器重启。

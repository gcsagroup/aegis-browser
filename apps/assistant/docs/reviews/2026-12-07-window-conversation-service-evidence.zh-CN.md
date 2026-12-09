# 窗口会话 Service 内部小步：验证证据

范围：已审初始化方案的内部来源/资料前置；**默认关闭，NativeClient 尚未传入新模式，Native 尚未宣告该能力**。没有完成正式 create→seed admission、UI fresh 按钮或普通新页一次性自动共享，不作为真实 Aegis/Flash 验收。

## 修改与责任

- Window Service 现代模式读取明确的 catalog conversationSessionId。空 view 等初始化器，不为每页 create；已有正式 A 经官方验证后，只为空 binding 的当前页补 A correlation，不自动共享。既有 B 不覆盖，且仍须正式 Host 验证。
- 验证失败 B 不进入 Registry 或 state.sessionId，避免 transport 把它加入正式 Host scope；已验证 A 和其他资料仍可用。B 的截图/来源 key 此时不可用，没有假装支持 orphan B 的完整操作。
- 共享目录从完整 Native metadata 投影，独立于 physical ensure 的旧 early-return。投影本身**不写 pins**、不新增 Native 读取权；真实文档与 grant 仍由既有 reference-scope/read 证明。
- 同步资料时先撤去已知删除，再验证新增 SID；新增失败不能留下删除项。未知撤销 ACK 保留用户本地拒绝，不能从旧 Native hint 加回。
- 此小步不改变旧模式默认行为，不改模型执行流程、工具次序、CU Actor 或权限体系。

## 实际红绿与反向验证

新增 `tests/window-conversation-service.test.ts`。这是受控 Bridge/Service 测试，无 Native/Host/模型调用。

| 证据 | 结果与资格 |
| --- | --- |
| window-conversation-service-qualified-red.log | 原实现6例中5失败/1通过：独立页、script、空view仍create；seed Y目录为空；missing B使state失败。源生效资格明确，不是导入/编译失败 |
| window-conversation-material-revoke-red.log | 新同步初版未清除旧 A 的 Registry共享；真实断言失败 |
| window-conversation-material-races-red.log | 两个审查负例实际失败：verify等待中Native撤销被旧pins恢复；A[B,C]→[C,D]且新增核验失败仍残留B |
| window-conversation-service-green.log | 修成只读投影和减少先行后，9/9通过 |
| window-service-mutation.json / mutant.log | 实际将 retained.length !== current.length 改为 ===，九例中6通过/3失败，指定第九例准确保留了不该残留B；随后源码逐字节恢复，SHA一致。不是只执行第九例 |

首次 seed 测试曾错误要求恢复 B 时没有任何幂等 bind，未触及真正的 Y 目录断言；该日志保留但不当作 seed 缺陷资格。之后改为“seed 前后 B binding 与 bind记录不变”，再跑 qualified-red，准确在 Y sharedTabs=[] 对比[B]失败。没有为通过测试放开 Source身份或权限。

## 标准构建与组合回归

- 标准 `node scripts/build.mjs` 实际退出0（含全 TypeScript 编译及既有打包流程）。日志 `window-service-standard-build.log`。
- 恢复后运行已构建的13份相关测试，**236/236，exit0**，无 skipped/cancelled；日志 `window-service-combination.log`。覆盖新9例、Native framed client、原生浏览器UI适配、会话视图/请求、提交、当前页、只读引用与绑定竞态、编辑重发。
- 组合中有受控官方 Host/Client、HTTP、已构建 UI；其 Native事实/模型仍是明确 fixture。不能把这一组称为真实浏览器/真实 Flash 或完整 UI 验收。

独立审查见 [Service审查](2026-12-07-window-conversation-service-review.zh-CN.md)，上层合同见 [初始化方案](2026-12-07-window-conversation-initialization-plan.zh-CN.md) 与 [方案审查](2026-12-07-window-conversation-initialization-review.zh-CN.md)。

## 接下来仍需完成

Native catalog/version/严格解析和分页一致性、现成队列内的首次恢复/官方命名create/seed、各入口统一使用现代模式、HTTP正式scope与坏B后的正常A发送、UI新聊天、quote A/B、新标签快照一次性消费与撤销。内部小步通过不能替这些实际入口收口。未触碰完整重启存储、目录上限或 Actor架构。

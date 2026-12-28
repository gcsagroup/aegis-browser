# 普通新标签共享消费：分层证据

范围：ADR-030 的普通创建意图消费，仍受现有10页上限约束。不把本阶段的多轮记录当成完整目标的三遍全模块验收。

## 实现与边界

创建快照改为 Native-only 的 context ID、SID、manual 水位三元组；context ID 复用已有随机窗口上下文代际。没有新增永久账本，也不改 opener/task 来源语义。catalog 只给同 context、明确用户创建、未消费且水位未过期的标签提供待消费 SID；内部水位不发给模型。

Node 核实正式会话后，经原 context/pins 提交 created 意图。Native 校验准确新增集合、同窗口和一次性事实，在完整提交点消费。旧文档由 Native 原 grant 保留，Node 只送新增成员的文档；不会因自动加页为另一个已导航网页续权。已经由其他路径共享的 no-op 只消费意图，不删后重加或更新授权代际。

手动共享水位与 created no-op 都通过无同步外调的 CatalogChanged 发布版本和通知，保证分页一致；正常 Changed 仍负责原有文档/Actor/capture 检查。discard 复制一次消费状态；detach 退休意图。空、未知、脚本、历史与其他窗口不补猜当前 SID。CU 权限及旧 RID 的冻结资料范围不增加。

## 已执行

| 层次 | 结果与实际证据 |
|---|---|
| JS 标准构建 | scripts/build.mjs 退出0，含类型检查，created-consumer-js-final-build.log |
| 服务源组合 | 15/15；服务+帧+旧窗口/quote源组合30/30，均是受控事实，不是浏览器验收 |
| 实际条件变异 | 删除 refresh 的消费调用，准确一例缺失C/D断言失败；源码字节哈希恢复一致，created-consumer-service-mutation.json |
| built Node 组合 | 13文件148/148，零失败、取消、跳过；created-consumer-node-proof.json |
| 原生标准构建 | 最终 receipt assistant-dev-20261207T030027525Z，built；仅补测试资格的前驱025159757Z也built |
| 原生正式回归 | 111/111，各一次、零重试、189秒、退出0；原105零删除，新6项；created-consumer-native-proof.json及formal-summary/log |

新增 Native 资格包括：接收者A冻结后选择Y、一次消费与取消后重放、创建元信息迟到前manual水位已提交、no-op不更新grant且discard不复活、manual no-op推进目录版本并拒旧分页、旧pins不能删除/错context不能消费。真实HTTP例验证旧A正文与授权代际在增加C时不变；A同URL换文档后，夹带A新doc的D创建提交被拒且D未消费，仅送D后旧 source grant 仍未续权。fresh v3 当前文档复核的合法路径没有被禁止。

## 真实侧栏

全部使用最新同一 Native 构建、真实挂载输入框/发送/Enter、官方 Client 与 Flash low；独立后台 Profile、完整浏览器窗口截图，无CU/CDP。原始失败不重写。

- free-b-34：6/7，32张整窗，Native退出0；已实证无手动勾选的新页自动共享、取消后切回不恢复、新Y只当前页与其新页、回历史A只保留A的资料。第7组脚本把真实异步 close-requested 当成同步 settled，未到历史Y检查；该项保留FAIL。
- free-b-35：Coffee→Tea的反向问法，7/7，35张整窗，四个真实回答、两个正式会话日志，Native退出0/gTest完整。关闭回执保留原 settled:false，只在实际目录已移除目标后检查历史Y，确认关闭页不复活。运行文件前后哈希相同，凭据扫描零命中，观察者清理无错误。
- free-b-36：两个正式轮均completed，43张整窗，Native退出0/gTest完整。首个真实provider POST在正式入场后被明确延迟，用户创建Tea且无需勾选即自动共享；同RID仍running，随后真实模型成功读取原Coffee正文。下一RID实际读取新Tea正文，最终仍停在用户的Tea页。前后运行文件哈希相同，凭据扫描零命中，观察者清理无错误。它不冒称当时Native提取已经在途；该边界仍由真实Native pending用例证明。

两组完成资格35/36均已由root检查末图，34原失败另存，三个记录合计110张整窗、10个真实回答，均为同固定构建。这里只关闭已列明的常规创建消费路径，不将不同窄测试拼成完整目标三遍。

独立审查已限定终签35/36，见同目录 created-tab-consumer-review。free36首轮seq39→40仍保留一次read_page protocol-error：提交的offset37357/section20引用在之前结构化结果中没有精确匹配，之后重新定位并成功读取。这里只确认恢复，既不报告零工具错误，也不将其未经验证地归因模型或产品。

测试手势另发现旧 new-tab 直接调用 AddAndReturnTabAt，缺真实用户命令的创建归属。现走真实 Chrome NewTab 命令后请求 typed 导航，ACK仍只证明创建/选中，另等实际文档及共享提交。free30的该单项不能视为已合格用户命令反例；消费者原来缺失的源码结论独立成立。

## 未关闭的整体要求

目录与读取预算分离、超10页、尚未接入快照的创建入口、冷恢复、跨窗口引用和来源/灰字，以及本轮验收发现的Markdown勾选状态丢失、电话/邮箱字段拒绝、部分综合退出问题均仍在原目标中。未启动普通预览、打包或push，不宣称整个助手已验收。

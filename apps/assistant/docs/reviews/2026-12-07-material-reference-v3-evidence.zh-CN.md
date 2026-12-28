# v3：新增资料不应误撤销原只读目标

限定范围：现代 conversation-reference 的原冻结资料。自动共享新标签、扩大共享目录、CU 权限和 A/B 选文接收者均未在本阶段完成。

## 根因与责任

旧 Native proof 把整个 SID grant 的 revision 写入每个目标；增加 B 后，原 A 文档未变，旧 expected 已先被拒。已开始提取的 A 也会在 pins 更新时因总 revision 改变被主动取消。Node 还有整 SID 的 sourceRevision 检查和 Registry 全组取消，不能只删一个判断。

真实 Native 另证实：同文档 A 撤销再共享，旧 tab stamp 不变。仅换当前 proof、忽略总 revision 会混淆撤销与纯增长。

Native 现在在已有 Grant 的当前成员上记录授权代际，所有构造/删除入口统一维护；同 SID 连续保留 A 时继承，撤销重加/新 SID/淘汰重建新建。reference stamp 组合文档 stamp 与该代际。只读查询不创建身份，旧 read-linked/Source/CU 仍用原 stamp。

Node 只对精确 v3 沿原冻结集合取得局部 proof，不扩大目标、不覆盖绑定。当前 sharing 成员附本地 symbol，可在 Native ACK 前检测本地撤销/重加。显式 reference capture 只因目标变化取消；旧整组读取保留严格行为。预算按原 RID 的冻结 10 个目标，无关新增不会变为第 11 个。

## 已执行

| 层次 | 实际结果 | 证据 |
|---|---|---|
| 初次真实 Native 矩阵 | 2 FAIL / 1 PASS，各一次、零重试，区分首拒绝与待决取消 | material-read-scope-red-* |
| 收紧后的 Native 合同红 | 旧 revision 必拒/fresh 原 lease 可读基线 PASS；授权 ABA 新代际、pending 纯增加两项准确 FAIL | material-v3-contract-red-* |
| Native 初版针对性 | 7/7，各一次 | material-v3-native-first-* |
| Native 变异 | 去掉授权代际后缀，精确 ABA 单例断言失败；非 CRASH、非零匹配 | material-v3-native-mutation* |
| Native 正式恢复 | 105/105，各一次、零重试、196 秒、退出 0；旧 98 零删除，新 7 | material-v3-native-final-* |
| Node 增长反例 | 原 A 先可读，手动加 B 后同 RID 再读失败 stale-document | material-v3-node-growth-red.log |
| Node 受控边界 | 28/28，包括两层独立 ABA、ACK 前取消、并发迟到、冻结 10、下一轮恢复 | material-v3-node-boundaries.log |
| Node 条件变异 | 删除原 composite 对比，独立 Native-coalesced 用例准确 Missing expected rejection，源字节恢复 | material-v3-node-mutation.* |
| 标准 JS 构建及 built 组合 | 构建退出 0；16 文件 266/266，零失败/取消/跳过，167.4 秒 | material-v3-node-restored-build.log、final-combination.log、final-proof.json |

“旧 expected 应直接继续成功”是初次诊断的过强候选合同，原红原样保留。最终正确基线仍拒旧 revision，以 fresh proof 核验原目标；该基线修前已能通过，未将它冒称为修复绿。

Node 单条件变异的父 shell 沿用预期红的 LASTEXITCODE=1，JSON 明确记录 qualified=true/sourceRestored=true；不称该 shell 退出 0。最初 strip-only loader、测试空 Grant 缺新增字段造成的 TS2345 均单留失败记录，不算产品红或构建通过。

## 固定身份

- Native restore receipt：assistant-dev-20261207T011649183Z，前驱为实际 mutant 011234989Z。
- Broker 源 SHA256：45B90F2B332998E0FFD25C6977ACC0322CD734AED695F047ED36562BCABF4BC5。
- 测试 EXE SHA256：AFBDE5ECB8072D4AD3D4C3AC7FECDE9DF930E5C89CDCA3DD362B5CFD3C833E4C。
- Node 正式构建和实际源/dist 哈希见 material-v3-node-final-proof.json。

独立审查已亲核 Native 源、构建同步副本、EXE、恢复前驱、105 差集、Node 源边界、28 受控例、变异恢复、正式 built 266 组合与真实 Flash 两组四轮，限定阶段末签通过。审查见 material-growth-read-scope-review。

## 保守边界与真实补验

未知回执后投影被保守清空再恢复，可以使旧 RID 的原读取失效。测试通过真正切到 A 触发 M1 重复返回 false、随后 catalog 超时，核实旧 RID 拒绝、下一 RID 正常读 A，未恢复撤销 C。不为避免这次保守失效另造权限绕过。

proof 查询与真实 read 入场之间若再变化，Native 仍可明确拒收；不重放未知动作，也不承诺每个竞争窗口都没有瞬时拒绝。已取消操作不会复活。

真实补验使用实际挂载侧栏的输入框/发送/Enter、固定 Native 用户手势、官方日志和整窗截图，真实 Flash LOW。为隔离时序，明确延迟首个真实 provider POST，待用户新增并共享 B 后转发，不改模型正文或工具次序。它证明同 RID 新增后继续读取，不冒称 Native 提取当时已经在途；后者由真实 Native pending 用例证明。

free-b-27 一轮实际完成并有多次成功的 A 正文读取，但 test runner 错从 sharedTabs 行顶层取 documentId，严格结果比对失败。真实身份在行的 document/captureDocument 内；原记录保持 FAILED_OR_INCOMPLETE，不能追认全例通过。改为统一 documentIdentity 并核五项文档身份，随后使用新目录重跑，不放宽正文、文档或成功回执断言。后续结果如下。

全部诊断位于 `.artifacts/notice-closeout-20261206/`；真实证据位于 `.artifacts/user-acceptance-20261205/navigation/free-b-*`。原目标的三遍完整真实组合验收仍未完成。

### 真实修复资格补齐

- free-b-28：两正式 Flash LOW 轮（user8/end42、user48/end76）均 completed，旧 RID 实际新增 B 后多次读取原 A 的非空正文，下一 RID 读取新 B；33 整窗截图。
- free-b-29：Coffee→Tea 反向和两句新自然问法，两正式轮（user8/end71、user77/end121）均 completed，同样严格核 source/document/url、非空正文和有序回执；45 整窗截图。
- 两次 Native 退出均 0，官方观察者清理无错误，实际 runtime 六文件前后哈希一致，凭据扫描均零命中。两轮每次都在新 B 标签结束；未据此宣称每一瞬间绝无切换。
- root 已看 free28 图5/33、free29 图45；与日志共同确认实际侧栏、当前页和资料集合。两次网站自然出现捐赠横幅，未做网站特例。

真实28的 find 参数错误、真实29的模型拼接 ref 索引错误均保留：29错误 ref 未在任何前序成功结果中完整出现，随后实际重新定位得到正确索引并成功读取。两者都未造成共享 stale、前端残留红字或下一轮卡死，不写成“零工具错误”，不为模型参数改产品规则。

这四轮属于本阶段的实际资格，仍不等于原完整目标的三遍全模块验收。独立末签已亲看两组整窗图5与末图，并核正式日志、266/105和当前哈希；不继续扩本小阶段。下一阶段回到普通新标签的创建快照、一次共享消费与取消不恢复。

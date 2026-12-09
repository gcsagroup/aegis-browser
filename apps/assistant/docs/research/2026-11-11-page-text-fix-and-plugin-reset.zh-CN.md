# 网页查读修复与社区插件选型复核

## 范围与判断

用户已反复要求优先检查 DSH 现有机制与社区插件。此前已研究官方 Web 提供方及 AnySearch，但没有查全知识库、分块检索与锚点续读插件，就投入了多轮自研试验；选型顺序不充分。本阶段停止扩大自研检索方案，先收尾两个可独立复现的工具缺陷。A～F 试验仍不进入默认产品。

不能从“存在 RAG 插件”直接推导“插件已解决当前网页主动补读”。后续需先验证适配成本及同题效果，再决定复用范围；无需据此重写已工作的 DSH Host/Client、授权与正式历史底座。

## 确定性修复合同

- 浏览器接收同一已授权文档的查询。`find` 仅在匹配时折叠连续 Unicode 空白并忽略 ASCII 大小写；输出仍是原始 UTF-8 字节位置。没有折叠零宽字符、组合字符或 Unicode 大小写。
- 真正属于同一 APC heading 节点的连续文本叶子合成一个标题范围。独立标题或正文不能跨界匹配为标题。内容版本绑定实际文本、截断状态与标题范围。
- `read` 保持原正文、偏移和分页，非零起点可附同一版本最多 1024 字节的附近前文 `contextBefore`。该字段不宣称章节归属或章节完整，也不增加第二次原生读取。
- Host 验证前文 UTF-8、大小与邻接范围，交由原有 DSH 正式工具结果持久化；没有新增准备模型、重试、缓存库或事件类型。
- 旧 Native 缺少前文字段仍可解析；新的空白匹配说明只对配套新 Native 成立，不能把解析兼容等同语义升级。

## 社区候选

本表是源码/项目说明核对，**未证明整包与 Aegis 兼容或提高模型成绩**。没有向产品安装插件或修改依赖锁。

| 候选 | 实际用途 | 与当前问题的关系 |
| --- | --- | --- |
| [dsh-knowledge](https://github.com/Soren-ABT/dsh-knowledge/tree/ed28b36d05852b5ab3d2511e758c95f711c9c98a)，源码 package 为 0.5.3 | 导入文件、网页和文本；关键词/向量检索；`knowledge_search` 与 `knowledge_get_document`；有序前后文窗口 | 最值得优先对照。`context.ts` 按 baseId/docId/processingRevision 隔离，再按同标题、相邻索引、预算组成前文/锚点/后文；支持锚点续读。工具插件使用 DSH `defineTool`。 |
| [dsh-knowledge-base](https://github.com/htcqp802/dsh-knowledge-base)，源码 package 为 0.1.5 | 文档导入、标题/段落分块、SQLite FTS5/BM25、`kb_query` 等工具 | 可对照较轻的关键词检索路径；不能仅凭 README 视为实时当前网页读取器。 |
| [DSH-RAG](https://github.com/imkelt/DSH-RAG)，源码 package 为 0.1.2 | 显式 `/rag` 检索授权本地知识库，普通聊天不触发 | 隔离普通聊天的做法值得借鉴。项目验证版本及 peer 为 DSH 0.1.1-rc.2，与本项目 0.2.2-rc.1 不同，需先做兼容检查。 |

`dsh-knowledge` 源码还确认：自动检索默认开启，通过 `agent/pre-step` 把背景加入当前消息批次。它不是纯粹增加两个工具。默认自动检索的来源约束、正式持久化、取消与普通聊天干扰，均应独立验证；不能直接接入后宣称无副作用。其上下文 token 估算为 CJK/其他字符比例，不能替代本项目最终完整请求的精确计数。

本次固定提交下载的少量源码仅存于 `.artifacts/research/dsh-evidence-plugins-20261111/knowledge/`，未执行第三方插件。该项目声明 AGPL-3.0，另外两项声明 MIT；本阶段没有复制其实现到产品。

## 验证与对抗审查

标准助手构建已通过。网页来源、读取、正式工具结果、冷 Host/Client 恢复及 Token 预算针对性测试 43/43 通过；原始输出位于 `.artifacts/reviews/assistant-page-text-fix-20261111/host-tests.log`。

新回归验证前文进入后续模型请求和冷恢复，且共享长网页下连续三轮普通请求仍为零补读、每轮一次模型请求。这是受控模型的链路验证，不是真实模型聊天质量结论。

独立审查读取实际 diff，未发现阻断缺陷。要求保留新 C++ 二进制与 4MiB 扫描记录，不能将静态 DOM 节点或手工 APC 构造当作真实窗口验收。

原生构建沿用 `assistant-dev.ps1 -Action build -SkipGN -NativeScope all -VerificationTargets assistant_page_text_tests`，保留既有源码和缓存。产品 `chrome` 编译通过。首次测试编译由 Chromium unsafe-buffer 检查拒绝新测试中的 C 数组下标，改用 vector 后测试目标编译通过，9/9 原生回归通过。最终回执 `.artifacts/build/assistant-dev-20261111T015646791Z/receipt.json`。

同一批冻结公开 DOM 文本节点通过新旧 C++ 二进制对照：WCAG 两条编号加完整标题的字面查询分别从 0 命中变为 2、3 命中；RFC 408/409/503 在标题位置读取时，前文分别保留 `15.5.9.`、`15.5.10.`、`15.6.4.`。静态节点夹具不等于真实 APC heading owner，真实同标题多叶子的分组由新 C++ 构造测试单独覆盖。Wikipedia 原有查询仍为 3 命中。原始记录为 `.artifacts/reviews/assistant-page-text-fix-20261111/{before,after}.json`，均含二进制哈希。

4MiB 扫描边界正确返回 `scanTruncated:true`。单次外部进程端到端观察约 370ms → 384ms，包含启动、JSON 和 IPC，不是微基准或性能保证；额外归一化及原始字节映射最多约 20MiB 临时内存，只在 find 中创建。没有新增后台扫描。

真实 PiAI + DSH Host/Client + 新原生算法的本地受控 SSE 诊断 4/4 通过，覆盖分片工具调用往返、普通终态、长度中断和仅 reasoning 停止。该诊断使用固定 tokenizer 计数，只检查协议链路。token-budget 回归也使用受控计数，验证最终 payload 送计数的一致性、预算边界、取消和失败关闭，不证明实际 tokenizer 的计数准确性。原始输出为 `wire-replay.log`。

本阶段没有新增真实模型质量或真实 Chromium 窗口/APC验收，不把以上通过项写成“主动补读已稳定”。没有安装社区插件，没有修改默认检索策略，也没有自动重启用户浏览器。

## 下一阶段顺序

1. 固定候选版本、验证本项目实际 DSH 依赖兼容性，再做隔离加载；不直接替换默认 bundle。
2. 同一批公开网页，对照现有工具与候选的分块检索/锚点续读，分别记录实际获取范围、引用定位、模型是否主动读取。
3. 保留普通聊天、共享长网页普通聊天、短页直答、限定来源、撤销与页面更新的对照。准确率优先可以付出适度延迟，不能把无关资料注入算成改进。
4. 先按结果选可复用模块；只有证实缺少的部分才补产品适配，不继续叠加选择器、提示词或工具别名。

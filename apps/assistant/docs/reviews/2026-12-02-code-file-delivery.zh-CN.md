# 2026-12-02：首批代码文件交付

## 当前结论

用户授权“试试吧”后，已补`py / ts / js / tsx / jsx / css / sql / yaml / yml`九种代码文本的生成、上传、原文预览和后续读取。标准构建、定向22/22、相邻141/141通过；真实Aegis的七步多轮文件链及独立效果复核通过，未发现本阶段新增产品阻断。不代表整个Agent已验收通过。

本轮生产改动仅三个文件，无新依赖、Shell、代码执行环境或文件主库。ZIP不在本阶段；原件是否可下载与代码是否满足业务要求分别判断。

## 实现与职责

| 文件 | 职责与变化 |
|---|---|
| `src/files/formats.ts` | 一个精确代码类型集合统一加入格式识别、选择器accept、文本预览及MIME；yaml/yml保留各自后缀身份 |
| `src/files/worker.ts` | 新九类只走既有有界文本解码和UTF-8编码；不交给OfficeParser，不改JSON、CSV、MD、HTML、Office原规则 |
| `src/host/file-tools.ts` | 复用现有`create_file`和`read_document`，说明支持格式与源码正文合同；正式保存、FileRef、历史和下载仍沿原DSH链 |

模型决定是否生成或修订；工具保存实际字节并返回正式文件引用；界面据该引用提供下载，读取服务检查所属会话及原件完整性。没有按用户关键词强制工具顺序。代码作为纯文本显示，不注入JS/CSS/JSX，不自动运行。源码预览是解码后原文；UTF-8生成和原件下载另核原字节，不能混称所有编码的原字节预览。

复用依据：[DSH官方附件合同](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/subsystems/attachment.md)及本机锁定rc.1实际导出。网上master只作机制参考，未升级SDK或修改安装物。产品仍负责已有资源限制和会话访问范围。

## 已执行验证

| 层次 | 实际结果 |
|---|---|
| 标准构建 | `node scripts/build.mjs`，v2 exit0。首轮boolean helper未收窄OfficeParser参数，TS2322真实失败；改为精确类型谓词后通过，未用类型cast绕过 |
| 定向自动 | 22/22，0失败/取消/跳过，约28.6秒。九类代表源码的UTF-8字节、CRLF/缩进/中文/emoji、parse/source往返、NUL/超限/取消、JSON负门、inert预览及真实Host/Client交付 |
| 相邻自动 | 141/141，0失败/取消/跳过，约211.3秒。定向已在其中，不相加成163项；保留旧格式、文件、图像、草稿、编辑、停止、Markdown回归 |
| 正式文件链 | 九类逐个由真实Host工具生成，meta/文件名/原SHA/MIME/下载字节与后读进入下一正式模型输入吻合。重新打开view后卡片恢复；异view及错误名拒绝。PY/TSX/YAML/YML经picker/drop上传、正式读取和原文查看 |
| 断言有效性 | 独审只在隔离副本删除代码生成分支，同一py保真用例红；恢复原字节后绿。三次退出码0/1/0，未运行生成的代码，未改冻结版 |
| 独立实现审查 | 对照实际差分和以上日志，无生产阻断。不是整个Agent或真人体验验收 |

## 真实Aegis首轮的归因

`code-native-01`首问“写个Python脚本，把CSV里的空行去掉，给我.py文件”，模型自行生成三份同名修订，均有成功正式结果及不同CAS身份，最终明确让用户下载末份。之后还实际读回末份。控制器错误要求“只能生成一次”，在点击下载之前因`3 !== 1`退出；后续0文件下载的断言又覆盖了状态名称。原始error、日志、CAS及自然exit0均保留。

独审核实三份CAS均等于各次工具参数正文的UTF-8，归为测试前提错误；这既不证明下载失败，也不证明下载通过。后续控制器保留多版本原件及最后正式答复；多版本的文件选择交由用户视角的人工核对，不在产品加关键词逻辑，不宣称模型精确指定了附件身份。末版额外自加的`--in-place`路径存在静态业务疑点，归模型代码语义质量，不因此修改文件字节链或宣称脚本功能全通过。

`code-native-02`只有一份正式py，测试在扫描下载目录时过早选择了同字节的非最终路径，再因后缀断言退出。实际History目标名是正确`.py`，状态为未完成、interrupt41；本机Chromium头文件确认41是USER_SHUTDOWN，不能据此归为MIME改错后缀。02未记录当时的具体临时名，不虚构该值。03将后缀条件放在候选筛选之前，继续等待真实最终文件；20秒界限、CAS校验及退出后History COMPLETE全部保留。

## 真实Aegis最终验证

`code-native-03`使用上述同一431项冻结运行版，真实Native侧栏、临时Profile、Ollama Flash显式low和Key2。七次有意用户动作是六次prompt加一次edit，共13个主响应流；标题/探针另外计，不将用户动作数冒充总API请求数。

| 用户操作 | 实际结果 |
|---|---|
| “写个Python脚本，把CSV里的空行去掉，给我.py文件” | 正式生成并真实点击下载`clean_csv_blank_lines.py`，5245字节 |
| 下载首版后真实拖回；“再加一个--dry-run，只统计，不写输出，给我新版.py文件” | 重传正式FileBlock的SHA/name/bytes等于首版；新版不同引用，6682字节，Chrome保存为`clean_csv_blank_lines (1).py`，首版保留 |
| “再给我TypeScript版本的文件” | 两份同名TS正式修订，root对照源码和末正式答复后自主选择seq53；实际下载`clean-csv-blank-lines.ts`，11173字节 |
| 上传`界面片段.TSX`；“这个文件里的按钮显示什么？” | 真正读取该文件并进入下次正式请求，正确回答“你好，”加name；点击文件预览保留完整源码和emoji，不渲染活动HTML，也不调用额外模型 |
| “11加8多少？” | 19，零工具，不续做文件任务 |
| 重新编辑TSX原问题为“这份源码里title是什么？” | 正式创建子会话，保留相同FileBlock，parent/child/message/action身份准确，父日志前缀不变；子不继承父后来的19；读源码后回答蓝鲸😀 |
| “8加7多少？” | 15，零工具，无未捕获侧栏异常 |

三份物理下载均由退出后的只读SQLite核实History state=COMPLETE、interrupt0、有效end_time和准确GUID，再与正式CAS、原工具content的UTF-8逐字节比对；不是靠文件存在或“已发起下载”文案判成功。03另实际观察到`.tmp → .crdownload → 最终.py/.ts`的目录名称过程，证实应等待最终路径。Native自然exit0、无强杀，原生收据及冻结运行版前后不变，零观察器错误。

TS多版本是**用户自主选择**，模型最后仅给出文件名，没有明说最后一份或指定SHA。`selection-reviewed-3.json`记录`modelExplicitSelection:false`和`selectionBasis:user_reviewed_candidates`；旧控制器的`explicit_final_last_version`枚举及`finalSelection`字符串是遗留标签，不能拿来作模型精确选择证据。root及独审均已静态读两份源码、核实所选seq53及实际下载身份，没有把选择信息发给模型。

Python只做AST解析，没有执行；静态可见主路径按CSV记录判空，新版dry-run跳过写入。TS未安装外部依赖、未编译或运行，不据文件交付成功宣称所有脚本业务、编码、CSV边界或异常路径正确。真实Native覆盖py/ts/tsx，其他新增类型主要由受控Host/Client与源码编解码验证覆盖。root已目视源码预览、编辑回答，并复核实际下载；独审再核物理父子JSONL、准确读取结果节点、六张PNG及原件，未发现新增产品阻断。

## 身份与工件

- 冻结运行版：`.artifacts/code-text-formats-20261202/runtime-v2`，431项，`inputs-v2.json` SHA `c385f9642e94cadb091c53dc200177b0a5dcac7a32e7c6de2ee8324f4ee69e50`。
- 旧失败冻结版和`build.log`保留；v2为`build-v2.log`、`targeted-v2.log`、`green-adjacent-v2.log`，不混用源码身份。
- 独审：同目录`preimplementation-review-b.md`、`implementation-review-b.md/json`、`review-code-mutation-b-v1/`、`native-controller-review-a.md`、`native01-selection-review-a.md/json`、`native-controller-v2-review-a.md`、`native02-download-observer-review-a.md`和`effects-review-a.md/json`。
- 真实工件：`code-native-03/report.json`、journals、下载原件及PNG；控制器和后验脚本另存，01/02失败原件保留，不覆盖历史。最终效果独审另外重跑的只是退出后只读验证，没有额外模型或Native运行。
- Native沿用既有已编译收据和专用临时Profile，只有Ollama `deepseek-v4.1-flash:1017`、显式low、Key2；不使用个人DeepSeek密钥或Kimi。标题/探针与主响应分开计。

Host冷恢复、物理Explorer拖动、全部取消/故障组合和代码运行正确性不因本组通过而宣称完成。本轮未commit、push或打包，没有启动常驻预览；只有源码与上列已审冻结版包含新增格式。

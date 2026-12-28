# Markdown读取完整性修复

确认链：官方 read_document 对当前会话授权附件调用 fileCodec(parse)，worker 对 md 已做统一编码/NUL检查，却继续走 OfficeParser 的纯文字转换，导致原 Markdown 的勾选标记、链接目标及代码语法丢失；预览的 source 分支本来保留原文。这是材料内容损失，不是 CU 或模型能力问题。

最小方案：只把 md 纳入 worker 已有 txt/json/代码文本的读取分支。保留解码后的完整原文和正文区间；read/find/outline 继续使用同一 parsed.text 的字符位置，不造勾选正则、章节解析器或依赖适配层。HTML/CSV/Office解析、Markdown生成与UI预览不动。

输入仍是本会话附件字节，不接受任意本机路径。20MiB、2M字符、2处理槽、45秒、取消终止worker、禁止联网和NUL拒绝维持。文件原文属于材料，不提升成系统或用户命令。现有短命解析缓存随新Host重建；真实补验使用新Host/新上传，不热替换正在运行的缓存。

验证：同一正式旧dist先取得原文不相等的红例；修复后标准构建、原文/编码/预算/取消回归和官方文件工具链相关组合；真实Aegis侧栏上传Markdown，使用自然问题询问完成/未完成任务，检查官方read_document原文回执、回答、后续聊天与整窗截图。独立审查后只签此项，不重编Native或扩功能。

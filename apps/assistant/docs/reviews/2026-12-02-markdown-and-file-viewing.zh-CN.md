# 2026-12-02：Markdown与文件查看收口

## 结论

本阶段已完成Markdown排版与原文切换，并将不能正确展示原文件的格式改为明确提示和保存原件入口。已完成标准构建、定向9/9、相邻119/119，以及真实Aegis中Ollama Flash低思考的六步附件/编辑续聊链；实际效果独审未发现新增阻断。这些结果只覆盖本阶段，不代表整个Agent已经验收通过。

PDF原件尚未接入浏览器阅读器，Office原排版查看未实现；代码文件扩展与ZIP只有调研方案，尚未实施。

## 改动与依据

| 部分 | 当前行为与责任 |
|---|---|
| 气泡文件 | 沿用上一阶段的文件图标和文件名；点击查看，保存原件位于查看窗口。生成交付卡仍提供原下载入口 |
| Markdown | 复用聊天既有安全Markdown渲染器，默认排版，可切原文再切回；不清除渲染缓存关联的DOM，避免切回空白 |
| 文本原文 | TXT/MD/CSV/JSON在已有Worker中按原字节解码；原文不经过Office文字提取，保留Markdown符号和代码缩进 |
| 长文 | 复用原100000字符和节点预算；超出排版能力时明确转原文分页，不切碎Markdown逐段渲染。分页不拆Unicode代理对 |
| 不支持格式 | PDF、Office、HTML不显示二进制或把提取文字冒充原版。前端直接提示，后端在确认正式文件归属后拒绝preview；保存原件及原有模型解析独立保留 |
| 授权与保存 | 继续使用当前SID、附件身份、文件名的正式会话材料授权；原文件保存沿既有字节/SHA校验和下载链，不新建文件库 |

没有放开CSP、iframe、原生弹窗或file/blob链接；没有改模型、网页工具策略或安装后的DSH。原文解码仍受既有20MiB、45秒、384MiB、两槽和200万字符限制。GB18030是保留的兼容分支，不宣称任意编码都能正确识别。

## 实际验证

| 层次 | 已执行与限制 |
|---|---|
| 标准构建 | 冻结运行版执行`node scripts/build.mjs`，exit0；复用原生二进制，未重编浏览器 |
| 定向自动验证 | 9/9，0失败/取消/跳过；Markdown语法、原文往返、长文、受支持文本源读取和不支持格式边界 |
| 相邻自动验证 | 12个测试文件119/119，0失败/取消/跳过，约78.34秒；文件、拖放、图片、草稿、编辑、Markdown和编码。9项是其定向子集，不叠加为128项 |
| 正式Host/Client/HTTP | MD上传、预览、原文相等、切回排版及零额外模型调用；Office preview 415、受支持TXT损坏CAS 422、异会话及错误名拒绝。原Office生成、解析及下载字节检查保留 |
| 真实Aegis | 六步用户操作：图文问答→算术→编辑原混合附件问题→算术→上传MD/XLSX问答→算术。真实侧栏鼠标打开MD、切原文、切回排版，再查看XLSX不支持提示 |
| 真实模型 | `deepseek-v4.1-flash:1017`、Ollama、显式low、Key2。六步是五次prompt加一次edit，共九个主响应流；标题/探针另计，不称只有六次API |
| 输出与正式输入 | 原图四蓝块、TXT金额3820和负责人林舟、25、编辑后林舟、15均正确；新增MD茶3/蓝鲸/代码与XLSX咖啡2正确，19零工具。新文件读取结果均进入下一正式模型请求，原编辑父子边界保留 |
| 清理与身份 | Native自然exit0、未强杀，零未捕获侧栏异常/观察器错误，运行版及430项冻结输入前后相等 |

本次Native的Office提示在前端短路，未请求XLSX preview；415证据来自受控HTTP验证。Native MD样本未含恶意HTML，其零script节点不冒称真实恶意文件测试；显式script及外图不执行的证据来自含这些输入的受控组件/Host–Client用例。Native没有点击保存原件，原下载验证来自受控真实HTTP/UI链。

独审另核实正式日志与物理JSONL相同、MD fixture/正式引用/CAS相同、源码和实际原文断言一致；没有另行抓取preview原始HTTP响应体，不把它冒称网络抓包。

## PDF暂缓的具体原因

浏览器已有PDF组件不等于助手页面可以直接嵌入：当前原生`AssistantPagePolicy`只允许精确根文档的主框架GET，侧栏又有禁止frame/object等策略，普通blob/iframe方案不能直接复用。不能为文件查看而放开整个助手沙箱或泛化open-link。

后续若实施，应走独立的受授权PDF打开能力：校验正式文件及完整字节，使用专用副本交给浏览器阅读器，处理标签页、会话归属和临时文件生命周期；不把可写CAS原路径直接交给阅读器。本阶段没有改原生策略或宣称PDF已接好。

## 工件与独审

- 快照：`.artifacts/file-source-20261202/runtime`，430项清单SHA `bb8360811191cceaeec290a68a3742afb67adb306deed02148b7753c4872684a`。
- 沿用原生收据：`.artifacts/build/assistant-dev-20261202T020457878Z/receipt.json`，SHA `1694622da223646944cc901e878502e3b2cf7e4c78548834d412991f122e2077`，Chromium155.0.8059.80。
- 日志：`.artifacts/file-source-20261202/{build.log,targeted.log,green-adjacent.log,native.log}`；真实运行：`fm-native-01/report.json`、journals及截图。
- 审查：同目录`implementation-review-b.md`、`native-controller-review-b.md`、`effects-review-a.md/json`。root已对照实际输出、图片和原链检查，未把独审报告直接当业务验收。
- 新生成格式和ZIP的范围另见[研究方案](../research/2026-12-02-common-code-files-and-zip.zh-CN.md)。本阶段`host/file-tools.ts`、助手package及锁文件与上一冻结运行版字节相同。

停止历史预览专项、全新Host冷恢复、物理Explorer拖动和真人指针体验未因此补齐；此前独立的复杂网站CU、AX退出等问题也不由这组结果关闭。未commit、push、打包或开启供用户验收的常驻预览。

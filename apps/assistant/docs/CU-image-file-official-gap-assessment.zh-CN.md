# 图像观察与原文件交付：现成接口和工作范围

核对日期：2026-11-22，评估基线为`63d84a23`。此处保留接入前的源码和官方文档核对，不将这些检查本身当作实施或验收证明。

后续状态：图像基础链路已按该范围接通并完成验证，见[图像交付验收](CU-image-observation.zh-CN.md)。原文件也已通过官方Download与DSH FileBlock接入会话卡片，51项相关测试、同条件65秒慢下载、DS宜家/B29原题及同字节核对通过，见[原件交付验收](CU-original-file-delivery.zh-CN.md)。Gemma审批不可用、世界银行正文传输受阻分别保留。下文保留接入前的基线事实和估算，不将其冒充实施后状态。

结论：两项都值得补齐基础能力，复用当前官方底座，不需要重新设计CU。图像的截图、入库与模型图片接收已有官方实现；文件的浏览器下载、附件存储和产品下载卡片也已分别存在，但浏览器原件到会话交付之间仍需要受控接入，并非开一个配置就全部完成。

## 已核事实

| 部分 | 当前安装版本与代码 | 能复用什么 | 仍须证明什么 |
| --- | --- | --- | --- |
| 截图 | DSH Provider、MCP client、attachment均为0.2.2-rc.1；Provider锁定MCP0.0.80。当前Host的readTools未列browser_take_screenshot | Playwright MCP原有截图工具；DSH正常工具结果、saveImages与会话日志 | 在产品工作区开放后，图片实际抵达本轮模型，而非只有截图路径或降级文字；仍核当前文档和取消 |
| 图片模型 | 当前MCP client的resolveImageAdmission要求实际路由inputModalities含image；Host已挂attachment-local | 官方模型能力检查及图片存储，不绕过检查 | Gemma配置声明text/image不等于当前服务已通过真实图片试验；现有DS测试路由只声明text，不能靠修改声明伪造支持 |
| 浏览器下载 | 当前安装coreBundle的_downloadStarted已监听下载、分配输出文件、await download.saveAs，再记录download-finish | 上游现成下载处理，不另造下载状态机 | 内嵌PDF是否真正产生download事件；保存成功、取消及Context关闭期间的文件是否可正确交付 |
| 文件入库 | 当前dsh-attachment提供saveFile、saveFileStream（含signal）；产品已有create_file及下载卡片 | 保留原始字节的官方附件存储和现有UI | 只接当前获准浏览器会话的可信产物，不能让模型给任意路径；下载原件的正式事件/引用须进入会话 |
| 文件引用 | 当前sessionFiles只收用户文件及create_file成功结果；下载产物尚未纳入该路径 | 既有附件身份、用户取回与文件读取机制 | 泛化会话文件来源以接原件，保留来源和权限，不以重新生成的文本/PDF替代下载原件 |

当前MCP client已经具备图片通路，因此不以整体升级DSH作为接入截图的前提。当前Playwright下载实现也已存在，因此不从“模型未下载”推断必须新增一套下载引擎。

## 建议范围与工作量

| 项目 | 验收范围 | 静态估算 |
| --- | --- | --- |
| 图像基础观察 | 官方截图到官方附件到支持图片的实际模型；文本模型诚实提示不支持；真实图表页、普通DOM页、取消与文档变化 | 低到中等。模型接口已真实支持图片的前提下，约半天到1个工作日 |
| 原文件交付 | 原始下载产物到会话附件、用户实际取回，核字节一致；覆盖正常附件和内嵌PDF，取消不出现假成功 | 中等，约1到3个工作日；内嵌PDF路径是主要不确定项 |

这是依据当前代码给出的工作量级，不是已完成试验后的工期承诺。先用约1到2小时核实官方截图与原件下载路径，确认可复用点后再收窄估算。范围限定为基础闭环，不以所有图表题全对或两个模型都3/3作为关闭条件。两个问题独立实现、验证和提交。

## 官方依据

- [DSH Provider图片结果契约](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/README.md#browser-tools-and-screenshots)：图片走正常结果管线，要求附件存储和支持图片的模型路由。
- [Playwright MCP截图工具](https://github.com/microsoft/playwright-mcp#tools)：browser_take_screenshot为上游工具。
- [Playwright下载生命周期](https://playwright.dev/docs/downloads)：download事件、Download.saveAs和Context关闭时临时文件清理。
- [Playwright截图](https://playwright.dev/docs/screenshots)：整页/局部截图与图像字节返回。

主线收口、待核和模型限制见[归因与工程边界](CU-final-acceptance-convergence.zh-CN.md)。

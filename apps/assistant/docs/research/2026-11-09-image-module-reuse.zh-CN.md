# 图片模块复用核查

日期：2026-11-09。范围是当前截图识图目标的实际缺口，不升级固定的 DSH 0.2.2-rc.1，也不引入另一套 Agent 运行时。

| 需求 | 已核查实现 | 本轮取舍 |
| --- | --- | --- |
| 当前网页框选 | 固定 Chromium 的 `chrome/browser/image_editor/screenshot_flow` | 直接复用原生选择器；产品只补身份、取消和有界 PNG 传输 |
| 图片上传、准入、存储与历史 | 实际安装的 DSH `dsh-client-file-upload`、`dsh-attachment-local`、Session image ref | 复用官方服务；新增载体路由不另建附件主库 |
| 图片解码与规范化 | rc.1 的 `dsh-attachment-local` 使用 Sharp，包含真实解码、像素约束、方向／元信息处理和规范化输出 | 继续由 Host 官方服务负责最终准入；浏览器先做解码预算检查，避免无效预览 |
| 发送前草稿、预览和删除 | 本产品的窄界面需求；官方附件存储属于正式会话材料 | IndexedDB 仅存未发送 Blob，按 CID 分开；接受后用官方图片引用读取历史 |
| 多轮图片过量 | 实际 rc.1 的 pi-ai 在整次历史请求 base64 图片超过 20 MiB 或 50 次图片出现时，于提供方 I/O 前报告 `IMAGE_OFFLOAD_REQUIRED`；官方 `dsh-compaction-image-offload` 可记录选择并重试 | 作为图片版最后加固接入同版本官方插件；不添加第二套丢图／重试逻辑，不引入整套摘要引擎 |
| 大图片上传前压缩 | GitHub `browser-image-compression` 支持浏览器压缩、尺寸限制和取消，MIT | 仅作为后续输入体验候选；本轮不加依赖、不重复官方 Host 的压缩职责。当前超限明确拒绝，不静默压糊文字 |

前端缩略图与大图预览使用已有 DOM／dialog／Blob URL，关闭或离开会话即释放视图资源。当前没有编辑、标注、跨应用截屏和自动读取剪贴板的需求，无须为此引入完整图片编辑器或系统屏幕采集框架。

### 固定版 image-offload 核查

插件本体已在本机 pnpm store，但原产品组合未注册且没有直接依赖；“本机有包”不代表功能已启用。rc.1 只依赖 agents／sessions 服务，注册官方 projection 并处理 `agent/request-error`，不必开启自动摘要引擎。官方 Client 能保留该事件，产品无需另写消息投影。

正式事件只有 `targets[{seq,imageIndexes}]`，没有 turn 字段；UI 仅把事件提示归到当时正在显示的轮次，不能编造模型正在看哪张图。历史原图和正式引用保留；后续模型请求使用官方占位文本，界面明确提示部分图片不再发送给模型，需要重新核对时可重新添加。恢复和重试须用官方插件验证，不能靠隐藏缩略图实现。

官方资料及边界：

- [DSH compaction 家族](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/compaction/README.md)：公开主线说明，仅作插件发现；安装版行为以锁文件和实际代码为准。
- [browser-image-compression](https://github.com/Donaldcwl/browser-image-compression) 及其 [package.json 许可](https://github.com/Donaldcwl/browser-image-compression/blob/master/package.json)：可选前端输入优化候选，未安装、未集成或验收。
- 本地固定发行来源记录：`.artifacts/reference/dsh/npm-release-0.2.2-rc.1.json`。参考源码 `fcc0ad4` 与已发布 npm 必须分别核对。

这些核查不证明长图片对话、复杂中文小字或多图推理质量。测试、真实提供方、真实 Chrome 页面及 Aegis 原生框选分别记录。

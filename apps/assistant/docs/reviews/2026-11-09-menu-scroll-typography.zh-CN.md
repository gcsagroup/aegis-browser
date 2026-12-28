# PNG 框选入口、滚轮与阅读排版

日期：2026-11-09。主工作树 `codex/assistant-foundation`；起点 HEAD `9078fee`，含既有未提交工作。本阶段不把既有多选截图、重新回答等初稿视为已交付。

## 用户实际问题与原因

- 打开 ChartQA 原始 PNG 时，＋里完全没有框选入口。核对该 URL 的响应为 `image/png`，CSP 为 `default-src 'none'; style-src 'unsafe-inline'; sandbox`。隔离 Chrome 以相同头加载受控 PNG，确认 `self.origin === 'null'`。原生 `CaptureDocument → IsAssistantCaptureURL` 拒绝 opaque HTTP 文档；Node 因缺少截图身份返回 `canCaptureRegion=false`；前端据此隐藏按钮。正文读取与截图身份本已分开，不能用是否支持 HTML 正文决定截图能力。
- 鼠标停在表格上，纵向滚轮不滚聊天。表格和代码块都用双轴 `overscroll-behavior:contain`；即使其纵向内容未溢出，也阻断向聊天容器传递。隔离 Chrome 的真实 wheel 输入复现旧表格位置保持 144，修复后能纵向滚聊天。
- 新对话图标使用全角文字“＋”，与旁边线条图标的大小、字重和基线不一致。
- 用户反馈正文中英文观感混乱、标题粗重。排版调整是审美改进，不能因自动检查通过而称用户已满意。

## 本次边界

浏览器仅对原生 `GetContentsMimeType()` 确认的 PNG/JPEG/GIF/WebP/AVIF/BMP，允许 opaque HTTP(S) 页面进入显式可见像素框选；不按 URL 后缀推断。opaque HTML/SVG、PDF、file/data/其他内部地址仍拒绝；已有 NTP/about:blank 例外不扩大。`TabDocument`、DOM 读取和 capture-begin 的活动标签、会话、surface、文档重验不变。

前端在原生模式保留框选入口；暂不可用时禁用并给出提示，点击禁用按钮不发送截图 RPC。独立网页预览仍隐藏无原生载体的截图入口。新对话改用 17px SVG，与框选图标同列、同笔画。

仅表格和代码块改为横轴 contain、纵轴 auto；聊天、引用、菜单和模态面板原有滚动边界保留。宽表格增加最小列宽并保留自然单词换行，防止英文被切成碎字。正文使用 Arial/微软雅黑/PingFang SC，15px/1.8 行距；标题18/16px，表格14px；菜单维持13px。未增加字体下载或公式依赖。

## 验证

- 标准 `pnpm run build` 通过。
- `capture-contract`、`markdown`、`native-browser-app` 共 **71/71** 通过，含入口可发现但禁用、拒绝意外截图 RPC、可用截图与新会话、PNG 截图身份独立于 HTML 正文等回归。
- 隔离 Chrome 使用实际样式和受控 DOM：旧滚轮阻断复现；宽表、窄表、代码块的纵向滚轮传递与表格横向滚动通过；320/520/800 宽度菜单无溢出，两个图标均17px且对齐；记录实际平台字体。证据：`.artifacts/reviews/assistant-menu-scroll-2026-11-09/layout-receipt.json`、`check-layout.mjs`、前后截图。首轮横向测试因测试表格不够宽而失败，扩展为确实溢出的七列表格后验证；不是通过修改产品滚轮处理绕过断言。
- 补充边界验证共12项通过，覆盖代码块横向、表格左右边界、聊天纵向底部。横向极右边界的原始 CDP wheel 命令出现回执超时，失败记录保留在 `layout-failure-*.json`；边界检查改用 Chromium 本地 `Input.pdl` 定义的 `synthesizeScrollGesture(mouse)`，基础滚轮缺陷仍用原 `mouseWheel` 输入复现前后，不以 DOM 事件模拟默认滚动。
- 独立审查：`/root/ui_variant_review` 核对了权限链路、XY滚动规则和隔离构建范围，未发现新增必改或阻断问题；审查者独立核对了真实原图响应、实际差异及检查脚本，未自行复跑自动测试或窗口。71项结果的根代理终端记录见 `automated-result.json`，不冒称独立执行证据。
- 原生构建使用既有隔离产品快照 `C:\src\aegis-win\assistant-favicon-product` 与标准 `assistant-dev.ps1`，46项输入中仅本阶段4文件变化；未整文件带入主工作树多选 WIP。计划检查通过，用户确认关闭构建版后正常GN、5步浏览器增量编译及相关原生测试对象编译均通过。原生测试未执行；receipt为`.artifacts/build/assistant-dev-20261109T110343509Z/receipt.json`，GN/构建原日志保留在隔离快照同名目录。已调用原启动入口，实际窗口主流程仍需用户验收。

以上不等于原生 Aegis 窗口、实际图片发送或真实模型的最终验收。

## 测试反馈另记

- 第7题回答写“15种”，却只列14项，识图计数未通过。不能因图片传输正常而称模型理解准确。
- `$1900 = 100$` 等目前按普通文本呈现，没有数学公式渲染器；本阶段保留原文，不擅自去掉美元符号或误改金额。
- 深入分析/思考开关先验证当前26B服务支持方式，再以同题比较正确率和首字/总耗时；不把所有资料缺漏归因于缺少思考。
- 维基周期卡顿仍未确定根因；空闲 CPU 采样不能排除用户实际卡顿。原生 catalog/favicon 放大点仍需测量，未在本阶段顺手修改。
- 用户新建议：A 手动共享 B 后，B 也显示 A 的会话，取消共享不自动切回。尚未实现；需与既有“共享不改变绑定”规范对齐，保留 B 原对话和旧轮，不能直接合并日志。

# 新版助手手测启动入口

2026-11-24。此记录修正启动方式，不修改产品运行逻辑。

## 原因与正确入口

`IsAssistantMode()` 只在进程包含 `--aegis-assistant-runtime` 时选择新版助手。此前直接打开 `chrome.exe`，进程没有这个参数，因此侧栏走旧 Agent 面板。不能仅凭 EXE 名称或浏览器版本判断助手版本。

开发入口继续复用 `apps/assistant/scripts/open-preview.ps1`：

```powershell
& .\apps\assistant\scripts\open-preview.ps1 `
  -ModelConfig '<本机可信模型配置的绝对路径>' `
  -ProfileDirectory '<新版助手专用 Profile 的绝对路径>'
```

该入口传入当前仓库 runtime、支持的 Node、模型配置和 `stdio-v2` 原生通道；专用 Profile 避免 Chromium 把启动请求交给没有新版参数的旧进程。同一 Profile 已在运行时，新参数不会替换原进程参数，应先核对进程身份。

本机已创建桌面快捷方式 **Aegis 新版助手**。其目标为同一开发 EXE，参数与上述脚本一致，固定当前仓库和现有专用手测 Profile；不依赖 Codex 私有 PowerShell 的版本目录，不覆盖普通浏览器入口。快捷方式不含模型密钥，实际模型配置和 Profile 保存在忽略的 `.artifacts` 中。

## 本次实际核对

- 浏览器 PID 16712 包含新版 runtime、Node、模型配置及原生通道参数；其助手 Host PID 30920 仍存活。
- 本次 `startup-host.jsonl` 记录 `host/boot-ready`、`host/model-ready`、`listen/end` 和 `ready-written`。Host 冷启动约 34.7 秒。
- 本次 `startup-native.log` 记录 `ready_verified`、`native_navigation_committed`（HTTP 200）及 `native_document_loaded`；本次启动后没有失败记录。较早的失败属于历史运行，不能混算。
- 当前 Host 的页面 GET 返回 HTTP 200，标题为 Aegis 助手，启动资源存在。
- 当前模型路由为 Gemma 4 31B，额外发起一条无工具的最小请求，约 1.91 秒返回 `READY`，20 tokens，正常 `stop`。这是提供方连通性检查，不是侧栏发送与回复的端到端验收。
- Aegis 自有 loopback 浏览器端点处于监听状态；没有借此绕过桌面工具的 URL 识别限制读取界面。

证据目录：`.artifacts/manual-acceptance-20261124/`；原生日志位于当前专用 Profile 的 `Default/AegisAssistant/runtime/`。快捷方式不会自行恢复已经停止的模型网关；Host 就绪不等于模型后端永远可达。

## 验收边界

日志已支持开始用户手测。最终界面显示及从侧栏发送后收到回复仍由用户确认；不把日志就绪和提供方单次请求冒充完整产品验收。题单里的公开材料、演示站与本机夹具分别标注；未启动的私有夹具暂不纳入手测，阻断不计为模型失败。

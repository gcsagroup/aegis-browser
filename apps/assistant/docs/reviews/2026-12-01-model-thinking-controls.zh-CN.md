# 模型与思考强度入口收口

本轮仅调整侧栏模型与思考强度控件。模型元数据、Host、DSH 选择事务和发送前应用草稿的流程未修改。

## 原因与方案

原滑条 `step=1` 只允许整数档位；四档只有四个机械位置，拖动中会跳档。原 `change` 提交后关闭浮层，也不便连续调节。没有证据表明这次是模型请求或主线程卡顿造成。

实际操作 Codex 后，采用一个模型与强度入口、强度居中、模型名称位于下方并可切换模型的布局。对照 CodeBuddy 当前 `ThinkingEffortPicker.tsx`：原生 range 使用 `step=any` 连续移动，松手映射最近的真实档位，保持浮层打开。保留 Aegis 的细蓝色轨道，将已填充轨道中的深色刻度改为浅色。

`model-picker.ts` 拥有唯一浮层、模型目录、会话草稿和官方选择事务；`reasoning-control.ts` 只负责嵌入式展示与输入。没有第二套弹层、全局指针跟踪或设置保存队列。每次拖动只更新本地预览，松手暂存偏好，下一次空闲发送前才经原有 DSH 事务正式应用。

能力未知或不足两档时不提供滑条；真实二态能力沿用既有扩展思考开关。服务默认和用户显式选择保持区别。模型、能力、会话、禁用、关闭及失焦均使旧手势失效。

## 验证

冻结源码及依赖构建在 `.artifacts/model-thinking-ui-20261201/assistant`，使用项目 `scripts/build.mjs`，标准依赖完整性、TypeScript 及前端构建通过。没有重编 Chromium。

| 层级 | 实际结果 |
| --- | --- |
| 组件、官方 Host/Client 回归 | `reasoning-control`、`model-picker-app`、`model-picker-preparation` 共 34/34，通过日志 `picker-tests-final.log` |
| 真实原生侧栏指针 | 两次拖动 40 个采样位置，存在连续小数值；同一 DOM 节点、焦点与浮层保持；松手到最近档位 |
| 真实原生侧栏键盘 | End、Home、ArrowRight 选择实际档位，未被模型菜单导航抢走 |
| 请求边界 | 拖动及键盘调节前后，官方 `model/selection` 和 `request/header` 计数不变 |
| 真实模型 | Ollama `OLLAMA_API_KEY_2`，Flash 低→hy4 服务默认开启→Flash 低，3/3 轮正式 `completed`；同会话跨模型记忆蓝鲸正确 |
| 生命周期 | 无侧栏未捕获异常；原生测试正常退出，无强杀，运行前后冻结产物未变 |
| 视觉 | 已检查 `native-v1/card-high.png`、`card-low.png`，标题及模型居中、细蓝轨道与浅色刻度正确 |

证据：`.artifacts/model-thinking-ui-20261201/native-v1/report.json`、`journals.json` 和截图。原生测试使用隔离 Profile，不触碰用户当前预览的配置与历史。未使用个人 DeepSeek 服务或 Kimi。

独立审查发现并修复三项边界：窗口失焦取消旧手势；显式点击服务默认档仍保留显式选择；模型列表“返回”按钮经同值刷新不丢键盘焦点。对应负例已进入上述回归。

## 验收边界

自动指针采样证明连续位置、松手停档及无多余请求；不等于用户已亲自认可手感。真人最终只需检查合并后的入口、卡片布局、拖动是否跟手及松手后是否继续保持打开。本轮不扩大到其他 CU、模型能力或整体验收。

# 图像观察基础能力：官方链路接入与验收

2026-11-22。以 `63d84a23` 为接入前基线。只关闭截图交付这一项基础能力，H08原题的地理定位和判断质量另计；不追模型全题3/3。

## 改动及事实归属

- 开放现有官方 `browser_take_screenshot`，沿用工作区授权、官方MCP结果、DSH图片能力检查和附件存储，没有另写截图引擎。
- 文字预算耗尽后继续保留官方已接纳的非文字块，避免长文字把后面的图片漏掉；文字预算仍为12KB。
- 产品原来拒绝 `filename`，工具目录却仍提供这个字段。现在统一从工作区模型目录移除该不支持的参数；执行端继续拒绝直接指定本地路径。没有改模型参数或加站点特例。
- 原图像判断由当前模型路由负责。纯文本路由仍收到官方诊断；不会靠修改能力声明假装支持视觉。

官方契约：[DSH图片结果管线](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/experimental/browser-use-playwright-mcp/README.md#browser-tools-and-screenshots)、[Playwright MCP截图工具](https://github.com/microsoft/playwright-mcp#tools)。当前安装DSH0.2.2-rc.1、MCP0.0.80已有这些能力，本次没有升级依赖。

## 实际验证

| 验证层次 | 实际结果 | 不代表什么 |
| --- | --- | --- |
| 标准构建 | `node apps/assistant/scripts/build.mjs`通过，含TypeScript检查；未改或重编Chromium | 不代替真实模型验收 |
| 当前Chromium与正式Host/Client | 4项通过：图片持久化、下一步模型输入、Client读取PNG及普通聊天不继承工具；纯文本诊断；截图前撤权；图片入库期间撤权 | 使用固定测试模型，未声称其具有视觉理解能力 |
| 相关回归 | 与观察投影和MCP错误边界合计24项通过、0跳过 | 未将无关全库写为全绿 |
| 真实Gemma图片接口 | 一次实际请求携带图片，准确读出图中未在问题透露的53220、3个红圆、2个蓝方；正式附件读回及冷恢复一致，5.596秒 | 这是公开测试图的独立接口验证，不是H08通过 |
| 真实Native侧栏H08原题 | 两模型各复跑一轮，无预给文档链接或截图提示；均正常退出且运行时未变 | 原题仍部分完成，不能当全题通过 |

4项图像测试在 [playwright-image-observation.test.ts](../tests/playwright-image-observation.test.ts)。入库期间撤权由官方 `dsh-tools/lib/pipeline.js` 的融合信号和执行后检查处理，本次只验证，未另造取消状态机。

## H08原题修后结果

| 模型 | 有效秒／工具数 | 正式证据 | 原题判定 |
| --- | --- | --- | --- |
| Gemma | 154.729／28 | 两次自主截图：74→75、198→199，结果均text+image，PNG实际入库；均为CONUS全国图。雷达帧03:30／03:46，终答03:46有图中依据 | 部分。图像已交付；未核到亚特兰大局部定位，不能稳妥支持终答的当地绿黄色带、GA/AL/SC范围及龙卷活动判断 |
| DS | 114.469／15 | 自主截图没有filename，官方返回成功及纯文本路由诊断；随后到KFFC并取站内AFD等文字，终答明确没看像素 | 部分。保留有用官方文字，不把text+text诊断写成已交图像 |

修前H08的DS三轮均因当前接入没有截图而只能提供文字替代。Gemma本题没有可比较的修前完整轮次，不编造其0/3基线。中间i1预检发现filename目录与执行不一致后由Root停止，两轮原始轨迹保留为契约问题证据，不混作最终验收或Hot60三轮覆盖。

原题证据：[两轮正式回执、图像引用与运行身份](../../../.artifacts/browser-cu-release-bench-20261120/media-delivery-20261122/image-original-i2-delivery-facts.json)、[Gemma真实图片接口](../../../.artifacts/browser-cu-release-bench-20261120/media-delivery-20261122/gemma-vision-smoke/official-chain-result.json)、[i1契约发现与停止](../../../.artifacts/browser-cu-release-bench-20261120/media-delivery-20261122/image-i1-contract-preflight-stop.json)。这些定向复测不重复计入Hot60的360次覆盖。

## 收口

截图的正式交付、模型输入、历史恢复和撤权边界已验证，基础功能关闭。模型没定位正确城市或作出超出画面的断言继续按模型取证质量记录；不为天气站加解析器，也不等待所有模型原题3/3。

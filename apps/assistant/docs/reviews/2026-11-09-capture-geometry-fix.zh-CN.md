# Windows 框选错位与遮罩污染修复

日期：2026-11-09。基于 `27e4ad5`；分支 `codex/assistant-foundation`。用户实际窗口反馈推翻了“原生组件能直接满足选区取图”的假设；此前自动检查不覆盖这部分，原生窗口验收保持独立。

## 复现与根因

用户提供 `20261109-0501-12.4058133.mp4` 和实际图片：选区视觉与鼠标不重合，图片带灰罩且包含预期区域外文字，另有一次“未取得截图”。录像抽帧位于 `.artifacts/reviews/assistant-capture-regression-2026-11-09/frames`。

1. **已确认坐标错误**：`ScreenshotFlow` 将遮罩挂在网页 wrapper 自己的 layer 下，却用该窗口相对父级的 bounds 作为子 layer bounds。网页原点被重复加入。录像中网页顶约104px、遮罩顶约214px，与约110px重复偏移相符；创建和 resize 两处都需修复。
2. **取图存在旧遮罩条件**：旧链同步移除遮罩后马上经 Windows `PrintWindow` 取图，没有合成提交保证。源码与用户灰罩图片相符，但旧日志没有采集阶段，不能追认每次错误必由该时序导致。
3. **错误被压平**：旧实现把成功状态的空图也当文档过期；HTTP又丢失原因，用户只看到通用提示。此次历史报错的具体分支仍未知，不能事后补造。

## 修改与边界

- 修正原生选择器的子 layer 本地原点；来自 renderer 子窗口的鼠标事件先转换到 wrapper 本地坐标。
- 继续复用 `StartForRegionSelection`，只取选择矩形；产品用 wrapper／renderer 两者屏幕DIP原点之差转换到 renderer 本地DIP。
- 通过 Chromium `RenderWidgetHostView::CopyFromSurface` 读取选区，避免读取浏览器遮罩。明确拒绝空选区和越界；该 API 的空矩形表示整页，不能用作失败兜底。
- DPI由底层处理，产品只用相同的 `ScaleToRoundedRect` 检查结果尺寸。开始、选择完成、异步结果和编码返回时核对文档、CID、视图身份、bounds和DSF；窗口移动／尺寸变化等导致几何改变时要求重新框选。
- Copy有5秒期限；回调先回UI序列，再访问弱指针和浏览器对象。编码仍用原有受限工作线程及图片预算。
- 原生固定阶段日志写入既有有界 `startup-native.log`，只记录阶段、时间、尺寸、数值代码；不写URL、页面文字、图片、凭据或通道令牌。错误码贯通到固定中文提示。
- 按用户要求隐藏输入区的图片范围常驻说明，保留无障碍描述。读取范围没有自动扩大；没有把 Gemini 自述当成额外权限或新功能已实现的证据。

对应原生差量为 `0358-aegis-assistant-capture-local-surface.patch`，标准控制器新增该上游源文件的可核对同步。没有在构建树留下唯一实现，也没有增加 sleep 或裁剪错误图片的补丁。

## 验证与审查

| 层次 | 本轮证据 |
| --- | --- |
| 类型与标准应用回归 | `pnpm typecheck`、标准 `pnpm test` 255/255；新增两项原生原因保留／释放用例、一项HTTP六类错误贯通用例。日志 `.artifacts/reviews/assistant-capture-regression-2026-11-09/app-standard-test.log` |
| 真实 Chrome／三格式多图 | `.artifacts/reviews/browser-image-smoke/run-HbJoAW/receipt.json`：PNG／JPEG／WebP实际编码、解码、IDB、移除再添加、仅图发送、重开历史；三个不同内容哈希与模型附件集合相同，缩略图中心三色像素及逐张大图对应通过。只调用一次 FixtureModel，非真实模型或系统剪贴板 |
| 原生构建 | GN `--check` 通过（52.6秒），14步含ScreenshotFlow／AssistantCapture编译及DLL链接；续轮测试对象单步编译通过。最终收据 `.artifacts/build/assistant-dev-20261109T052610590Z/receipt.json` |
| C++用例 | 新增非零原点转换、拒空／越界、surface失败不冒充导航三项；仅对象编译，未执行。纯几何和编码 seam 不证明真实遮罩绘制或Viz像素裁剪 |
| 独立核对 | 两名审查者核对坐标、DPI、回调序列、撤销、错误和日志；45项输入、9项产物、GN及前收据链、0358与7份前后文件匹配，构建树反向补丁检查通过 |

首轮失败发生在新测试直接访问私有成员：修正为通过已有 friend fixture 的受保护方法调用，产品源码不变。失败日志与续轮收据均保留。`native-patch-proof.json` 保留初稿身份，`native-patch-proof-v2.json` 从已核哈希的原始 backup 生成最终补丁。

新版已按标准脚本启动，用户对“小范围中文选区紧贴鼠标、预览仅含所选内容且无灰罩、Esc后可再次采集、常驻说明隐藏”这组步骤反馈“还不错 没啥问题”，记为该组窗口确认。CU仍无法可靠识别Aegis URL，未用其他输入通道绕过该限制。

对应新版DLL SHA256为 `F30C06B0D372F128EA8B1655ABA7884ED2AB14A74579F1194E6A5B70A558C27B`。本机新采集阶段记录显示4次ready、1次Esc取消，没有surface／encode error；其中832×276DIP对应1040×345像素，体现实测1.25比例。快照保存在 `.artifacts/reviews/assistant-capture-regression-2026-11-09/capture-window-events.log`。用户确认和原生阶段记录共同支持本次窗口结论，不借用旧构建的截图。

最终补验：用户对“Windows Ctrl+V粘贴公开截图→关闭／重开侧栏保留图片→输入留空发送并正确回复”反馈“都正常”。正式会话末轮含1个image ref、产品仅图默认提问，`turn/end=completed`；只保留计数和终态摘要于 `.artifacts/reviews/assistant-capture-regression-2026-11-09/final-window-session-summary.json`，没有复制用户正文。

本轮截图识图目标的默认Windows路径验收完成。其他DPI和采集中关闭未穷尽验证，不以三格式Chrome检查代替；多窗口日志暂无单次采集关联编号。完整Host冷启动的跨origin未发送草稿恢复仍是原有欠项，未在本修复扩大范围。模型选择器、2B自动兜底、视频定位及Computer Use动作仍未实施。

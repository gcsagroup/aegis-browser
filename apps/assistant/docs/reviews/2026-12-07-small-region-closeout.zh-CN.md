# 小选区截图：修复与验证

## 产品修复

已找到并修正原因：助手框选沿用了旧图片编辑器的门槛，宽、高都至少30 DIP才回调。20×12之类的小框因此被静默丢弃，草稿收不到图片。

`ScreenshotFlow`现在只对已有助手选区模式接受非空、非tap的小矩形，再交给原`AssistantCapture`检查文档、范围和实际PNG；旧编辑器仍要求30 DIP，两轴均不超过5 DIP的既有tap行为不变，空矩形仍拒绝。没有放开权限、改截图缩放或新增重试。

## 已执行的验证

证据根目录：`.artifacts/notice-closeout-20261206/small-region/`。

| 验证 | 实际结果 |
| --- | --- |
| 旧产品真实Native组件 | `native-red-r2`中现代助手20×12失败，旧编辑器正负控成功 |
| 修后Native组件 | `native-green`两叶通过；含反向、薄框、tap、空框和旧编辑器门槛 |
| 截图、图片边界 | `image-boundaries.log`，63项通过 |
| scale1真实侧栏 | `free-b-66`，3轮正式完成，16张整浏览器截图，已独立限定签署 |

66从真实侧栏截图入口进入Native选择器，框出20×12，进入草稿后Escape保留。两次新截图分别经过正式提交和主模型请求；每次都从自己的正式`user/message`读取CAS图片，与该轮当前用户问题所在模型消息中的PNG逐SHA对应。保存图片可实际解码为20×12。另测了普通大图移除、空选择器退出和下一轮普通问答。Native自然退出0，gtest1项通过，17个运行文件前后一致，凭据扫描空，无清理取消冒充完成。

小图是页面中的真实纯色区域。模型看不出内容甚至误猜缓存，并不等于图片未发送；本阶段不认证微小图片的辨字质量，也不把重复同区域的相同SHA当成重复发送故障。

## 缩放测试的原失败与处理

`free-b-67`保留`FAILED_OR_INCOMPLETE`：25×15像素的原断言得到20×12。实际原生日志为选区16×9 DIP、输出20×12像素；同轮全页1698×1172与view1358×937的比例证明1.25倍缩放确实生效。

已沿当前Chromium源码核查：固定测试driver把screen DIP直接交给按host pixels接收的event source，再被inverse root transform转换一次。因此先修测试坐标合同，只将固定鼠标入口统一为screen DIP→root DIP→真实host pixels，按下、每次拖动和松开沿同一source；原文档、owner、layer、几何、WeakPtr及释放守卫保留。保留PointF精度，不按配置参数硬乘、不改产品截图换算，也不把期望改成20×12来过测。方案和实际代码已有独审。

新测试入口尚在标准构建与真实复验中；67不能补签为通过。首次测试入口构建因缺`base_event_utils.h`声明失败，补齐显式头文件；随后误选较早PreviousReceipt被标准脚本安全拒绝，改用已同步该测试源的失败receipt续建。失败原件均保留，未关闭构建保护。

此文只记录小选区阶段，不代表原长期目标、所有DPI或全系统三遍综合验收已经完成。后续缩放实测与最终资格追加在本文末尾。

## 缩放实链补验结果

标准Native最终构建为`.artifacts/build/assistant-dev-20261207T104344417Z/receipt.json`，测试程序SHA256为`055E9F0FADD75FB5B6482A74D3096119F8869CE77E2A93AAE7B71F1D8BF6416A`。新入口构建成功后，modern/legacy两叶再跑通过；主Chrome检查无新增编译，产品实现保持前述最小阈值修复。

- `free-b-68`：真实选区20×12 DIP→25×15 PNG，图片确已进入当前模型请求；Ollama随后返回真实429 session usage limit，第一轮error。因此保留失败，仅用于坐标输入已修的局部事实，不能计完整通过。
- `free-b-69`：按用户新授权换官方DeepSeek Flash低思考，同Native，scale1.25，3轮completed、12整窗。两次独立图片请求均为25×15；自己的正式CAS、当前用户问题所在模型消息和保存PNG逐SHA相符。
- `free-b-70`：同Native、同DeepSeek runner，scale1，3轮completed、16整窗。两次新图片均为20×12，其余取消/移除/后续对话断言不变。

69/70均通过真实侧栏截图与输入入口，PNG已由Pillow实际加载解码，20项JS/HTML/CSS/Skill运行文件前后一致，Native自然退出0、gtest1PASS、凭据扫描空、无cleanupCancellation或强制退出。Root亲看69的整窗2/3/12及70的2/16；原始report不改名、不洗状态，独立限定资格另签。没有把不同提供方结果当受控模型能力对比，也不把两轮小选区验收当全系统三遍。

切换前已实查官方`https://api.deepseek.com/models`，Flash元数据为text/image、low/high/max；与[官方视觉文档](https://api-docs.deepseek.com/guides/vision/)和[模型列表合同](https://api-docs.deepseek.com/api/list-models/)相符。当前安装的官方模型目录按精确endpoint/model提供DeepSeek thinking兼容，透明观察relay强制仅Flash/low/thinking.enabled，不改实际请求正文或借用兜底模型。用户询问的另一Ollama Key也经最小Flash low请求验证为429 monthly usage limit；不再用Ollama继续消耗或反复重试。

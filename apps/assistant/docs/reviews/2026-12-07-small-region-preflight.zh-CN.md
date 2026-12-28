# 小区域框选：根因与修改前独立审查

结论：30门槛确实存在于当前Aegis多选框选的实际调用路径，不是只找到一个无关常量。非tap的20×12选区会被原生选择器直接重绘丢弃，后续不会收到选区，也不会进入截图/图片草稿。可按既有assistant模式仅允许非空矩形、保留legacy30门槛的最小方向推进；但尚未运行原生红测，也未重新量取用户录像的实际坐标，不能把该门槛直接等同于录像全部现象的已验根因。

本审查只读代码和现有测试入口，未修改产品、未构建、未操作浏览器或调用模型。

## 实际调用链

1. `app.ts` capture-region点击：Native支持多选时调用selectRegions，否则走单张addImages(capture=true)。当前多选流程冻结聊天/selectionKey，向beginBrowserRegions传剩余图片容量。
2. HTTP transport的beginBrowserRegions → server受约束start命令 → NativeBrowserClient.beginRegions → `context/capture-begin`，携带实际document及正maxRegions。
3. Broker.HandleCapture核对surface/session/当前文档，构造AssistantCapture(max_regions)，StartLater。
4. `AssistantCapture::Start` 创建真实ScreenshotFlow；max_regions非零时调用StartForAssistantSelection，注册AddRegion/AddTap/Remove/Seal；只有旧单张入口调用StartForRegionSelection。
5. ScreenshotFlow接收按下、拖动、抬起，在AttemptRegionCapture产生选区回调。非tap成功后，AddRegion创建真实子capture，OnRegionSelected检查精确文档与geometry，再CopyRegion、编码PNG、发布manifest；UI读取后经prepareDraftImage进入原聊天草稿和正式图片发送链。

因此，针对 `assistant_selected_` 的窄分支能限定当前Aegis持续多选模式，不应全局修改kMinimumValidSelectionEdgePixels或改变Chrome其它Start/StartForRegionSelection消费者。旧Aegis单张兼容路径也属于legacy，本修改不应冒称同时改变了它。

## 确定的门槛行为

ScreenshotFlow::AttemptRegionCapture先把终点夹在viewport内，计算BoundingRect：

- assistant_tapped存在，且两轴移动均不超过5：走AddTap。该路径可能按DOM元素或既有300×300兜底取图，是点选，不是精确的小矩形。
- 其它拖动：目前两边都必须不小于30，否则只RequestRepaint，不调用selected回调。

选区位置来自ui::MouseEvent、web_contents GetViewBounds及Native坐标转换，是本地DIP；常量名含Pixels不能把它当最终PNG像素。20×12两轴大于tap范围，却不满足30，所以会被确定丢弃；6×1、1×6也是非tap而会被丢弃。0×20为空矩形，不应允许转成截图；≤5×5仍按既有tap语义。

小于30的选择目前不是被HTTP/图片上传/模型拒绝，而是在上述分支之前便没有产生AddRegion。录像是否恰好触发此分支，需要原生复现或实际选区坐标证据补足。

## 后续像素与发送校验

- AssistantCaptureRectForView验证选区非空、在wrapper边界内，并以wrapper/surface偏移转换为renderer-local DIP；转换后再次核边界。
- CopyRegion拒绝空rect，避免CopyFromSurface空rect代表整页的约定；RWHV接收本地DIP并内部按DSF缩放。expected_pixel_size按ScaleToRoundedRect计算，真实返回位图必须严格同尺寸。
- 编码和manifest继续核最大维度、像素、字节及SHA；TS parsePixelManifest要求宽高为正整数，prepareDraftImage的头部和完整解码校验同样只要求至少1像素，没有后置30门槛。
- 若正DIP矩形在特殊缩放/舍入下得到空像素尺寸，仍应由现有检查安全拒绝，不能为小选区关闭尺寸或字节保护。页面CSS缩放与Native DSF不能混作一套坐标再乘一次。

## 最小方案意见

有条件同意：tap分支原样保留；其后只有assistant_selected存在时接受非empty矩形，legacy继续原两边≥30。不增加第二个拖动阈值、公开参数或新截图接口，不调用StartAtRect来绕过选择器，不改变文档/Viewport/CAS/发送所有权。

这只解决“有实际非tap拖动、但小于30而被丢弃”的范围；不承诺所有1×1手势都会变成精确裁图，点选5DIP语义仍在。

## 修改前可执行的最小红测

可在现有Native browser test中使用真实ScreenshotFlow与真实WebContents，通过公开基类 `ui::EventHandler*` 虚派发OnMouseEvent（private override可合法由公开基类调用），发送press/drag/release。无需friend、产品测试API或伪造成功回调。

- 用明确的本地DIP坐标，例如(40,40)→(60,52)，检查assistant selected回调恰一次、SUCCESS且矩形正好20×12。旧实现应准确失败，而非通过超时或模糊错误间接推断。
- legacy同样20×12不回调，再用30×30正常回调；保Chrome原门槛。
- assistant点选5×5走tapped而不是selected；0×20保持无矩形；反向拖动仍得到相同非空尺寸。可保一个6×1或1×6薄选区，防再次误写“两边必须大于5”。
- 事件target为空时源码把location当本地DIP；若给target，须给真实正确aura窗口并沿已有转换，不能混入屏幕物理像素。
- 每叶结束调用既有StopAssistantSelection/CancelCapture，确保选择layer、Windows capture和引导widget按原生命周期清理。

以上属于真实Native组件的事件入口验证，不能称OS鼠标或完整侧栏端到端通过；但它确实经过原AttemptRegionCapture，强于直接调用StartAtRect验证后半段。

## 最小真实UI补验入口

现ScenarioDriver的controller.region-input只有drag-upper、drag-lower、escape，现有两种拖动远大于30，不能验证此缺陷。可在原固定test-only命令中追加一个固定小拖动，复用现成EventGenerator、实际picker layer、document/view/selection检查，不开放任意外部坐标；产品接口不变。

真实侧栏开始框选→对自有静态色块进行20×12物理拖动→检查真实region ready/PNG尺寸和像素→草稿缩略图→Esc或完成保留→既有正式图片上传/发送身份。以实际DSF核PNG尺寸，别硬写所有环境都应20×12像素。单页/相同viewport的正常大区域与取消/删除正控可沿既有驱动复用。

若当前阶段只跑了组件红绿，应明确真实小拖动和发送尚未覆盖；模型是否看清小图属于另一层，不能把识图回答错误反推为框选失败。本阶段不需要新增模型功能或重新实现截图组件。

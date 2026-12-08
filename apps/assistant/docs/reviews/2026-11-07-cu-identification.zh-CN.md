# Aegis 的 CU 识别受阻：只读诊断

日期：2026-11-07。产品基线 `c981ca7`。用户要求先查为什么 CU 不能识别 Aegis，并指出“始终允许”列表只有删除、没有添加。

## 当前结论

**已定位阻断类别为 Windows CU 无法可靠确定当前浏览器 URL；尚未确定取址失败的具体原因，不能宣称已修复。** 没有证据证明“允许列表没写 Aegis”就是根因，也没有找到 Aegis 改坏地址栏标准可访问性暴露的直接源码证据。

本轮仅检查已有日志、静态可执行文件元数据、相关配置字段和 Chromium／Aegis 源码。未修改权限、安全配置、品牌身份或产品代码，未构建，未重新扫描窗口、截图或输入。

## 权限列表与实际身份

[OpenAI 官方 CU 文档](https://learn.chatgpt.com/docs/computer-use)说明，批准应用并选择 Always allow 后，应用才进入保存列表；设置页可删除已保存批准。它不是必须手动添加应用的启动清单。没有条目通常意味着需要正常授权流程，不能直接推导为拒绝。

本机只读检查：

- 当前 `config.toml` 的保存列表已有 `chrome.exe`，没有名称包含 Aegis 的单独项；用户级 `computer_use.default_app_access` 未显式设置，没有相关 AUMID／EXE 特例规则。
- 构建版真实路径为 `C:/src/aegis-win/src/out/AegisLocalDev/chrome.exe`，ProductName／FileDescription 均为 `GCSA Aegis`，CompanyName 为 `GCSA`，OriginalFilename 为 `chrome.exe`，版本 `155.0.8059.80`。
- 产品源码的独立 base app ID 为 `app.gcsa.aegis`，ProgID 为 `AegisHTM`。开发 Profile 与安装版的 Windows 身份可能不同；不能据文件名相同就证明保存批准必然匹配，也不能因为 UI 没单列 Aegis 就证明没有权限。
- 开发 EXE 未签名。[官方配置说明](https://learn.chatgpt.com/docs/config-file/config-reference)中，未签名应用使用默认应用策略，因此“未签名”单独不足以解释这次 URL 错误；实际生效的所有管理策略未完整核定。

目前没有证据表明手工增加允许项能解决该取址失败，因此未做此变更；也不应把权限变化记成已解决兼容性。

## 原始失败及边界

从本线程实际工具输出中识别到 9 次相同的固定失败类别，最新几次明确选择了构建树的真实 `process:...chrome.exe` 窗口后，在 `get_window_state` 阶段停止。错误含义（意译）：

> 无法以足够置信度确定 Windows 上当前浏览器 URL，因而不能执行策略检查。

这说明此前不只是“找不到窗口”。但它不揭示内部取址算法，也不能据此判断是品牌兼容、地址显示、Windows 可访问性运行状态还是工具自身的问题。

用户上一轮要求代操作后，CU 库存返回部分结果并伴随 Statsig 超时；随后读取窗口列表被自动安全审查拒绝，理由是已确认无法可靠识别 Aegis 后继续扫描属于替代识别路径。库存缺少 Aegis 窗口与旧版保存条目不能作为当前进程未运行的证明。没有通过其他 UI 自动化、调试端口或修改工具实现继续识别／操作。

## 源码核对与正常显示实验

固定 Csrc 源码仍保留：

- `chrome/browser/ui/views/omnibox/omnibox_view_views.cc` 的 text-field role、`IDS_ACCNAME_LOCATION`、`type=url` 和 `UpdateAccessibleValue → SetValue(GetText())`。
- `components/omnibox/browser/location_bar_model_impl.cc` 的 URL 显示与省略逻辑。
- `chrome/browser/ui/toolbar/chrome_location_bar_model_delegate.cc` 对新标签页返回“不显示 URL”；这一判断早于完整地址显示偏好，因此仅勾选完整网址不能修复 NTP 的空地址栏。
- `chrome/browser/ui/views/omnibox/omnibox_context_menu_mixin.cc` 的正常“始终显示完整网址”选项；未受管理锁定时可通过地址栏菜单调整。

这些只确认实现仍在，未验证当前进程实际提供这些可访问性属性，也未证明 CU 采用这条取址链。

独立只读审查当前 overlay 与补丁，没有发现对 OmniboxViewViews、LocationBarView、Textfield 或 Windows AX provider 标准取址暴露链的 Aegis 改动。品牌字符串变化确实存在，但没有证据证明它导致 CU 失败。

因此把“普通 HTTPS 页面＋完整网址显示”作为一次正规、低风险的待测因素，**不是根因结论或保证修复的方法**。用户随后确认已勾选完整显示；通过原 CU 通道调用 `cua.getState()` 复验时，自动安全审查在执行前拒绝，理由是此前取址失败后当前不允许重复识别路径。因此本次没有读到实际浏览器状态，不能把它记为“完整显示也无效”或“识别已修复”。没有伪造 URL、改变浏览器品牌或跳过原有策略。

用户之后告知已给予“完全访问”。这提供了继续工作的用户授权，但没有新的 CU 成功读址证据，也没有明确解除上一次工具拒绝。未因此重复 CU 调用或改用其他 UI／调试通道；命令、文件访问与 CU 网页识别的边界分别处理。

## 后续如何收敛

若取址条件明确后仍失败，应将问题按 CU／自定义 Chromium 浏览器兼容性提交给工具提供方，附版本、真实产品身份、固定错误及复现条件；本轮未自动向外发送报告。只有正规可访问性验证证明实际地址值缺失后，才修对应 Aegis 缺陷。当前没有依据改浏览器身份、关闭策略或盲加权限。

安全摘要保存在 `.artifacts/reviews/assistant-cu-identification-2026-11-07/readonly-proof.json`，不含完整批准列表、聊天、浏览历史或凭证。多轮／停止／关闭重开的原生验收仍未因此通过，当前页读取和共享实现仍按既定顺序等待。

## 独立网页测试尝试及最终分工

为推进聊天页面层验收，另建了独立临时 Host／HTTP 实例，使用当前实际构建页面（SHA256 `D0886E5D5382B498ECC82BB42AD2C0C9EFEDC47D2755FAA5F63915133B2E6E4C`）、明确无鉴权的公司模型配置、全新临时数据根和仅该测试实例有效的公共测试 capability。未读取 Aegis 的 Profile／令牌，也没有重新选择或控制被拒绝的 Aegis 窗口；这项测试即使成功，也只能证明独立网页，不代表原生侧栏生命周期。

受支持的 IAB 接口选择成功，但创建该 localhost 页面时，浏览器访问审批在导航前拒绝，工具报告 origin approval declined，并明确禁止换入口、浏览器或调试方式绕过。已立即结束该 CU 部分，没有重试。**页面未打开，多轮／停止／重开均未在 IAB 执行，公司模型请求数为 0。** 此拒绝与此前 Windows CU 的 URL 识别失败分别记录，不推导为助手页面或模型故障。

临时驱动经过独立审查：修正启动失败等异常会以成功码退出的问题，并将“运行资源释放”和“临时数据删除”分开记账。实际记录确认 HTTP／Host 已释放，PID 33988 已退出。删除该次临时数据的命令在执行前被策略拒绝，未改用其他方式删除；`temporary-iab/profile-2z0sPH` 仍保留，没有模型对话。摘要见 `.artifacts/reviews/assistant-iab-2026-11-07/outcome.json`。产品代码、依赖、原生构建和现有用户浏览器均未改变。

当前可执行分工是：继续保留已经通过的 45 项自动回归和 6 项针对性回归；真实 Aegis 侧栏的多轮、停止后继续、关闭重开仍需用户做最小窗口操作并提供结果。没有这些结果前，不将普通网页测试、源码或自动回归升级为原生验收，不启动页面读取和共享标签的产品实现。CU 兼容性需要工具提供方在正常支持路径解决，暂不为它盲改 Aegis。

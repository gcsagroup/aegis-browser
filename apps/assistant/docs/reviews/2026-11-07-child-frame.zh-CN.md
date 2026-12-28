# 子框架未就绪：实际日志、官方参考与下一步

日期：2026-11-07。基础提交 `2656f4f`，诊断提交 `0199026`。当前已确认原生刷新成功，随后 HTTP 子框架被 LNA 拦截；不把后一问题归给 DSH 或模型。以下保留取证过程，最终接法见 [ADR-004](../ADR-004-native-webcontents.zh-CN.md)。

## 最终实际错误

用户打开诊断版后，两次直接子框架导航均记录 `net_error=-385 http_status=0`，随后为 `child_origin_opaque`，无 surface／Client 就绪。固定 M155 `net/base/net_error_list.h:878` 定义 -385 为 `BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`，故 LNA 从嫌疑变为此次已确认的网络阻断。安全日志归档 `.artifacts/reviews/assistant-startup-diagnostics-2026-11-07/startup-lna-confirmed.log`，SHA256 `A7DC3B8AA20EE910ACADBF21FFBC1D80D613FB8B44F5B9B0820FED739AB13D66`，只保留进程创建时间之后的固定阶段；进程身份沿用 `child-navigation-preview.json`。

据此改用浏览器持有的独立普通 WebContents，让本次 loopback 应用作为主文档装载，移除旧 iframe 握手／刷新原型。保留 DSH、HTTP、模型与聊天业务；不禁用 LNA、不增加整个来源的 loopback 授权。后文“尚未证实”“等待打开”和“没有最终决定”描述的是取得此错误码前的调查状态，不再是当前结论。

## 已确认的实际结果

新日志出现 `native_refresh_requested → document_created(view=2) → document_committed(view=2) → show_ui`，说明上一轮刷新接入缺陷已修正。随后三次尝试均为 `frame_requested → frame_loaded → 约15秒后 startup_failed`，没有 `surface_ready` 或 `client_ready`。用户看到“聊天页面未能打开，请重试”，与该超时一致。

安全归档：`.artifacts/reviews/assistant-startup-diagnostics-2026-11-07/startup-after-native-refresh.log`，SHA256 `146CC43E85BB6FDFE06ED0A87B85287EFB0D89B033D43D79759CA7C06068AEBC`。

当前助手服务仍监听 loopback。对其公开 `/`、`/app.js`、`/app.css` 的独立无凭证请求均返回 200，但这些请求没有浏览器的导航语境，不能证明 iframe 也获得了相同结果。没有读取现有服务凭证或用户页面。

## 参考后排除的猜测

- `content/browser/webui/web_ui_navigation_browsertest.cc` 的 `WebFrameInChromeUntrustedSchemeAllowedByCSP` 验证：untrusted WebUI 在 CSP 允许时可以嵌入 HTTP 页面。不能直接归因“这种容器绝不支持 HTTP”，也不应猜加 HTTP requestable scheme。
- `content/common/url_schemes.cc` 将 `chrome-untrusted` 登记为标准、secure、CORS scheme。官方 NTP `chrome/browser/resources/new_tab_page/app.ts` 直接比较 `chrome-untrusted://new-tab-page` 的消息来源。现有固定 parent origin 有依据，不改为 `null` 或 `*`。
- `services/network/public/cpp/web_sandbox_flags.cc` 中 `allow-same-origin` 清除 origin sandbox 限制；正常加载后的 loopback child 不应仅因这个 sandbox 设置就变成 opaque。
- Blink 官方 `third_party/blink/web_tests/http/tests/security/contentSecurityPolicy/frame-src-cross-origin-load.html` 明确验证：CSP 挡掉的 iframe 仍触发 load，但不会发送内容消息。因此此次 `frame_loaded` 不是页面或脚本成功证据。
- `services/network/sec_header_helpers.cc` 的 `Sec-Fetch-Site` 按 initiator 与 URL chain 计算，祖先关系另有 metadata。不能先假设跨源父页必然把 child 自己的同源脚本标为 cross-site。

## 尚未证实的具体嫌疑

固定 M155 `content/browser/renderer_host/local_network_access_util.cc` 明确将 `chrome-untrusted` 保持为未知地址空间、按 public 处理；该版本子框架 LNA 检查默认启用，且不是只警告模式。访问 loopback 因而是需要实际验证的嫌疑。它仍不是当前根因结论。

[Chrome 官方 LNA 说明](https://developer.chrome.com/blog/local-network-access) 明确包含子框架导航；[Chromium untrusted WebUI FAQ](https://chromium.googlesource.com/chromium/src/+/main/docs/webui/chrome_untrusted.md) 说明该来源不默认获得危险能力，推荐窄 Mojo 接口及每次页面装载重新绑定。

尚须排除的其他情况包括：CSP／响应策略导致错误文档、HTTP 错误响应、应用脚本未执行、父子消息链失败。`app.ts` 的 hello 在 `/boot` 与 Client 初始化之前发送，因此单独的后续模型或 Client 错误不足以解释当前没有 surface。

## 本轮只补诊断

此前 console 过滤要求子框架已提交到预期来源，错误或 opaque 文档可能被排除。因此仅改 4 个既有原生文件，增加当前助手主文档的直接 child 导航分类：开始、提交成功、错误页或未提交失败；已提交时补 expected／opaque／other 来源类别；独立记录限域的 `net_error` 和 HTTP 状态。

不写 URL、fragment、原始 header、凭证、页面正文或 console 原文。没有改变 CSP、Origin 校验、浏览器权限、LNA 特性或容器行为。`child_navigation_succeeded` 仅指非错误文档提交，HTTP 403 等正文也可能提交，必须结合 HTTP 状态与 surface／Client 阶段解读。

独立审查者复读通过。原生增量编译已通过，回执 `.artifacts/build/assistant-dev-20261107T040814393Z/receipt.json`；新诊断预览 PID 34344，进程时间与回执关系见 `child-navigation-preview.json`。等待从原有入口打开后取实际错误，再决定修法。

## 容器备选的复核边界

已应用 `architecture-designer` 技能复核既定需求：Windows 基础聊天优先；打开后尽快可输入；错误真实可见；关闭视图不停止 Profile Host；沿用官方 Host／Client 的事实归属；Windows 与 Mac 尽量共用，避免长期补权限例外。当前没有最终决定更换容器。

| 接法 | 可复用 | 新增与代价 | 当前判断 |
| --- | --- | --- | --- |
| 当前 untrusted WebUI＋HTTP iframe | 现有 Host、Client、HTTP、界面和原生 wrapper | 依赖真实子框架导航、CSP、LNA 与握手合同 | 先取实际错误；不因外观接近 Gemini 就认定容器等价 |
| 浏览器持有的普通 WebView／独立 WebContents，主框架装载本次 loopback app | Host、Client、HTTP 载体、HTML 与大部分 UI 逻辑 | 原生启动／失败界面、严格导航与重定向策略、展示和销毁、根框架 sandbox；不能声称天然独占进程 | 有官方网页侧栏先例；仅在证实当前容器问题后做小验证 |
| 原生 WebUI＋窄 Mojo 传输／资源桥 | 官方运行、模型、会话、Client 服务和 UI 业务 | C++ 流、背压、取消、资源加载和 Trusted Types；原生维护面更大 | 权限边界清楚，不能当作无成本切换 |

普通网页侧栏先例：`chrome/browser/ui/views/page_info/web_view_side_panel_view.cc` 与 AboutThisSite coordinator。`views::WebView` 的独立 WebContents 属于普通 primary main frame，不等同 guest，也不会自动有 privileged bridge。

Gemini Glic 的 `webview.ts` 有专用 guest 路径，`glic_no_webview_contents_manager` 另有独立 PWC 路径；PWC 的结构规则要求 HTTPS，不能直接拿来装载当前 HTTP loopback 服务，也不能冒用其组件身份。可参考其所有权和导航策略，不能直接宣称复用成功。

若取证确认 LNA，不能先加整个来源的 loopback 自动授权并宣称只放行本次端口；官方 `WebUIAllowlist` 及全局 policy override 不含目标端口、子进程或 ready 回执约束。备选接法须分别验证原生装载、输入、失败、关闭重开及权限范围，再更新 ADR。

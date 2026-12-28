# Aegis 四平台媒体与通行密钥申请指南

核对日期为 2026 年 12 月 9 日。建议先确认 Apple 组织账号和发布签名，并行向 Google 询问 macOS、Windows 的 Widevine 桌面客户端分发资格。Android 可先用系统 DRM 验证播放，同时准备 Google 密码管理工具的浏览器特权申请。H.264、HEVC 和 AAC 是否需要另签协议、由谁付费，要按各平台实际交付的实现及分发方式向授权方确认。

## 各平台先做什么

| 平台 | 受保护视频 | H.264 / HEVC | 网站通行密钥 |
| --- | --- | --- | --- |
| macOS | 自有 Chromium 集成、更新或随包分发桌面 Widevine CDM，向 Google 确认产品授权 | 开发和发行预设都优先用系统 VideoToolbox 解码 H.264、HEVC，AAC 交给 AudioToolbox | 本机 Touch ID 路径核对签名与钥匙串组；访问用户在 Apple 密码等提供方保存的网站通行密钥，申请 macOS 浏览器专用权限 |
| Windows | 同一询问可列 Windows，逐一确认架构、交付和更新方式 | H.264、HEVC 按显卡驱动及系统组件能力解码，AAC 使用 Media Foundation | 接系统 WebAuthn 与 Windows Hello；用已配置 Hello 的设备做注册和登录 |
| Android | 先使用设备的 MediaDrm，分别验证可用安全等级和实际播放 | 构建启用系统 MediaCodec，按真机实际支持的格式、档次和分辨率验收 | Android 14+ 代表网站使用 Google 密码管理工具，向 Google 申请将包名和签名加入名单 |
| iOS / iPadOS | 现有 WKWebView 先测目标网站和系统 FairPlay 播放；业务需要自有原生 Widevine 播放器时另询 Google | 优先沿用 WebKit / AVFoundation 系统媒体路径，按机型和媒体格式实测 | 申请 iOS 默认浏览器资格，使用 WKWebView 的网页通行密钥支持，并让用户决定是否设为默认 |

## 哪些可以直接做

- **系统编解码器。** Aegis 可以先调用 Apple 的 VideoToolbox / AudioToolbox、Windows 的 Direct3D / Media Foundation 和 Android 的 MediaCodec，在目标设备播放自有测试片并记录实际解码器。这些公开 API 的接入文档没有列出浏览器专项申请或调用费。产品分发时，应向相关授权方说明实现由系统提供还是由 Aegis 携带，并核实授权范围。[Apple 视频 API](https://developer.apple.com/documentation/videotoolbox) · [Apple 音频 API](https://developer.apple.com/documentation/audiotoolbox) · [Windows 视频 API](https://learn.microsoft.com/en-us/windows/win32/api/d3d11/nn-d3d11-id3d11videodevice) · [Windows AAC 解码器](https://learn.microsoft.com/en-us/windows/win32/medfound/aac-decoder) · [Android MediaCodec](https://developer.android.com/reference/android/media/MediaCodec)
- **开放格式。** 可以按公开条款使用 VP8/VP9 的 libvpx、AV1 的开放实现和 Opus，无需先向浏览器厂商提交逐个平台的审批。分发所选实现时保留其许可和版权声明。WebM 和 AOMedia 的免版税专利授权分别限定了授权方和权利范围，不能据此给所有第三方权利作保证。Opus 项目明确说明其公开许可自动授予使用者。[WebM 源码许可](https://www.webmproject.org/license/software/) · [WebM 专利授权](https://www.webmproject.org/license/additional/) · [AOMedia 授权](https://aomedia.org/about/legal/) · [Opus 授权](https://opus-codec.org/license/)
- **ClearKey。** 用 W3C 的 `org.w3.clearkey` 和自有测试密钥验证加密媒体播放，可以独立于 Google 的 Widevine 申请进行。检测页会分别请求两种密钥系统。ClearKey 通过能证明相应容器、编解码器与该密钥系统可用，商业视频服务仍可要求 Widevine 或 FairPlay。[W3C 加密媒体与 ClearKey](https://www.w3.org/TR/2017/REC-encrypted-media-20170918/#clear-key)

## 一、向 Google 确认 Widevine 客户端授权

**macOS、Windows。** 从表单选择 “I am interested in integrating Widevine”，说明 Aegis 是基于 Chromium、供用户访问第三方网站的浏览器。在合作伙伴仓库获取相应资料需完成 Widevine Master License Agreement，并用绑定实名公司邮箱的 Google 账号申请访问。Google 公布其 Widevine 产品和服务本身不收费。浏览器产品是否获准分发指定 CDM、允许哪些交付渠道和平台，以 Google 对申请的书面答复和协议为准。Google 没有在这些页面公布审批期限。第三方 DRM 服务商的服务费、集成测试和内容版权另计。[开始联系 Widevine](https://support.google.com/widevine/troubleshooter/6027072) · [伙伴准入条件](https://developers.google.com/widevine/access) · [平台及费用说明](https://developers.google.com/widevine/drm/overview)

**建议随询问提供**公司法定名称、产品网址、联系人、Chromium 版本、目标系统及 CPU 架构、签名与升级机制、发布地区、试用及正式渠道。请对方明确是否支持随包或组件更新、主程序验证及签名要求、适用的安全级别和测试方式。普通浏览器访问第三方视频网站时，内容方通常经营其许可证服务；若 Aegis 也发行自有付费内容，再单列服务端、内容密钥和运营需求。[Google 的客户端与服务端分工](https://developers.google.com/widevine/drm/overview)

**Android。** 上游 Chromium 默认打开 Android Widevine，运行时调用设备 MediaDrm。Aegis Android 构建预设启用平台解码。先在目标真机用 VP9/WebM 和 H.264/MP4 分别请求 Widevine、播放测试片，再记录设备安全级别与实际分辨率。现成系统插件无须随 APK 再发一份桌面 CDM。Google 对 Widevine 产品和服务公布了协议要求。若要集成、分发客户端库、随硬件提供模块或运营自有许可证服务，须按自己的角色确认适用协议。L1 取决于设备，HD/4K 还取决于内容方策略。[Chromium Android 默认配置](https://chromium.googlesource.com/chromium/src/%2B/master/third_party/widevine/cdm/widevine.gni) · [Android DRM 支持](https://developer.android.com/media/media3/exoplayer/drm) · [Aegis Android 参数](../../apps/browser/args/aegis-android.gn)

**iOS / iPadOS。** Google 把 iOS 列为通过独立客户端库支持的平台。有原生播放器需求时，在同一询问中写明 iOS、使用场景、系统版本、内容伙伴及 App Store 分发计划，并取得适用条款。原生播放器接通后，仍要单独验证 WKWebView 内第三方网页能否请求其所需的密钥系统。对于使用 FairPlay 的网站，用网站自己的播放与授权流程验证。[Widevine 支持平台及 iOS 注脚](https://developers.google.com/widevine/drm/overview) · [Apple HLS 框架](https://developer.apple.com/documentation/HTTP-Live-Streaming)

## 二、H.264、HEVC 和 AAC 的分发与费用

macOS 的日常开发、发行及本机媒体验收使用相同的编解码配置。H.264、HEVC 优先由 VideoToolbox 硬解，小尺寸视频可使用该系统框架提供的软件实现。AAC-LC 使用 AudioToolbox。FFmpeg 采用 Chromium 的开放格式配置，OpenH264 关闭。向授权方描述当前方案时，应注明调用系统已有的专有格式解码器，并分别列出产品提供的播放、录制和 WebRTC 功能。[开发预设](../../apps/browser/args/aegis.gn) · [发行预设](../../apps/browser/args/aegis-release.gn) · [本机验收预设](../../apps/browser/args/aegis-mac-local-media.gn)

先给授权方一份分平台清单。建议列明法律主体及关联公司、销售和分发国家或地区、起始日期及历史数量、免费或收费、预计年分发量、仅解码或兼含编码、是否用于录制或 WebRTC，以及安装包是否包含实现。说明是单独下载浏览器、OEM 预装、用户按需下载组件，还是只调用系统已有编解码器。请授权方书面确认计划是否落入协议、计量单位如何定义、哪些上游授权可抵扣、历史和未来申报如何处理。网站播放器、浏览器软件和公司自营的流媒体服务可能适用不同条款。[Via LA AVC 条款](https://www.via-la.com/licensing-programs/avc-h-264/) · [HEVC 授权范围](https://accessadvance.com/topic-what-do-we-license/) · [HEVC 官方常见问题](https://accessadvance.com/faq/)

| 项目 | 联系渠道 | 公开费用能说明什么 |
| --- | --- | --- |
| AVC / H.264 编解码器 | 通过 Via LA 官网的 “Request a License” 或邮件联系 **info@via-la.com**。另有权利人的专利可能需要单独处理。 | 对官网列出的向终端用户及 PC OEM 销售编解码产品类别，每年重新计数。第 1 至 100,000 个单位为 0 美元，第 100,001 至 5,000,000 个单位每个 0.20 美元，之后每个 0.10 美元。首档只适用于关联集团内的一家法律实体。免费浏览器的分发单位、协议适用性及池外权利仍应书面确认。[Via LA 产品费率与联系方式](https://www.via-la.com/licensing-programs/avc-h-264/) |
| HEVC / H.265 软件 | 向 HEVC Advance 索取协议样本。已有芯片、OEM、双边协议或其他池覆盖时，可申请重复权利金估算。 | 2026 年 7 月费表第 22 页举例，在合规、无商标折扣的 “All HEVC Software” 类别，区域 1 每份 1.111 美元，区域 2 每份 0.555 美元。该池 FAQ 说明初始签约无预付款，适用的历史销售可能需要申报和支付。免费后装、只调系统解码和收费分发分别询价。[索取 HEVC 协议](https://accessadvance.com/request-hevc-advance-patent-portfolio-license-agreement/) · [2026 年 7 月费表](https://accessadvance.com/wp-content/uploads/2025/07/HEVC-Advance-Program-Overview-July-2026.pdf#page=22) · [重复权利金估算](https://accessadvance.com/request-duplicate-royalty-estimate-form/) |
| HEVC 的其他覆盖 | 原 Via LA 的 HEVC/VVC 项目已由 Access Advance 收购，现名 VCL Advance。对原项目覆盖、与其他专利的重合及新合同，请联系 **VCLAdvance-support@accessadvance.com**。 | HEVC Advance 和 VCL Advance 的项目身份与适用条款应逐项确认。其他权利人也可能自行许可；请取得适用于 GCSA 的书面总价，再做预算。[VCL Advance 公告及联系人](https://accessadvance.com/licensing-programs/vcl-advance/) |
| AAC / AAC-LC | 向 Via LA 索取 AAC 协议样本，联系 **info@via-la.com**。说明是只调用操作系统，还是随软件分发编码器或解码器，并列出桌面或移动平台、声道数、地区和预计数量。 | 在需要按标准协议许可的产品类别中，Via LA 公布的一次性初始费通常为 15,000 美元，符合其小型实体条件可降至 1,000 美元。标准年销量首 500,000 个单位每单位 0.98 美元。经批准的 PC 软件可有另外的价格。仅分发 AAC 音频流，这项费表不另收内容使用费。Aegis 只调系统实现时应先确认是否适用，再预算。[AAC 申请、费率及 FAQ](https://www.via-la.com/licensing-programs/aac/) |

Cisco 另为特定 **OpenH264 官方二进制模块**承担其指定专利池的许可费。按 Cisco 对产品集成的说明，终端在安装时从 Cisco 取得指定模块，并向用户展示相应许可。自行编译的 BSD 源码需要另行评估专利，自行把二进制打进安装包也不能直接援引这项安排。Cisco 单独说明了 iOS 对这种下载方式的限制，Aegis 的 WKWebView 路线应继续核验系统接口。该方案只涉及 H.264。[Cisco OpenH264 FAQ](https://www.openh264.org/faq.html)

## 三、Apple 账号、签名、钥匙串与通行密钥

1. **组织会员和 macOS 正式签名。** 已是有效组织会员可沿用同一个团队。新入会的官方要求包括法人实体、通常须提供 D‑U‑N‑S（政府机构例外）、有权代表公司签约的申请人、启用双重认证的 Apple 账号、工作联系方式、公司域名邮箱和可访问的公司网站。标准费为每会员年度 99 美元，当地币种价格和符合资格的减免以注册页为准。组织 Account Holder 可申请 Developer ID Application 证书，手动流程提交 CSR、在本机安装证书并保有对应私钥。站外公开发布使用该证书签名并办理公证。Apple 公示页面未列这些步骤的单独申请费。[加入 Apple Developer Program](https://developer.apple.com/programs/enroll/) · [证书入口，需登录](https://developer.apple.com/account/resources/certificates/list) · [Developer ID 办理步骤](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/)
2. **macOS 本机 Touch ID 和钥匙串。** 本机已有的公司 Developer ID Application 证书已吊销。由团队创建新证书后，在 Profiles 中为 Mac 应用 `app.gcsa.aegis` 生成与新证书匹配的 Developer ID 描述文件，核对它授权的钥匙串组覆盖 `<TeamID>.app.gcsa.aegis.webauthn`。把描述文件的 Base64 值配置到正式签名作业的 `AEGIS_MACOS_TOUCH_ID_PROFILE_BASE64`。在有 Touch ID 的 Mac 上创建一条测试凭据，退出浏览器，重新打开并用同一凭据登录。已有凭据的升级也应单独验证。Apple 未列本机钥匙串专项申请费。[Apple 描述文件入口，需登录](https://developer.apple.com/account/resources/profiles/list) · [配置钥匙串访问组](https://developer.apple.com/documentation/xcode/configuring-keychain-sharing)
3. **macOS 浏览器代表任意网站调用 Apple 通行密钥。** 组织 Apple Developer 账号的 **Account Holder** 提交专用权限申请。Apple 要求应用能作为浏览器使用，声明 HTTP/HTTPS，启动后能输入网址、搜索或选择书签，按预期导航并呈现网页。建议准备 Team ID、Bundle ID、产品网址、可验证构建、打开第三方站点的录屏和使用场景。获批后将 `com.apple.developer.web-browser.public-key-credential` 纳入相应 App ID、授权文件及正式签名；浏览器还需按系统流程征得用户许可。页面未列单项费用或固定时限。[macOS 浏览器通行密钥表单](https://developer.apple.com/contact/request/macos-browsers-passkeys/) · [资格与要求](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.web-browser.public-key-credential) · [用户授权流程](https://developer.apple.com/documentation/authenticationservices/authenticating-people-by-using-passkeys-in-browser-apps)
4. **iOS / iPadOS 默认浏览器。** 用 iOS 专用表单请求 `com.apple.developer.web-browser`，核对 HTTP/HTTPS、启动入口、网页呈现和受限权限要求。建议备齐生产 Bundle ID、Team ID、可审查构建及演示步骤。用户仍可自行选择默认浏览器。Apple 明确说明，从 iOS / iPadOS 16.4 起，具备该 entitlement 的 WKWebView 浏览器支持网页通行密钥自动填充。公开页未列单项费用。验收时用正式签名真机对一个独立网站完成创建和登录。[iOS 默认浏览器表单](https://developer.apple.com/contact/request/default-browser-entitlement/) · [资格要求](https://developer.apple.com/documentation/xcode/preparing-your-app-to-be-the-default-browser) · [iOS 16.4 说明](https://developer.apple.com/documentation/ios-ipados-release-notes/ios-ipados-16_4-release-notes)
5. **FairPlay 只在提供自有内容服务时申请。** 如果 GCSA 持有内容权利或许可，并自行向消费者提供流媒体服务，准备生产部署时由 Apple Developer Program 的 Account Holder 申请制作 FairPlay Streaming 凭据。Apple 明确排除代表内容方代申请的第三方账号。建议备好服务网址、内容来源和权利证明、HLS 播放及密钥服务器实现、生产负责人。浏览器访问第三方视频服务的常规验收可以直接使用内容方的合法测试流和授权。Apple 的公开页未列 FairPlay 生产凭据的单项收费。[FairPlay 生产凭据申请](https://developer.apple.com/contact/fps/) · [资格、SDK 及测试资料](https://developer.apple.com/streaming/fps/)

## 四、Android 通行密钥与 Windows Hello

**Android 14 及以上。** 普通 App 登录自家服务通常使用默认来源。浏览器代表外部网站调用 Android Credential Manager 时需要指定网站来源，凭据提供方按浏览器包名和签名判断是否授权；第三方提供方可采用自己的名单。Google 密码管理工具要求预先审核。公开名单当日有 73 个 Android 条目，含 Chrome，未找到项目包名 `com.gcsa.aegis`。[Android 官方说明](https://developer.android.com/identity/sign-in/privileged-apps) · [凭据提供方的验证方式](https://developer.android.com/identity/sign-in/credential-provider) · [Google 当前名单](https://www.gstatic.com/gpm-passkeys-privileged-apps/apps.json)

**Google 表单的必填资料**包括官方应用名、Play 链接或可下载 APK（受限下载提供访问说明）、所有申请包名、各包实际分发签名证书的 SHA‑256 和对应构建类型、组织名称和通用邮箱、隐私政策与服务条款链接、经办人姓名、职位和邮箱、应用用途、第三方通行密钥使用理由、隐私和安全实践。组织和个人电话标为选填。使用 Play App Signing 时请核对用户最终收到的签名证书指纹。Google 写明通常争取在十个工作日内回复，补充审查可能更久，未公布申请费。建议附上可操作的第三方网站注册与登录演示。[Google 密码管理工具特权申请表](https://docs.google.com/forms/d/e/1FAIpQLScRuk9tTg0QPfSWl9SbpbIorX8xx2FCXlmoUYftCX2MxG4qyg/viewform)

**旧 Android 或无 Google Play 服务的设备。** 浏览器指定来源的上述 Credential Manager API 从 Android 14 开始生效，旧版 Chromium 路径可能依赖 Google Play services 的特权 FIDO2 API。无 GMS 的设备不能依赖 Google 的接口或其名单获得同等功能。若要支持当地系统或第三方凭据商，须单独核实目标设备、Android 版本、供应商接入条件和浏览器实际支持。[旧版特权 FIDO2 接口](https://developers.google.com/android/reference/com/google/android/gms/fido/fido2/Fido2PrivilegedApiClient) · [Android 浏览器来源要求](https://developer.android.com/identity/sign-in/privileged-apps)

**Windows。** Windows 10 1903 起提供 Win32 WebAuthn API，可使用 Windows Hello 或外部 FIDO2 安全密钥。微软在 API 文档中面向 Windows 应用开发者公开该接口，未列浏览器专项申请或按次费用。设备需配置可用的 PIN 或生物识别等 Hello 验证方式。用同一 HTTPS 测试站记录系统版本、可用性查询、注册以及关闭浏览器再登录的结果。较新的跨设备和第三方凭据商能力按 Windows 版本另验收。[Windows WebAuthn 官方概述](https://learn.microsoft.com/en-us/windows/security/identity-protection/hello-for-business/webauthn-apis) · [Win32 API 入口](https://learn.microsoft.com/en-us/windows/win32/webauthn/-webauthn-portal)

**用手机扫码登录。** 支持跨设备通行密钥时，电脑可以显示二维码，手机用已有通行密钥完成验证。Google 与 Microsoft 的使用说明要求设备靠近并打开蓝牙来确认近距离，公开流程未列单独的“扫码许可证”或按次费用。电脑与手机的系统版本、浏览器是否接入这条系统流程、蓝牙可用性和目标网站均需实测。macOS 应用自行访问蓝牙时，还要按 Apple 的隐私要求提供用途说明。[Google 跨设备使用场景](https://developers.google.com/identity/passkeys/use-cases) · [Microsoft 通行密钥排查](https://support.microsoft.com/en-us/accounts-billing/security/troubleshoot-signing-in-with-a-passkey) · [Apple 蓝牙用途说明](https://developer.apple.com/documentation/bundleresources/information-property-list/nsbluetoothalwaysusagedescription)

## 交给发布负责人的材料

建议把每项申请的负责人、法律主体、目标产品与版本、地区、授权覆盖、收费及申报方式、审批人和书面回复放在团队受控位置。审核方通常需要 APK、证书指纹、申请 CSR 或演示资料。签名私钥、开发者账号密码和真实用户通行密钥由团队自行保管。正式能力以目标发布包的实测为准，分别验证非加密视频、正版授权的受保护视频、网站通行密钥注册与二次登录。

# Android 本站指纹防护与通行密钥

## 本站指纹防护

普通网页打开「网站控制 → 本站设置与权限 → 本站指纹防护」。跟随全局采用原有的站点防护周期。本站固定跨浏览器重启保持相同结果。每次启动随机在同一次浏览器进程中保持稳定，下次冷启动重新生成。本站关闭仅对选定主机关闭防护。全局关闭和整站暂停仍有优先权。[Android 四档实现](../../apps/browser/patches-android/0395-integrate-validated-site-settings.patch)

386 已在 Pixel 和专用模拟器从正常菜单逐档保存。两台设备分别用同一张 64 × 64 像素测试图，对比网页和专用 Worker 的真实读取结果，最后恢复测试站跟随全局。模拟器初始全局开关关闭时还测得原图，临时开启后完成四档测试，并将全局开关恢复为关闭。Pixel 全程保留用户原有的全局设置。

| Pixel 386 的操作 | 网页哈希前八位 | Worker 哈希前八位 |
| --- | --- | --- |
| 跟随全局 | `8b4c62e7` | `8b4c62e7` |
| 固定，首次与冷启动后 | `a18f2468` | `a18f2468` |
| 每次启动随机，首次与刷新后 | `230366be` | `230366be` |
| 每次启动随机，下次冷启动 | `ed13d5b5` | `ed13d5b5` |
| 本站关闭 | `99a3a9a4` | `99a3a9a4` |
| 关闭期间访问同父域另一主机 | `8b4c62e7` | `8b4c62e7` |
| 本站恢复跟随全局 | `8b4c62e7` | `8b4c62e7` |

387 在同一 Pixel 和专用模拟器再次通过全部四档检查，每台设备采集 13 组网页与 Worker 回读。两台设备覆盖安装，并从设备读回相同的 APK，SHA‑256 为 `97715ffdab16e07cc004c2cf9394ed7759f8326238b5e6f4b53d956be679aca5`。

## 网页指纹登录与通行密钥自动填充

对照设备为 Pixel 9 Pro Fold，Android 17。Chrome 版本为 158.0.8127.107，Google Play 服务为 26.48.32。两个浏览器均访问同一回环测试网站。注册要求可发现的本机通行密钥和用户验证。自动填充使用标有 `autocomplete="username webauthn"` 的登录框，等待网站服务器验证签名。

385 已有 Android 的浏览器来源权限。两项网页能力查询都返回 false，点击创建后网页收到 `NotAllowedError`，同一请求时段内 Google Play 服务报告 `FIDO2_PRIVILEGED_API / RESTRICTED_PROFILE`。同机 Chrome 两项查询均返回 true，并进入由 Android 显示的系统验证框。验证框标出本次测试账号、网站和 Google 密码管理工具，要求机主触摸指纹传感器。

387 将支持的可发现网页凭据请求交给 Android Credential Manager，保留浏览器校验的网站来源和系统提供方的身份检查。测试手机已经授予指定网页来源和查询候选凭据的系统权限。默认 Google 提供方的可用性仍通过实际接口查询。[Android 系统凭据改动](../../apps/browser/patches-android/0395-integrate-validated-site-settings.patch)

| 同机同站实测 | Aegis 387 | Chrome 158.0.8127.107 |
| --- | --- | --- |
| 本机验证器、通行密钥自动填充查询 | false、false | true、true |
| 为测试账号创建通行密钥 | 系统收到实际请求，返回 `TYPE_NO_CREATE_OPTIONS`，网页收到 `NotReadableError` | 系统弹框显示测试账号、来源和 Google 密码管理工具，并要求触摸指纹传感器 |
| 登录框自动填充 | 发起条件式请求并点入登录框，未取得测试账号的签名 | 同一站点已发起条件式请求、点入登录框；尚需机主完成测试密钥注册，再选择该密钥验签 |
| 点击普通登录按钮 | 发起取凭据请求，网页收到 `NotAllowedError`。测试账号此时尚未完成注册 | 尚未取得该账号的登录签名 |

系统没有在 `TYPE_NO_CREATE_OPTIONS` 中给出具体原因。本轮观察到的是当前 Pixel、默认 Google 密码管理工具以及该测试来源的结果。Google 的浏览器审核仍是正式接入该提供方的前置条件。授权后的注册、跨浏览器取用同一凭据，以及自动填充后的服务端验签仍需在真机复测。

Google 的公开名单在 2026 年 12 月 10 日列出 73 项，其中包含 Chrome，未列出 `com.gcsa.aegis`。浏览器向系统指定网站来源时，凭据提供方校验浏览器的应用身份；其他凭据提供方可以采用自己的审核规则。[Android 的浏览器要求](https://developer.android.com/identity/sign-in/privileged-apps) · [Google 公开名单](https://www.gstatic.com/gpm-passkeys-privileged-apps/apps.json)

### 构建与回归

387 的 APK 编译、增量复构、签名校验和设备包体回读通过。安装前复核了 Chromium、V8 及依赖共 181 棵输入树。66 项 Android 发行脚本测试、22 项平台与设置测试以及打包保护测试通过。凭据请求模式的 7 个 JVM 测试分别在 Android API 29 和 37 通过，共 14 次。另一次尝试在纯 Java 测试环境运行需要原生 Chromium 测试库的 35 个请求测试，在初始化时缺少 JNI 动态库，本轮没有取得这 35 项的通过结果。

### Google 申请材料

| 表单字段 | 本项目资料 |
| --- | --- |
| 应用、包名和用途 | Aegis Browser，`com.gcsa.aegis`。用户在浏览器中访问第三方网站，由系统密码管理工具创建或选择该网站的通行密钥，并在设备上完成用户验证。 |
| 验收与正式分发证书 | 当前验收签名 SHA‑256 为 `32:A2:FC:74:D7:31:10:58:59:E5:A8:5D:F1:6D:95:F1:02:D8:5B:22:09:9B:80:64:C5:D8:91:5C:61:DA:D1:E0`。正式分发请填实际下发给用户的签名证书。 |
| 项目方提供 | 可供审核的 APK 或 Play 下载地址、正式组织名称和联系人、组织邮箱、适用于 Android 的隐私政策及服务条款、发布渠道和安全实践说明。 |

Google 未公布单项申请费。表单、证书适用范围以及旧版 FIDO2 渠道的差异见申请说明。[Google 官方申请表](https://docs.google.com/forms/d/e/1FAIpQLScRuk9tTg0QPfSWl9SbpbIorX8xx2FCXlmoUYftCX2MxG4qyg/viewform) · [项目的四平台授权说明](../development/macos-media-cross-platform-approvals.zh-CN.md)

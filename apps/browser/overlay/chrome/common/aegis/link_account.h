// 桌面账号 WebUI 和原生控件共用的导航入口与未同步的 Profile 偏好键。
#ifndef CHROME_COMMON_AEGIS_LINK_ACCOUNT_H_
#define CHROME_COMMON_AEGIS_LINK_ACCOUNT_H_
namespace aegis::link {
inline constexpr char kDeferredStartup[] = "aegis-deferred-first-run";
// 独立代理页面不载入同步脚本，原生消息按完整路径隔离。
inline constexpr char kProxyPage[] = "chrome://settings/aegisProxy";
// 前台管理在原生设置中展示，旧账号文档继续持有首启、后台和退出流程。
inline constexpr char kSettingsPage[] = "chrome://settings/aegisLink";
inline constexpr char kPage[] = "chrome://aegis/account.html";
inline constexpr char kBackgroundPage[] = "chrome://aegis/account.html#autosync";
// 回执校验失败后提供手动重试；恢复页不能自动重新发起登录。
inline constexpr char kLoginRecoveryPage[] = "chrome://aegis/account.html#login-recovery";
// 未到达登录表单时，仅展示本地重试入口，不访问错误站点的会话接口。
inline constexpr char kLoginUnavailablePage[] =
    "chrome://aegis/account.html#login-unavailable";
// Chromium 的单例标签匹配会忽略片段，用查询区分各菜单入口。
inline constexpr char kPortalProfilePage[] =
    "chrome://aegis/account.html?view=portal-profile";
inline constexpr char kSignoutPage[] = "chrome://aegis/account.html?view=signout";
inline constexpr char kWelcomePage[] = "chrome://aegis/account.html#welcome";
inline constexpr char kWelcomePending[] = "aegis.link.welcome_pending";
// 仅保存各门户账号的模式和入站 ID，绝不保存协议凭证。
inline constexpr char kProxyChoices[] = "aegis.link.proxy_choices";
// 仅在当前 Profile 保存系统加密设备种子、OPAQUE 防降级标记和按账号隔离的同步选择。
// 此字典不参与账号资料同步。已有种子不能代替用户同意。
inline constexpr char kVaultDevices[] = "aegis.link.vault_devices";
// 当前门户的公共域名规则，独立于账号和同步集合。
inline constexpr char kProxyRuleCache[] = "aegis.link.proxy_rules";
inline constexpr char kLocallyUnlinked[] = "aegis.link.locally_unlinked";
inline constexpr char kEmail[] = "aegis.link.email";
// 仅作本机头像菜单的展示缓存，授权仍以真实门户会话为准。
inline constexpr char kDisplayName[] = "aegis.link.display_name";
inline constexpr char kWelcomeSeen[] = "aegis.link.welcome_seen";
inline constexpr char kFolders[] = "aegis.link.folders";
}  // namespace aegis::link
#endif

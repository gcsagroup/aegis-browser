# Windows 产品安装身份

从 086 内部候选起，Aegis 使用独立的安装目录、用户资料和系统注册身份，避免覆盖原版 Chromium。以下标识属于长期产品身份，不能随版本号、构建时间或机器变化。

桌面地址栏使用 `aegis://` 显示内置页面，例如 `aegis://settings/aegis` 和 `aegis://downloads/`。输入或从书签打开旧的 `chrome://` 地址，会显示对应的 Aegis 地址并保留原路径、查询和片段。单独输入 `aegis://` 或 `chrome://` 时，默认目标为版本页。WebUI 的实际来源、权限判断和页面内链接继续使用 Chromium 的原生协议。

浏览器界面使用短名称 **Aegis**，Windows 安装和卸载使用产品全名 **Aegis Browser**。以下安装、资料与策略标识用于读取已有用户资料和管理策略。

- 用户级安装：`%LOCALAPPDATA%\GCSA Aegis\Application\chrome.exe`。
- 系统级安装：`%PROGRAMFILES%\GCSA Aegis\Application\chrome.exe`，实际位置遵循 Windows 安装模式。
- 默认资料：`%LOCALAPPDATA%\GCSA Aegis\User Data`。
- 快捷方式名称：`GCSA Aegis`；应用标识：`app.gcsa.aegis`。
- HTML/PDF 注册前缀：`AegisHTM`、`AegisPDF`；直接启动协议：`aegis`。
- Windows 管理策略：`Software\Policies\GCSA Aegis`。生成的策略模板与运行时使用同一路径；macOS 策略模板沿用实际 Bundle ID `app.gcsa.aegis`。

## 桌面应用图标

桌面个人资料选择器、首次启动、版本页及其他标识浏览器的界面使用安装器的蓝底应用图标。需要 SVG 的页面在构建时从安装器共用的 256px PNG 生成，工具栏和标签页从正式应用图标的对应像素尺寸取图。更新图稿后可运行 `python apps/browser/scripts/windows-uninstall-branding_test.py <Chromium源码目录> <Windows构建输出目录>` 核对成品资源。

默认浏览器弹窗和通知也从应用图标取图，Windows 内层安装程序与浏览器共用同一个 ICO。地址栏、菜单和任务管理器的单色位置使用可跟随主题变色的 Aegis 盾牌。运行 `python apps/browser/scripts/desktop-product-icons_test.py` 可核对各尺寸矢量、WebUI 蒙版及其资源引用。

## 服务身份

| 用途 | 固定 GUID |
| --- | --- |
| Active Setup | `43A39D18-33E1-5306-B967-2CE20EC76C03` |
| 通知激活 | `FF8EF761-F35A-5216-AB8D-6AC4DD060FA6` |
| 提权服务类 | `1A5BB399-46A8-5B7C-A32F-89533013FB7C` |
| 提权接口及类型库注册 | `BB19A0E5-3C2F-5D8D-A376-B9EFFDD77FFE` |
| 跟踪服务类 | `7EF1162A-E1E3-53B9-ADFD-C3F61A33CFC4` |
| 跟踪接口及类型库注册 | `E0B03E2D-A44C-5C6A-A66A-13B39AF883E5` |

沙箱也使用独立 SID 前缀，保留原有隔离规则。Aegis 不注销原版 Chromium 的历史跟踪接口。接口 UUID 通过 Chromium 自带的 MIDL 映射同步到头文件、代理与类型库；保留首字段顺序，继续执行代理桩一致性检查。

070 是旧的 Windows 构建基线，其 Chromium 目录与注册不能直接视为 Aegis 升级对象。本批不自动迁移、覆盖或删除 Chromium 资料。测试包、正常产品安装和已有 Chromium 必须分别核对。

## 验证边界

桌面构建先按原消息 ID 匹配翻译，再输出产品显示名。以下回归使用已应用补丁的 Chromium 源码，生成并读回英语、简体中文、香港繁体和台湾繁体语言包，核对密码导入导出、产品菜单、自定义面板及关于页面的标题。

```bash
python3 apps/browser/scripts/grit-password-locales_test.py \
  /path/to/chromium/src /path/to/test-output/password-locales
```

该回归验证资源生成和译文查找。实际 Windows 包仍需执行 `windows-uninstall-locales_test.py` 及原生界面验收。

已通过策略源码生成器 14 项测试、策略模板 185 项测试，以及 x86/x64/ARM64 六组 MIDL 输出映射检查。这些结果不能替代 Windows 原生编译、安装、通知、服务权限和与 Chromium 共存验收；后者须在实际 Windows 包完成后执行。

# 助手网络部署与排障

本记录对应固定 Node 24.22.1 / 内置 Undici 7.30.1 和当前公司模型适配器。模型与 Token 计数请求由独立 Node Host 发出；网页导航由 Chromium 负责。两者不保证使用相同的代理、证书信任或 DNS 路径。

## HTTP 代理与绕过地址

在启动 Aegis 的 PowerShell 中设置需要的配置，再启动开发版；已有 Host 需要重启才能取得新的环境。以下只是配置示例，不会修改系统代理：

```powershell
$env:NODE_USE_ENV_PROXY = '1'
$env:HTTP_PROXY = 'http://127.0.0.1:7890'
$env:HTTPS_PROXY = 'http://127.0.0.1:7890'
$env:NO_PROXY = 'localhost,127.0.0.1,[::1]'
```

按实际服务地址补充需要直连的域名。不要把企业内网或本机模型服务无意送到外部代理。不要在诊断输出中打印带凭据的代理 URL。

- 本机实测：仅设置 `HTTP_PROXY` 而没有 `NODE_USE_ENV_PROXY=1`，模型请求仍直连；启用后确实经过本次受控代理。
- HTTP 代理、带认证的 HTTP 代理、HTTPS 目标经 HTTP CONNECT 均完成实际 Host/Client 检查；代理凭据未送到目标模型服务。
- 当前内置运行时的 IPv6 回环绕过需要 `NO_PROXY=[::1]`；单写 `::1` 在本次测试中未绕过代理。不要据此全局改写其他应用的 `NO_PROXY`。
- `HTTP_PROXY=socks5://...` 在当前内置 fetch 路径不可用。本阶段未增加 SOCKS 适配器。
- 原生启动入口主动清除 `NODE_OPTIONS` / `NODE_PATH`，防止继承预载入代码。请使用上面的专用环境变量，不通过 `NODE_OPTIONS=--use-env-proxy` 配置。

这些结论覆盖本次受控代理与模型适配器，不等于已经验证每一种搜索 SDK、PAC、VPN、TUN、透明代理或 Windows 系统代理组合。[Node 官方企业网络说明](https://github.com/nodejs/learn/blob/main/pages/http/enterprise-network-configuration.md)也要求显式启用环境代理。

## 企业证书

仅在已经核对证书来源时，通过 `NODE_EXTRA_CA_CERTS` 指定 PEM 文件，并重启 Host：

```powershell
$env:NODE_EXTRA_CA_CERTS = 'C:\Company\Certificates\company-ca.pem'
```

自签测试服务不受信任时请求被拒绝；显式信任本次 CA 后，直连和经代理均可用。没有关闭 TLS 校验，也没有修改 Windows 证书库。系统证书自动继承、证书轮换及真实企业代理仍需部署环境验收，不能从这个本机测试推断全部可用。

## 反向代理路径与完整输入计数

可信模型配置的 `baseURL` 应指向实际 OpenAI 兼容 API 挂载点，例如 `https://model.example/gateway/v1`。同一代理必须将以下两条路由转发到对应服务：

| 操作 | 实际路径 |
| --- | --- |
| 完整输入计数 | `/gateway/tokenize` |
| 模型生成 | `/gateway/v1/chat/completions` |

根路径 `/v1` 对应 `/tokenize`；既有非 `/v1` 自定义路由仍使用原来的根 `/tokenize` 合同。程序不探测其他路径，也不跟随计数端点重定向。部署应显式提供该接口。

计数失败、返回登录 HTML、格式不合法或容量不足时，不发送生成请求；不通过估算放行。预算仍按最终完整输入、服务上下文上限和既有安全余量计算，不将本轮修复变成固定输出上限。

## 失败后的处理

界面根据 DSH 的正式错误码区分访问拒绝、限流、服务不可用、连接中断及其他请求失败，不展示原始提供方错误正文。部分回答保留。`PI_AI_ERROR` 可能发生在计数或生成阶段，不能单凭此码归责网络、模型计算或证书。

请求失败后可以修正配置，在原会话继续；修改启动环境需要重启 Host。恢复不会自动重发上一条问题，也不承诺恢复服务端已中断的生成。持久化历史和新一轮完成需要分别核对。

诊断时记录会话/轮次、正式停止原因、计数与生成是否实际发出、首块和断流时间；凭据、完整环境变量和私有消息不进入公开反馈。本轮未增加重试或放宽超时。详细覆盖与未验收项见[鲁棒性审查](reviews/2026-11-13-network-robustness.zh-CN.md)。

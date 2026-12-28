# Aegis iOS 手动签名交付恢复 SDD · 首版

基线上游 `main` commit `128388f25a4d30576d28888ff6b2d811fd267f87`，tree `1f6f6580bc5755e61970ab1cbab08d059ad228d4`。首版覆盖 Alpha、Beta、Release 的受保护手动签名 TestFlight 交付。仅限内测的包使用 **Alpha**。Beta 与 Release 使用 Apple 的 `APP_STORE_ELIGIBLE` 受众，外测分发、提审、GitHub 发布各自继续使用原有入口和准入。

## 操作与版本

在上游 `main` 从 **Package and upload / manual** 开始，选择 Alpha、Beta 或 Release。中断后在 Simple 选择 **恢复交付**，输入版本、整数 build、首次占号的 GitHub run ID。产品、受众、目录种类和签名机从原占号记录核对。重复查看 Apple 状态仍可使用 **Status / Wait**。

每次尝试记录 UTC、GitHub run/attempt、源码 SHA/tree、构建受众和适用的输入摘要。占号按应用、平台、版本和整数 build 共用同一键。三份 bundle 的版本、IPA 文件名始终使用正式整数，例如 `Aegis-alpha-1.1.0-39-ios.ipa`。UTC 和执行身份只用于按次归档及回执。[Apple 构建识别说明](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/)

## 恢复判定

| 已查明的状态 | 处理 |
| --- | --- |
| Apple 的精确 build 与原上传关联，IPA SHA-256 匹配且 Apple 已报告有效和可用 | 返回原交付与 Apple 状态。处理状态与内测可用性分别报告。 |
| 有 `upload-start`，或 Apple 已有同号 build/upload | 只读对账。Apple 暂时无记录时做限时查询。Apple 报告失败后用新号交付修复版。 |
| 原签名包存在，上传从未开始 | 在原机重验原 producer、IPA/dSYM/manifest、签名、受众和适用输入。Apple 同号空闲后原子写唯一上传意向，再发送原 IPA。 |
| 原归档已终止，无原包或半写导出，GitHub 作业清单能证明未上传，Apple 同号空闲 | 以同一源码与同一输入竞争一次同号重建。原任务迟到时重新核对所有者。 |
| 有完整原包，封存回执缺失 | 重验原包后补记封存。证据不完整时保留现场。 |

原签名 Mac 按 `VERSION/BUILD/UTC-runID-ATTEMPT/package/` 保存原包。续跑按占号记录里的 runner 名和机器专属标签调度，进入作业后核对本机身份。Private Alpha 保留在原专用签名机，重新核对受保护的节点和实时额度。Beta 外测保留原密文批准和验签。普通包上传前还需核对原生产与封存作业及有效的不可变 Actions 工件。缺失时保留原签名 IPA 并阻止上传。重新归档仍需通过 GeoSite 时效检查，原包续传与对账不受该检查约束。后续 GitHub 发布还需成功上传及独立 Apple 状态证据。

归档失败、并发抢占、已签原包续传、丢回执只读对账都用隔离夹具验证。历史 (34)/(37)/(38) 用于离线回放。真实签名机及 Apple TestFlight 由另行批准的新测试号验收。

# Aegis iOS 内测 Beta 发布 SDD · 首版

**状态**　首版候选，2026-12-05。实现基线为上游 `main` 的 `128388f25a4d30576d28888ff6b2d811fd267f87`。首版覆盖受保护、手动签名、仅供 TestFlight 内测的 Beta。

## 1. 三条规则

| 规则 | 首版决定 | 操作者能做什么 |
| --- | --- | --- |
| ① 构建号准入 | 按应用、平台、版本和整数 build 占号。开始归档前检查本地占用；准备上传时再核对 Apple。 | 本地已签名但尚未上传，是正常的“待上传”状态。重复请求会指出原任务或原包。 |
| ② 归档前占号 | 保留现有 `export-start`。每次归档单独记时间戳和 run ID。原归档失败且证据完整时，允许同一交付同号再归档一次。 | 类似 `(37)` 的 Xcode 超时可以恢复，旧失败记录仍可查。 |
| ③ 上传原包 | 签名包保存在原签名 Mac，上传按清单 SHA-256 选取。一个 build 只允许一个上传意向。 | 上传步骤尚未开始时，可在新的 run 中取原 IPA 继续；已开始则查询 Apple。 |

**操作入口只有一个增量。** 正常发布仍点现有的 `Package and upload`。中断时点Simple 中的 **恢复内测 Beta**，输入版本、build 和原 run ID。系统根据证据选择同号重建、上传原包或只读查询。已有 `Status / Wait` 继续使用。首版保留人工指定 build 的习惯。

## 2. build 与归档时间戳怎么用

以假设的 `1.1.0 (39)` 为例。首次归档占住 `1.1.0/39`；恢复产生第二个目录，两次尝试共用一个正式 build。

```text
1.1.0/39/20261205T110512Z-run12345-1/    首次归档，失败
1.1.0/39/20261205T111904Z-run12370-1/    恢复归档，成功
  package/
    Aegis-beta-1.1.0-39-ios.ipa
    Aegis-beta-1.1.0-39-ios.app.dSYM.zip
    ios-manifest.json
    ios-manifest.json.sha256
```

UTC 时间戳用于查找，run ID 和 attempt 用于区分同一秒内的任务。**上传时只取目录里的原 IPA**。主应用、Safari 扩展、分享扩展从归档起就使用版本 `1.1.0` 和 `CFBundleVersion=39`。无需裁剪包内版本、修改 Info.plist 或重新签名；上传前复算的 IPA 摘要必须与封存清单一致。Apple 从 app bundle 读取构建身份。[Apple 构建识别说明](https://developer.apple.com/help/app-store-connect/manage-builds/upload-builds/)

## 3. 点“恢复”之后怎么判断

按以下顺序处理。表里“同一交付”指应用、版本/build、源码 SHA/tree、内测受众和已批准的加密节点清单摘要均匹配。节点换了，即使源码相同，也应使用新 build。

| 查到的事实 | 首版动作 |
| --- | --- |
| Apple 已有可关联到本次上传回执的精确构建，已 `VALID`、未过期、仅限内部且可内测 | 返回原交付与 Apple 回执。重复点击不再编译或发送。若同号 Apple 构建来源不同或无法核实，只显示冲突。 |
| 本地已有 `upload-start`，或 Apple 已有同号进行中的上传 | 只做 Status/Wait。即使 Apple 暂时查不到，也保留原记录。Apple 明确 FAILED 时显示失败原因；首版用新号交付修复版。 |
| 已封存原包，上传没有开始 | 在原机验证包、签名、节点批准和清单。确认 Apple 同号没有 build 或 upload 后，登记唯一上传意向，再发送原 IPA。Apple 不可读时继续保留“待上传”。 |
| 原归档已终止，没有完整原包，所有可能上传的步骤均未执行，无上传意向，Apple 也没有同号记录 | 对相同输入开放一次同号归档恢复。原任务失联但仍可能运行、job 数据不完整、已有半写包尚未核实等情况，转人工核对。 |
| 有完整签名文件但缺封存回执 | 先凭原 producer、清单、文件摘要和签名补验；能证明是原包才补记封存。证据不足时保留现场，不另建同号包。 |
| 尚有活跃任务、输入已变化、恢复归档已用完，或状态互相矛盾 | 返回原任务、差异或缺失证据。首版不自动换号，也不删除账本。 |

Apple 允许对明确 FAILED 的上传修复后复用 build。首版选择修复版用新号，可以沿用现有每个 build 一条 `upload-start` 的实现；以后确有频繁需求，再设计同号多次发送。[Apple 上传状态说明](https://developer.apple.com/help/app-store-connect/reference/app-uploads/build-upload-statuses/)

## 4. 用现有发布系统实现

**占号和并发。** 沿用原始 allocation key、`export-start` 和现有工作流并发组。首次占号时补记源码、受众、节点密文摘要及原 run。恢复沿用仓库已有的 create-only 写法，为原 build 创建一个固定键的恢复记录，绑定原 run 和获准的恢复 run。两个恢复请求抢同一个键，只有创建成功且读回一致的一方能归档。时间戳不参与抢占。旧 run 必须已终止；每次封存或发送前重读当前所有者，旧 run 的迟到结果不能生效。工作流的并发范围须覆盖完整打包、上传任务与恢复入口。若读到账本和实际运行状态不一致，停止写入。[现有占号实现](../../../scripts/release/product_delivery.py) · [现有恢复判定](../../../scripts/release/ios-action.py)

现有工作流在打包前把 Apple 的“同号未用”设为硬前置。首版将这项硬检查移到发送前，打包前成功查到冲突时仍提前提示。历史运行扫描对当前获准的恢复只接受能核实的未发送证据，其他未知上传继续阻止发送。

**归档与保管。** 原签名 Mac 先写私有临时目录，核对 IPA、dSYM、原始清单、三个 target 的版本和 UUID，再将完整目录原子移入按尝试命名的位置，写入封存回执。回执至少含原 run/attempt、build、源码、节点密文摘要、manifest/IPA/dSYM 摘要和私有目录引用。任务结束只清理临时副本；待上传原包跨 run 保留。交付完成并确认取回后，按私有存储的保留期限清理，清单摘要与回执继续保留。封存回执写入前中断，按第 3 节补验。首版只支持原签名 Mac，包丢失或被篡改时报告原因；私有 IPA、节点和设备授权材料不进入公共 Actions artifacts。[现有签名与私有交接](../../../docs/development/ios-delivery-actions.md)

**上传与回执。** 常规发布和恢复上传共用现有受保护的 Store 环境。保留操作者、当前上游源码、签名、`INTERNAL_ONLY`、节点清单批准及适用的额度检查。恢复可引用原 producer run，上传 run 单独记录。先核对原包，再读取 Apple 的精确 build 和全部同号 upload。唯一 `upload-start` 必须在调用 Apple 之前持久化。一旦有意向，后来的任务只能对账；即使签名机在登记后、发送前断电，也不自动重传。Apple 构建可内测与上传记录的处理状态分别呈现。用 Apple build 与 upload 的关联和 Apple 返回的 IPA SHA-256 核实交付；Apple 缺少摘要时保留无法核实的状态。[现有工作流](../../../.github/workflows/ios-delivery.yml) · [现有上传日志](../../../fastlane/lib/stores.rb)

**兼容历史。** 新规则用于启用后登记的内测 build。旧记录可用于只读诊断，缺少输入摘要或运行证据时不自动接管。其他渠道继续使用原占号键，不能绕过已存在的占用。首次发布只涉及发布脚本与工作流；无需修改 Aegis App、节点协议或设备授权机制。

## 5. 用真实案例和回归验收

| 场景 | 验收结果 |
| --- | --- |
| `(34)` 旧任务取消，无法证明旧包配置与后来的 7 节点相同 | 显示历史占号和取消记录；拒绝把旧任务当成同一份交付。 [原任务](https://github.com/gcsagroup/aegis-browser/actions/runs/47499113841) |
| `(37)` 同类故障：Xcode 在归档前超时 | 用新格式的模拟记录回放：同输入、所有 job 已终止、无封存包和上传，准许一次同号重建。两个恢复请求同时到达，启动归档次数为 1。 [历史故障](https://github.com/gcsagroup/aegis-browser/actions/runs/47504441705) |
| `(38)` 已交付，Apple build 为 VALID/内部可测，upload 仍显示 PROCESSING | 返回原 IPA、dSYM、manifest 和 Apple 回执；新增归档 0 次、上传 0 次。 [构建记录](https://github.com/gcsagroup/aegis-browser/actions/runs/47509552366) · [Apple 回执](https://github.com/gcsagroup/aegis-browser/actions/runs/47511186623) |
| 签名后 Store job 未启动；恢复时又遭遇 Apple 查询超时 | 原包保留。恢复查询成功后只发送同一 SHA-256 的 IPA；编译次数不增加。 |
| 同秒创建两次尝试、旧任务迟到、节点轮换或清单被替换 | 目录可区分；旧任务不能封存或上传；输入或摘要不匹配时实际传输次数为 0。 |
| 上传后网络断开，Apple 先返回 NOT_FOUND 再返回 VALID | 持续对账。连点恢复也只有原来一次传输；等待超时提供最近查询时间和结果。 |

**落地顺序。** 先用离线夹具跑通决策表、并发接管和丢回执回归；再把本机私有原包交接接入同一个恢复入口。上线验收使用一个另行批准的新测试号，验证实际签名、原包恢复、单次上传和 Apple 内测回执。本 PR 的隔离回归使用模拟 GitHub 和 Apple 响应。真实签名机、TestFlight 上传和内测可用性留待另行批准的新测试号验收。

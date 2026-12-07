# macOS Access product Phase 1 — five-step evidence pack

Acceptance: `docs/plans/access-product-phase1-acceptance.zh-CN.md` (B2 + B4).  
Feat: P-mac-6. Parent epic: upstream #98 / fork tracking #110.

## Status

This directory is the **pack scaffold**. Until a launchable macOS build fills
artifacts under one candidate SHA, product status stays `NOT_RUN`. Overlay
unit drills and CI green must not be upgraded to PASS.

Exit criteria for this pack: **P-mac-1 + 2 + 3 + 5 + 6**. P-mac-4 (DEV
ALLOW/BLOCK panel) is out of scope for the exit claim while unfinished.

## Correlation ID

Format (see `correlation.md`):

```text
aegis-mac-p1/<candidate8>/<run_id>/<step>
```

Steps: `on` | `load` | `fault` | `recovery` | `off` (B2-1..B2-5).

Emit the same ID in browser logs, node-side traces, and (optional) screenshot
filenames so one operation can be joined without stitching SHAs.

## Operator path (native macOS)

1. Build/sign a launchable candidate; record `sourceSha` (40 hex) and channel.
2. Copy `manifest.template.json` → `manifest.json`; set identity + `runId`.
3. From a clean Profile, run the five steps on a controlled host with an
   authorized Reality node (never use DIRECT success as Access success):
   - **on** — toolbar bubble enable → ready or readable failure
   - **load** — navigate; confirm page via PROXY exit; attach log lines with `…/load`
   - **fault** — stop node / inject fault; new requests Fail/Wait, no DIRECT
   - **recovery** — restore node; ready again via PROXY
   - **off** — disable; native connection restored
4. Attach per-step artifacts (logs required; on/off UI captures required for PASS).
5. Validate: `node apps/browser/scripts/macos-access-phase1-evidence.mjs --check docs/audit/evidence/macos-access-product-phase1`

## Fixture (non-PASS)

`RunSiteProxyPhase1EvidenceDrill` in
`access_site_proxy_phase1_evidence_fixture.h` locks the session/route contract
and correlation IDs for unit/browser hosts. It is **evidence scaffolding**,
not a B4 product PASS.

## Files

| File | Purpose |
| --- | --- |
| `manifest.template.json` | Schema + NOT_RUN template |
| `correlation.md` | ID convention |
| `status.json` | Current pack verdict (`NOT_RUN`) |
| `artifacts/` | Place same-candidate logs/UI captures here |

## 网络路径观测

上述校验命令同时输出 `networkPaths`。HTTP、HTTPS、DNS、IPv6 和 WebRTC 各自需要原生候选浏览器发出的探针、受控接收端的独立记录，以及同一端点在关闭保护后的直连对照。已有的五步结果与这五项观测分别报告。

1. 在 `load` 和 `off` 各对同一受控端点发送一次探针。每个步骤、每条通道使用单独生成的 128 位随机值。开启保护前，按实验网络配置登记各通道预期可见的出口 IP。关闭保护的对照需要使用已确认的直连网络。
2. 把浏览器记录和接收端独立生成的记录分别保存到 `artifacts/`。向对应步骤的 `artifacts` 添加 `{"kind":"network-observation","path":"artifacts/文件名","sha256":"文件的 SHA-256"}`。两份记录均使用所在步骤的完整 `correlationId`。下面是一次 HTTPS 探针的两份文件内容示例。

```json
{"correlationId":"aegis-mac-p1/8ba3848a/demo/load","source":"browser","records":[{"channel":"https","endpoint":"controlled-a","nonce":"e9a37ae31d484c349a2a7fb02d9c0b99","expectedPeers":["192.0.2.9"]}]}
```

```json
{"correlationId":"aegis-mac-p1/8ba3848a/demo/load","source":"origin","records":[{"channel":"https","endpoint":"controlled-a","nonce":"e9a37ae31d484c349a2a7fb02d9c0b99","peer":"192.0.2.9"}]}
```

3. 对 `off` 步骤使用新的随机值，浏览器记录省略 `expectedPeers`。接收端从连接或数据包取得实际 `peer`，保留同一探针的全部来源。HTTP、HTTPS 由对应协议的受控源站记录，IPv6 使用只监听 IPv6 的源站，DNS 由受控 DNS 接收端记录唯一查询名和对端，WebRTC 由受控 STUN 接收端记录实际到达的数据包。随机值须能在接收端独立关联，例如按 DNS 查询名或该次专用的 STUN 接收端口关联。浏览器候选地址、转发头、配置开关和超时均不构成对端观测。

`EXPECTED_PATH_OBSERVED` 表示此次独立观测符合预期出口。`DIRECT_CONTROL_MATCH` 表示接收端见到了预期出口之外且与直连对照相同的来源。`UNVERIFIED` 包括缺少回执、出口重叠和未知来源。每项结论只覆盖取样的连接和观测位置，例如 DNS 接收端只能看见直接向其发起请求的一跳。报告输出省略地址和随机值。

`networkPathStatus` 汇总五项观测。任一通道确认出现预期之外的直连来源，即使同次也看到了共用出口，命令也会返回退出码 1 和 `ok: false`。其余情况下，只要还有通道缺少证据，汇总即为 `UNVERIFIED`，退出码 0 仅表示命令完成且未发现明确的直连匹配。`status` 和 `manifestStatus` 保留原五步验收包的状态。

### 采集本机 HTTP 或 IPv6 回环对照

在一次性验收包中建立 `artifacts/` 目录。使用本轮候选的实际关联 ID 运行下面的命令，随后在专用验收浏览器里打开终端打印的一次性地址。

```sh
node apps/browser/scripts/observe-access-loopback.mjs --pack "$PACK" \
  --correlation "$CORRELATION_ID" --endpoint local-http --port 18123
```

默认监听 `127.0.0.1`。加 `--ipv6` 监听 `::1` 并记入 IPv6 通道。每次只对该随机页面发出的同源请求取样，浏览器生成随机值，源站读取套接字对端。两份回执写入包内新目录，标准输出给出可添加到对应步骤的附件条目。未收到探针时默认 60 秒退出。对比两个阶段时保持端口、通道和端点名称一致，`load` 还需传入 `--expected-peer IP`。回环观测只覆盖本机连接，真实保护出口仍须在受控网络对端采集。

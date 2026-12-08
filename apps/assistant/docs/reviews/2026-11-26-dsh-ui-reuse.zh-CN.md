# DSH rc.1 复用核对（2026-11-26）

本轮按用户“优先复用或借鉴，先核对 rc.1，不继续自制逻辑”的要求进行只读审查。没有因此升级产品依赖或放开侧栏的 settings/credentials Remote。

## 已确认

- 当前项目锁定 DSH 0.2.2-rc.1 / Cordis 4.1.0。
- 官方 npm 同版存在 `@deepseek-ai/dsh-client-ui-model-selection@0.2.2-rc.1` 与 `@deepseek-ai/dsh-client-ui-settings-models@0.2.2-rc.1`；已下载官方发布包并核对 SHA-512 integrity。没有改安装后的官方包。
- 选择器包公开 `ModelDirectory` / `ModelDirectoryResolver`，通过 `conversation.input.model` slot 提供组件。其目录服务统一负责 Host 目录、会话投影、选择及 settings/credentials/llm 变化的失效更新。
- 当前 Aegis 手写 model-picker.ts 虽调用官方 modelCatalog/selectModel 和 modelSelection 投影，但目录加载、pending Map、回执与投影等待、焦点和菜单呈现均在产品层自行实现。称它“只有展示逻辑”不够准确，存在可复用官方目录服务的重合部分。
- 官方 rc.1 模型设置组件通过 `settings.section` 注册，要求 `remote.settings` / `remote.credentials` / `remote.llm`、官方表单/schema服务等。当前 Aegis 设置是受信任 WebUI → Native → 模型管理 facade，不是同一套通用 Settings Client；不能把侧栏的凭据访问放开来假装完成复用。
- rc.1 发布包为官方 ModuleLoader 注册工厂，不能直接当普通 ESM React 组件 import；虽然声明 `./src/*`，实际 rc.1 tarball 不携带 src。应走已公开的插件和 slot 合同，不拆包改写工厂或维护一份官方内部代码。

## 最新源码仅作参照

2026-11-26 实时核对 GitHub HEAD 为 `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`，提交时间 2026-11-22，为 0.2.3-alpha.2 发布提交。它有 `conversation.input.model.options` 和 `conversation.input.model.pane` 菜单扩展；rc.1 发布包当前没有这些扩展。不能把最新合同误写成 rc.1 已有能力，也不以 UI 需求为理由整体升级。

## 处置边界

优先评估在现有官方 Client graph 中接入同版目录服务/选择器，减少产品重复状态控制；浏览器仍负责 Profile、会话/文档权限和固定设置跳转。设置组件若需独立可信设置 Client，须明确接入及权限边界，再决定直接复用还是仅借鉴交互。当前试用目录仍为候选；已有 real02 全链通过不代替后续修改后的真实验收。

## 原始材料

仓库 `.artifacts/settings-repair-20261126/dsh-latest/` 保存固定 HEAD 源文件、rc.1 registry 元数据、通过 integrity 校验的原始 tarball 和从 tarball 只读提取的声明/构建源码。所有第三方源码仅作为依据，未执行其任意脚本。

## 独立审查后的限定结论

目录服务的直接复用不要求凭据写权限，但仍需保留产品 transport 既有的忙锁、Inbox 与图片兼容拒绝。官方完整选择器要求真实 commandUi、locale、slots 与 React seat，不能用空服务满足 inject。rc.1 没有最新版的菜单底部 options slot，不能据此宣称底部配置入口已可直接贡献。

rc.1 官方模型设置操作包含凭据写入、settings 路径修改与目录发现；没有现有产品这一条“固定短消息、实际收到模型回答”的连接测试。原生管理 facade 及真实探针暂保留；不能把获取模型列表写成真实模型测试通过。

本轮只完成源码与发布物核对。独立审查建议先验证现有官方 ModuleLoader/Client graph 是否能原生消费目录服务，再决定替换产品重复控制逻辑；不新增解包/Loader 适配，不修改官方包，不抬侧栏的 credentials 权限。未在产品接入官方 UI 包，不宣称复用已验收。

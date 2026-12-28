# 冻结来源目录工具：分层证据

本单元接通元信息目录、正式工具及前端回执；**Native共享上限仍10，尚未开放较大成员目录**。共享的不可读标签仍由原资料UI/独立当前页投影负责，不能把本阶段的可读来源目录说成全部成员改造完成。

## 实现与审查

- NativeClient复用已验真的 v3 binding 保存不可变来源元信息，随机目录实例只用于原RID的分页位置，不是Native授权。目录先校验、再创建lease，避免验证异常留下未发布拥有者。列表/解析只核原prepared、SID/RID/Surface/Context/view；正文继续按原目标/edge/doc验证。
- 初始linkedSources最多10作预览；稳定描述只给version/total。`list_page_sources`使用官方DSH工具扩展，最多32项且完整JSON≤16KiB；目录以外ID、跨请求游标、畸形页、无进展游标及超大单项拒绝，不截断网址或偷加正文上限。
- 工具发现复用已有`agent/inbox/claimed`设置的精确RID，未另造session扫描或运行状态。官方loop先claim、再resolve工具、再pre-step，不能靠尚未准备的current目录决定首轮schema。
- Host snapshot/capability/正式capture receipt/客户端描述同步接通；目录工具显式只读并用合法返回确认“来源目录已返回”，不制造副作用unknown，也不计作已读正文。新工具的三语文案遵循现有catalog。
- 独立[审查](2026-12-07-source-directory-tools-review.zh-CN.md)发现并关闭首稿的两个消费者缺口：目录成功默认落成unknown灰字、provider重复同cursor造成无进展。原真unknown处理没有全局隐藏。

参考MCP官方SDK的opaque cursor和服务端分页机制，仍使用现有DSH工具总线，不接另一套运行服务：[官方分页说明](https://csharp.sdk.modelcontextprotocol.io/v2/concepts/pagination/pagination.html)。

## 自动验证

日志位于 `.artifacts/notice-closeout-20261206/`：

| 层级 | 证据与实际结果 |
| --- | --- |
| 标准构建 | `source-directory-build-complete.log`，既有`scripts/build.mjs`实际退出0 |
| 官方组合 | `source-directory-formal.log`，14文件169/169，零失败/取消/跳过；含目录、旧读取隔离、原page-tools、Host/Client/HTTP及旧unknown回归 |
| 原生适配器的受控帧 | `source-directory-source-qualified.log`，目录/framed11项加原58项共69/69；元信息/解析零正文、冻结/跨RID游标、撤销及owner失效、旧v2拒绝均覆盖 |
| 补充元信息/展示 | `source-directory-final-metadata-notice.log`，17/17；含单条实际JSON超16KiB明确拒绝、畸形目录readOnly失败、目录无正文证据/灰字、旧真unknown仍显示 |
| 最终类型检查 | `source-directory-final-typecheck.log`，tsconfig项目`tsc --noEmit`实际退出0；未修改43运行时dist |

官方Host受控47项正例：首when在prepare0时以精确claimedRID开放，第一条模型请求schema确有目录工具；预览不含source32，实际先返回32项、再15项，然后source32经provider.read取得BODY，前三条模型请求没有BODY。描述47与工具结果写入正式事件；这证明消费链，不是Native47容量或真实模型分页。

正式反例：私有edge畸形页未进入持久事件；重复cursor页没有正文读取；伪造ID拒绝。provider故意忽略signal的目录请求在Stop后不阻塞终态、不交付迟到成功，下轮实际回答56。早期类型检查错误仅是新测试的品牌类型/故意畸形值断言写法，原日志保留，不记为产品红；早期share测试漏握手能力也只作测试资格问题保留。

## 真实 Aegis / Ollama

`navigation/free-b-43` 使用实际mounted输入框与send/Enter、官方Client、Ollama主Key的Flash低思考；Native ScenarioDriver独立后台窗口，不使用CUA/CDP、工具注入或指导模型流程。

1. “我共享了哪些网页？把标题和网址列给我。” 模型自主调用 `list_page_sources`，正式seq15→16返回两份正确元信息；首实际服务请求schema确有该工具，prompt确有目录描述。
2. “茶那篇主要说了哪些加工方法？帮我捋一下。” 模型自主定位并实际读取Tea正文，seq35→36为1477字符，seq40→41为11985字符，均成功。用户当前Coffee始终保留，元信息没有冒充正文。
3. “先不看这个了，9乘6是多少？” 新话题回答54，正式结束。

三轮completed、工具错误0；16张整浏览器compositor PNG，另5张页面观察图。根代理亲看图6/14/16：标题/网址列表正确，目录成功无“结果未确认”，Tea正文回答不抢当前Coffee，下一话题正常。进程0、gtest1/0/0、运行时10文件前后哈希一致、Client清理错误0、凭据扫描0。原报告仅标链路待审，业务资格另写`qualification-review.json`，不改raw报告。

真实两来源只能证明当前合法容量完整链；第二页和非预览ID的证据是上述受控47项。未宣称真实Native超过10、全部UI、或全目标最终三遍通过。Native未改，沿用`assistant-dev-20261207T041736130Z/receipt.json`，没有重复Chromium构建。

## 下一步

目录容量测量显示：长字段128页watch超过4MiB，256完整pins超过Native单帧1MiB；这是纯序列化，不是产品压力通过。下一步须审清wire冗余/旧客户端边界、Native明确容量协商、批量proof的原子闭合、不可读成员与可见溢出，再开放较大目录；不能全局替换MAX_SHARED_TABS或把首10截断当成功。其余冷恢复、创建入口、跨窗口引用、图标、灰字、Markdown状态、宽UI退出及最终三遍仍保留。

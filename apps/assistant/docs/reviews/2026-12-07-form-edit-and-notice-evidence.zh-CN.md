# 表单填写与“未确认”反馈：限定验收记录

不是整体助手验收结论；原容量、跨窗口、来源图标、Markdown等未完项仍在目标内。原始失败和假完整通过的资格说明均保留。

| 问题 | 根因和处理 | 实际验证 |
|---|---|---|
| 电话、邮箱、多行备注首次填写被拒 | 工作页强制走无聚焦后台值控制，两层却只支持text/search；补齐普通六类，复用Blink SetValue，保留旧值CAS和敏感保护 | 原生准确tel红；修后36/36，真实free37/38首轮完整填写可见 |
| 旧ref恢复后仍显示未确认 | Host未把明确预检拒绝交给DSH结构化错误通道；UI只能保守unknown。复用HarnessError及原恢复投影，完整命令只允许更新ref，增加先后/人类输入门禁 | 官方Host built准确红；正式127/127；实际移除时序门禁使并发负例red且源码恢复；free38首轮三条typed拒绝后均resolved，图39无旧提示 |
| 已填电话、邮箱无法再次修改 | Browser把脱敏展示值当Native旧值CAS依据；现在同观察私有保存有界原值，模型展示仍脱敏，不改Renderer保护 | 旧实现电话/邮箱首填后再改均准确invalid-target红；固定Native40/40；free39最终字段、接管及下一轮已实际核对 |

Native最新标准receipt为assistant-dev-20261207T041736130Z，40项保留之前36项，新增4项：电话/邮箱fresh masked后二改、人类变值/旧ref/超限拒绝、网站独立预填canary不进入公开回执。每项一次，无重试。40没有与旧36重复累加。popup私有表失败关闭仅由源码门禁支持，不说实际popup已测。

Node最新标准build与127项受控组合见workspace-preflight-proof.json。正式DSH拥有工具结果和终态，产品没有自建模型重试或操作循环。真实unknown和缺结构证据的旧日志没有倒改成成功。

## 真实记录的边界

- free37：首次表单实际完整；后续接管已到human，但936高视口下表单无需滚动，测试wheel不能settle后自行取消，交还组合未通过。原记录保留FAIL。
- free38：1600×720窗口保留原全部滚轮断言，真实滚动0→74、同Actor交还、终态清理及下一题均成立；首轮表单完整，旧ref恢复提示消除。但纠错轮多次碰到脱敏旧值拒绝，模型重导航导致其他字段清空。raw脚本虽写PASS，资格复核明确businessAcceptance=false，不能引用早先applied证明最终表单仍完整。见qualification-review.json及整窗39/83/85。
- free39：最新Native和JS，四条自然需求（原表单、改电话/备注、再查看其他是否保留、转话题）均正式completed，65张整窗。root与独立审查分别核对最终53/63/65及最新观察166：姓名、电话13900139000、邮箱、Large/Mushroom及两句备注均保留，未提交、无navigate/reload。真实hover不接管、左键human、滚动0→74、同Actor2交还新epoch、终态none及下一题56均成立。raw脚本只给技术链，另qualification-review.json才限定此项businessAcceptance=true。Native退出0/gtest完整，8个运行文件不变、凭据扫描0、清理无错。

free39的两条填写预检均恢复且无unknown：首轮是HarnessError/observation-required，纠错轮是刻意接管导致的ABORTED_BEFORE_DISPATCH。核对轮还有一条滚动“未执行”灰字：旧ref的up300被拒，随后新ref的up200成功。不同命令没有自动互相覆盖，故这个显示仍单独保留为UX未关项；不说所有灰字、所有未知场景或整个助手已经修好。

证据均在.artifacts/notice-closeout-20261206及.artifacts/user-acceptance-20261205/navigation/free-b-37～39。未打包、push或启动普通预览。

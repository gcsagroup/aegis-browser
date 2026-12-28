# 插话分段后操作灰字归属：独立窄方案审查

结论：已确认是前端展示归属缺陷，最小修复可行；不需要修改动作状态、Host、Native或隐藏所有灰字。本审查仅读源码、日志并用现有正式dist离线投影该真实journal，未改产品、构建或操作用户预览。

实际journal与投影均已独立核实：turn14 step2的tab7 show在seq235/236为未确认，未见该目标的恢复；seq247真实用户插话“最好有图文”。新段tab8在seq259/260 show未确认，seq269/270同目标fresh stamp取得shown正式回执，`projectExecutionFacts`正确保持旧记录state=unknown并标resolved=true。现有dist离线输出两段：旧段含未恢复tab7但无actionNotice；新段仅有已resolved的tab8 unknown，却显示“操作记录：切换标签页结果未确认”。这不是新段真的仍未恢复。

根链：`transcript.ts:463-469`先按全turn的operations生成通用actionNotice；`transcript-order.ts:96-99`再按step分配operation，`:117`却把原全turn actionNotice统一转交tail。因此一个旧段的真实警告被带到了新段。执行事实的resolved判断没有出现本例所需的错误，不应把unknown改success来消除文字。

最小实施建议：原循环只把`execution.records`赋给turn并维持progress逻辑；在`orderTranscriptRows`返回之后、最终rows过滤之前，逐个turn段以该段`row.operations`计算通用“操作记录”。保留现有`actionNoticeKeys`、readOnly、resolved、settled、ended条件，沿用去重与追加表达式。这样未恢复tab7警告仍出现在旧段，新段已恢复tab8不产生通用灰字。

必须保留所有预先形成的专有提示：`row.actionNotice`现有内容应被追加，不能覆盖或清空；`actionNoticeKeys`原过滤不删；结构化提交拒绝、需用户提交、任务共享失败以及其他文件/专有警告沿既有路径保留；`row.notice`中的已批准结果未知与budget/image提示也不移动或吞掉。`transcript-order`当前把这些整轮专有提示显示一次于tail的规则可保持，本阶段不顺带重构所有警告的事件锚点。

关键受控回归足够收口，无须全面重跑UI：

1. 仿真实序列：旧tab7 unknown→真实human claim/user分段→tab8 unknown→tab8 shown。断言旧段仍有原警告、新段无通用警告；旧记录仍unknown、tab8旧记录unknown且resolved=true。
2. 新段不补shown：两个目标各自真实unknown，两个段各自保留提示，不能只检查“末段没字”。
3. 不分段未知及not-dispatched活动/结束边界沿原规则显示；只读失败不新增副作用警告。
4. 插话分段同时存在结构化submit rejected/requires-user、任务共享/文件专有actionNotice，核对仍显示一次且可导出；已批准TOOL_OUTCOME_UNKNOWN的notice亦保留。不能只测普通成功段。
5. 真实journal修前/修后离线投影，精确检查两个questionId及各自operations与actionNotice，而非在所有rows中搜不到“未确认”。必要时一条现挂载App回放即可，不引入模型、权限或整套UI扩测。

本建议仅修通用操作摘要的分段归属；未签具体实现或绿色证据，也不判断同批其他前台/蓝框问题已修。

## 候选实现复审

结论：实现符合上述窄方案，未发现阻塞项。对`action-notice-segments/transcript-before.ts`的实际diff只把通用operations摘要从整轮循环移至`orderTranscriptRows`之后、最终rows过滤之前，并加注释。原readOnly/resolved/settled/ended与actionNoticeKeys条件逐字保留；仍追加原row.actionNotice；执行事实、分段锚点、专有提示及progress逻辑没有改动。

已亲读新增两项分段测试：旧目标unknown必须在原questionId留提示；新目标未恢复时也有自身提示，恢复时只消除自身通用摘要，并明确断言旧记录仍unknown、新段旧记录仍unknown且resolved=true。`candidate-tests.log`实际为42/42、零失败/跳过/取消，包含单段提交需用户及Stop、文件持久附件、未知回执与旧显示恢复等既有保护。它是候选source转译运行，不是标准构建或新App窗口资格。

另独立用候选`apps/assistant/.artifacts/notice-projector-candidate/transcript.mjs`和旧正式dist离线投影同一真实journal，证据`action-notice-segments/independent-user-journal-candidate.json`：旧tab7提示回原questionId，新段tab8恢复后无通用灰字；前后两个段的operations完整数组相等，未把unknown改success。真实journal哈希`fed42996c49122141fc99176365dadfe53b8ae8aedd869c7b1792c50ccabd10c`，原journal未修改。

在上述真实journal的内存副本中另做三种明确标记的受控投影资格（不是新真实Native回执）：替换为结构化requires-user、submission-rejected，或任务共享failed/unconfirmed事实。候选保留各自专有提示一次于tail；新段已resolved记录仍unknown。actionNoticeKeys、文件/专有通知原生成路径未变，未使用字符串清除或泛化隐藏；其他TOOL_OUTCOME_UNKNOWN的row.notice路径也没有改动。

当前候选源码SHA256 `2A1D950446C3B97C5F4AFD095F62C82E64AEE32585A88A1DCA47EC5129F704A7`。审查时正式browser/app.js仍为用户验收冻结版`95DA3FE3F7D4D0CDC221FA8A99DA933A3B1629E1B73C75A4EAFBFD971E077E36`；未运行构建或修改dist，不能声称这项已在用户窗口生效。剩余仅需标准JS构建和受影响投影/专有通知回归；无需扩成全UI或重新调用模型。本实现不消除旧目标真实未确认提示，也不签前台抢占、蓝框或human阻塞问题已修。

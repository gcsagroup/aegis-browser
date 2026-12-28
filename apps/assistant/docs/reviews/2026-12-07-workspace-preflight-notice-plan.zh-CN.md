# 工作页过期观察与灰字：回执修复方案

## 实际失败

free37第一轮正式事件seq35使用已消费ref填写电话，seq36是Native明确的observation-required，尚未输入。seq40重新观察、seq45→46电话applied；姓名30→31、邮箱55→56、备注85→86也applied，当前用户Coffee页未被抢走。整窗19仍显示“操作记录：填写网页结果未确认”。

工作工具直接把NativeChannelError交给DSH，正式tool/result只保存普通错误文字，未保留结构化code。UI不从文字猜事实，因此按未知输入效果展示；后来成功也不能准确消除这个记录。旧日志没有结构化证明，不能改写它或用字符串匹配追认成功。

## 窄方案

1. Host工作页action仅将NativeChannelError且delivery=refused且code=observation-required的明确预检拒绝转换为DSH已有HarnessError。同一官方日志保存结构化code；先检查signal与当前RID仍有效。不改工具顺序、重试、观察调用或任何Native授权。其它错误/超时/取消/未知不转换。
2. UI继续复用已有typed HarnessError→not-dispatched规则，不解析错误文案。为workspace fill扩展既有内部canonicalCommand：严格验证完整当前工具参数，只把ref视为可更新的观察句柄；目标tab+targetStamp、node、文本必须一致。已验证applied的同目标fill才可消除早先预检提示。旧记录仍是not-dispatched，标记resolved仅影响展示，不改正式事件为成功。
3. 新人类输入/另turn/不同目标或stamp/不同字段或文本/先后并发不匹配，均不能消除旧提示。真实unknown、普通同码Error、缺失metadata及其它工具保持原样。成功填值的确认来自本次已验证Native工作页fill合同，不把click/scroll简单当业务成功。

## 验证

先写官方Host→Native帧→正式事件红例，验证旧工具丢code、新工具持久保留typed拒绝并让模型正常重观察；UI红例验证成功前不闪终态灰字、同命令fresh-ref恢复后不残留，以及上述负例仍保守。运行已有workspace/control/completion、execution preconditions/transcript/app组合。无需再次编译Chromium，只沿标准JS构建。

再用真实侧栏与Flash low复测自然表单和追问，保存全窗与官方日志。不强迫模型复用旧ref；若自然轮不触发此拒绝，只能验收真实正常填写，错误分支由受控官方Host测试证明，不能虚构真实已覆盖。

free37接管/交还组合仍未通过：左键真实接管成功，但后续wheel观察settled=false导致测试器自行cancel，不能算产品中断或交还通过；原记录保留，单独补验，不降低断言。

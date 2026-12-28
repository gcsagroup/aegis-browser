# 工作页普通文本控件填写：小范围修复方案

## 已确认的失败

真实侧栏free22和free32均有全新观察到的电话、邮箱、备注节点被fill拒绝，表单需求未完成。free32接管引起的取消、旧ref重复使用的observation-required另列，不当作本问题。

WorkspaceAction为fill固定启用background_value_control，即使用户正在查看工作页也是如此。PageActions通用fill允许这些类型，但后台分支只接受text/search；Renderer的expected_background_text也再次只接受这两类。这是两层一致的能力缺口，非网站反爬。直接取消后台模式会引入真实焦点和键盘副作用，因此不采用。

## 输入、责任与输出

- Broker继续负责精确SID/RID、工作页归属、control epoch、文档身份和用户接管；无改动。
- PageActions继续使用当前观察的精确DOM节点与完整旧值，向既有TypeToolRequest发送替换和旧值CAS；补齐普通text/search/tel/email/url/textarea类型。缺失或截断旧值继续拒绝。
- Renderer复用Blink的WebFormControlElement::SetValue(send_events=true)，它现成支持input和textarea。写入前重新定位、校验当前旧值、类型、启用/只读、敏感属性与文档；同步写入后核对同一控件的实际值。不能使用JavaScript赋值或回退到键盘、焦点、提交。
- 单行input继续禁止换行并使用现有WebInputElement::IsValidValue。textarea允许LF，拒绝会被规范化的CR，并遵守maxlength；不新增富文本/contenteditable、number/time/date等类型能力。
- 密码历史、autocomplete银行卡/一次性验证码、原生敏感策略、遮挡/交互限制和新鲜观察边界全部保留。不凭扩大控件类型扩大标签或文档授权。
- 回执只在实际值一致时applied；页面回调改写值就如实unknown，不自动重写。未知不能发起第二次输入。

## 前置与验证

先新增真实Broker→PageActions→Actor→Renderer回归，运行旧产品得到电话/邮箱/textarea准确拒绝，再修改实现。以独立隐藏工作页及另一个用户活动页证明：值正确、事件真实、零键盘/鼠标/提交、焦点/活动页不变。增加旧值被用户改写、类型改成密码或敏感autocomplete、只读/禁用、无效email/超长textarea、页面回调改写等负例，继续复用原接管/交还/停止测试。

正式构建沿assistant-dev.ps1，测试源放独立include，避免向大测试文件继续堆主体。先由独立审查者审方案，再改产品；通过后用真实侧栏和Flash low自然问法复测httpbin表单，不给模型操作步骤，整浏览器截图和官方事件留存。完整表单的配料/时间等需求没有在本阶段预先承诺通过。

## 依据

本机固定Chromium ffd9db13的web_form_control_element.h/.cc明确提供无聚焦的SetValue及input/change事件，web_input_element.cc/HTMLInputElement::IsValidValue负责具体输入合法性。HTML标准区分[单行input状态与各自规范化规则](https://html.spec.whatwg.org/multipage/input.html#states-of-the-type-attribute)，故不把textarea的多行行为套在input上。网络Gitiles该版本读取失败，实际API以固定源码为准；不以当前主干代替构建版本。

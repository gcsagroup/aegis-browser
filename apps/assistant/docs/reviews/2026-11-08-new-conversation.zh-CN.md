# ＋新对话：实施与对抗审查

日期：2026-11-08。分支 `codex/assistant-foundation`，基线 `777b19d`；不升级 DSH 0.2.2-rc.1，不启用网页操作工具。

## 本次交付与需求整理

在＋快捷菜单接入「发起新对话」，更多标签子页不重复显示。只让当前 B 从 X 移到官方新 Y；默认共享 B，X 未来来源移除 B，A 仍在 X。历史、已读快照、按 CID 的草稿及已进入模型的旧轮保留。空白／不可读标签可以新聊，但不因此获取正文授权。未交付选区、图片或 CU 按钮。

完整欠项集中在根目录项目目标清单，包括长文／图片／视频跳转定位、选区提问、框选截图、视觉输入、自主补读原文、宽工作区与恢复、i18n及随包配置。CU只调研，按用户要求参考Codex可见GUI体验；不以脚本后台操作或假光标冒充实现。

职责和失败语义见[ADR-006](../ADR-006-new-conversation.zh-CN.md)与[v2通道合同](../native-browser-channel-v2.zh-CN.md)。原生新增窄 `context/rebind`，不将新CID或文档身份交给网页指定；Node保留未决改绑并在恢复共享前核对原生目录。界面只消费实际当前状态，不直接强选Y。

## 独立审查发现及处置

| 问题 | 处置与证据 |
| --- | --- |
| 多次SetBinding／SetShared会暴露中间态 | 原生先提交整组grant，再一次更新TabData；先提交catalog版本，较早注册的观察者重入也不能看到同版本不同快照。C++直接broker／TabData回归已添加 |
| 空旧授权在满64份时被当作可释放却未删除 | 空X独立删除；拒绝分支保持原权限revision，空X复用后重新创建必须取得新revision；新增C++直接broker回归源码，已编译、未执行 |
| 旧X尚未同步的其他取消共享被清掉 | 只确认本次Y授权，保留X的未确认撤销，切回A后按新集合对账；v2帧回归覆盖连续pins失败 |
| B未共享时仍中断X读取A的准备 | 只有真实从X移除B才增加X来源版本；Registry回归覆盖未共享B改绑期间的A读取 |
| 创建期Enter可能误发旧草稿 | 控件及submit入口同时阻断创建期发送；HTTP拦截直接断言prompt请求为0 |
| 新建失败提示立即消失／共享控件未恢复 | 错误写入界面错误状态；开始和结束统一刷新共享及输入控件；构建UI＋TCP＋受控原生回归验证错误保留与草稿保留 |
| 等待创建期间切走又切回给旧点击续权 | 创建前冻结目录版本，原生CAS拒绝旧版本；受控工厂挂起回归，不把该工厂称为真实Host |
| 回执丢失引起重复创建或回绑 | 同一在途意图复用、目录对账先于ensure/pins；覆盖ACK丢失及首次目录重试也失败、关闭Surface、迟到结果不拉回原标签 |

TypeScript／HTTP／UI与原生分别由独立审查者读取实际diff及相关证据，修复后复查未发现新的确认阻断。读取撤销回调销毁broker的分支目前仅静态核验，未补原生执行证据。

## 实际验证

- `pnpm typecheck`通过。最终标准 `pnpm test` **191/191**，失败／取消／跳过均0；日志：`apps/assistant/.artifacts/new-conversation-standard-final2.log`。
- 受控界面测试使用构建后的真实界面、TCP HTTP、正式DSH Host／Client与测试模型；确认新Y不带X历史或A正文、双击只改绑一次、X/Y草稿分开。旧轮由正式日志确认`turn/end completed`，不只看文本或隐藏停止按钮。
- v2帧测试使用合成原生目录，验证范围、文档和竞态；Registry用例为单元级。这两类均不代表Chromium真实窗口。
- 0350补丁在固定Csrc HEAD `ffd9db13ba93b51821dc2a42d38c5681b7ea7b9b`的独立index顺序重放0343—0349后核对，7项canonical逐字一致。证明文件：`.artifacts/reviews/new-conversation-2026-11-08/native-patch-proof.json`。
- 首次原生编译因局部循环名遮蔽参数触发`-Werror,-Wshadow`而失败；已修复命名并从原入口续编，不关闭检查或清理缓存。GN `--check`已通过，后续只复用哈希匹配的GN证明。
- 原生续编5/5通过，TabData与Broker两个固定测试对象各1/1编译通过，均未执行C++用例。回执`.artifacts/build/assistant-dev-20261108T100702327Z/receipt.json`为`built`，35项canonical哈希一致；DLL SHA256 `fa4f70fa84fa11b47771bbb6bf39b12e90de56b6f18e11e4c1a938ca25ac4e24`。回执的productCommit为构建时旧HEAD，输入清单绑定本轮源码，不能称旧提交已经含本次实现。
- `.artifacts/reviews/new-conversation-2026-11-08/validation.json`绑定80个应用源码／测试／脚本与依赖输入、浏览器bundle、191项日志及原生回执和DLL；未记录凭据。窗口验收仍为`not_run`。

## 尚未验收

真实Aegis窗口的＋菜单、系统缩放／主题／焦点，以及实际公司模型的这组新行为，尚未做本轮窗口验收。C++测试对象编译不等于执行用例；不把原生源码、编译、自动受控测试合成一个“全部通过”。没有重启浏览器、安装或推送远端。

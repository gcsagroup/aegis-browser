# 设置导航反馈：复现与实施理由

2026-11-27。原审查认为连续replay只是旧设置弹层驱动，修正入口后8条仍失败，故没有把它们硬判成测试问题。实际新入口会发出一次请求，但反馈被产品生命周期压掉。

## 已确认的两条链

1. 源码确认模型菜单点击会冒泡到document；closeHistoryPanel即使本来隐藏也调用settings.closed，改变了旧实现同时用于权限与固定Profile导航的代次。此处存在吞回执路径，但最早新增的Native命名集成红例没有等model-toggle启用或检查父菜单可见，不能独立证明已经发请求。终版先核这两项前置条件再激活，实际请求一次并显示安全错误。该测试使用受控Native facade和编译UI，不是真实Chromium；原先将这条红例直接当作产品复现的表述撤回，实际产品复现以第2条连续回放和独立边界测试为准。
2. 连续回放红例：回A后SID/草稿已恢复，正式历史binding仍在加载。settingsRequests=1、同SID、菜单仍存在，安全失败返回后，select的await完成又无条件operationError=undefined，抹掉了期间的新错误。诊断见public-read-review-red-tests.log（单变体加只读失败取样）。

该批原始4红还包括2个来源truncated继承问题；4/4fail全部保留，不混为一个根因。

## 最小职责方案

- 浏览器Native设置命令只携带contextId/surfaceId，不携带SID；这是Profile/view导航，不是网页操作授权。权限读取/撤销继续用既有SID+generation围栏。
- 激活设置菜单项时同步关闭原菜单；共用facade只发固定命令、合并在途请求、报告安全错误并在dispose后停止回填。异步成功没有关闭菜单的权力，因此无法误关后来重开的history/model菜单。
- 不新增navigation generation、Host控制状态或动作队列。两位独立审查指出单纯加第二个generation还会遗漏模型菜单生命周期，因此采纳更少状态的方案。
- closeHistoryPanel从隐藏到隐藏保持幂等，不发送虚假的closed生命周期事件。调用者激活设置后把焦点交回自己的菜单按钮，随后原生导航可正常切换标签。
- 在select开始的新选择意图处清理旧operationError，await完成不清理等待期间的新错误。正式model/turn失败仍由官方状态负责，不被设置结果改写。Profile安全错误在同一view内可跨binding到达，disposed view不能回填。

[W3C APG菜单模式](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/)把激活一般菜单项与关闭菜单联系起来；这里借用即时交互原则，不据此宣称整个菜单已通过无障碍或视觉验收。

## 必须验证的边界

原8条replay保留同SID/草稿/正式终态/后续输入/共享变化断言；实际Native模型菜单配置失败红例保留。另有9个独立unit核权限refresh/changed不吞Profile反馈、合并请求、同步消费、重开菜单迟成功、跨SID/权限迟回隔离和dispose。既有settings-dialog测试按新即时菜单合同更新，未删除coalesce、安全错误或权限负例。

来源投影另保留truncated:true并且不能提前结束检查而丢后块已知状态；与设置生命周期独立验证，不能用其中一组绿替另一组验收。没有Native C++变化，不重建Chromium；真实Aegis/Ollama回归仍单列。原532项阶段及失败原件不覆盖，新结果按本轮build/源码hash记录。

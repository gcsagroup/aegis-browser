# 固定进度文案与正式事件归属

用户已决定后置LLM生成状态，当前先用固定文案；不额外调用模型、不增加计时伪阶段。本阶段只改Client及回归，不接新原生动作，也没有实现截图或新对话按钮。

## 输入、输出和事实归属

- 输入仍是官方会话event window及running／连接摘要。`projectTranscript`只投影当前官方turn的真实search call参数、待完成工具与已取得网页快照。
- 没有精确读取事件时显示“正在处理…”；收到正式有效快照后才显示“已获取某站网页资料，正在处理…”。当前共享集合、用户问句或模型自述都不能证明正在读取。
- 搜索状态只用实际`web_search`的原始JSON参数中的单个query，格式错误回退通用提示；清理控制／方向字符并限制显示长度，用textContent呈现。
- 停止提示是UI命令的待结算展示，正式Host仍拥有取消与终态；cancel返回accepted不代表已结束，需等对应正式边界或running=false。断线时不继续显示看似实时的阶段。
- 旧轮搜索和旧帧caption不能进入新轮；切CID清投影。历史来源与部分回复继续保留，来源／复制仍等正式终态再出现。

## 独立对抗审查与修正

第一轮实际diff审查找出三处P2：终态先于running=false时spinner复现、running晚到时清掉有效query投影、停止RPC受理后提示过早退回搜索。现在用纯展示函数`presentTurnProgress`统一处理独立两路事实，正式turn边界可立即隐藏状态，保留有效投影并按turn校验。

后续复查又指出：每个delta同步访问完整event window会绕过原rAF合并；旧cancel失败回执可能覆盖同binding下一轮错误。已分别限制同步controls更新到replace／turn边界，并要求精确UI intent仍在才写命令错误。没有新增模型运行状态机、重试队列或Host取消标志。

## 实际验证与边界

最终标准`pnpm test`包含构建，**175/175通过**，失败、取消、跳过均0。日志：`.artifacts/reviews/assistant-inputs-2026-11-08/progress-final.log`；构建与测试输入指纹在同目录`progress-validation.json`。

新增回归覆盖：本轮真实query与历史隔离、无效／巨大参数和Unicode控制字符、同一投影在running false→true的错序、终态先到且rAF仍旧、下一轮不能继承旧query／停止意图、断线隐藏。既有真实Host／Client＋TCP＋受控搜索提供方继续覆盖实际搜索、停止AbortSignal与模型不再续跑；受控Native正文准备中不再宣称已经在查看网页，回答动作仍等待官方结束。

错序控制函数回归不是实际TCP链路人为重排，受控模型不是公司模型验收。本阶段未重新构建Chromium、启动浏览器或做原生视觉验收；没有改变依赖与DSH固定版本。

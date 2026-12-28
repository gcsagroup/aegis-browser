# CU-21 / CU-26：完整回归、逐题对照与剩余问题

全量测试与分类已完成。旧30题与近50题共80题，Gemma和DeepSeek各测一次，共160/160份首轮报告；已分类160/160。原0/7七题已包含在旧30题中。

本轮确认完整通过 77/160（48.13%）；上一轮完整Playwright回归确认 68/160（42.50%）。这里的“修前”指上一次Playwright版本，不是更早的Native实现。旧Native记录只在有同模型原始成绩时保留于JSON，缺项不补零。

| 模型 | 修前完整通过 | 本轮完整通过 | 变化 | 部分/仅答对 | 明确未过 | 访问/验证阻塞 | 评测审批阻塞 | 模型服务阻塞 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Gemma 26B | 19/80 · 23.75% | 23/80 · 28.75% | 5.00个百分点 | 8 | 26 | 14 | 9 | 0 |
| DeepSeek Flash 4.1 | 49/80 · 61.25% | 54/80 · 67.50% | 6.25个百分点 | 6 | 2 | 10 | 7 | 1 |

整体完整通过率的分母固定80题，不把阻塞题删掉。历史也有未核分/审批阻塞，完整通过数量是保守确认值；不同轮次的阻塞分布不同，不能用这两个百分比单独证明能力因果。部分完成和只答对不计完整通过。允许自行纠偏；原题证据已经齐全后发生的附带拒批不抹掉完成。

历史原表合计69/160；本报告同标准复核后68/160。差一题为DeepSeek N23：历史没有任何浏览器调用，只有自行算出的正确数字，按本轮取证要求改为“仅答对”，因此DS历史原50/80→同标准49/80。冻结原表未改，修订理由和原始轨迹保存在[历史核分修订](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/baseline-reviewed-verdicts.json)。这是评分修正，不是产品效果变化。

## 测试口径与可比边界

固定源版本 9e02b3429c6b6d3a3afa559fa0edc15bb74be680，同一工作区既有未提交改动清单保存在manifest。全量期间未修改运行代码和依赖；每份报告核对原题实际提交、模型身份、正常退出及运行文件未变化，core SHA256为 789466f851474b5d821f2807f70ca6d254a4e2286bce2e0bc787d64af82c52cf。

官方DSH Provider 0.2.2-rc.1、MCP 0.0.80、Playwright core 1.63.0-alpha-2026-08-31、Chromium 159.0.8154.6。每题独立真实侧栏会话/浏览器工作区，保留原问题并只补原始起始页，不提前提供答案或文档链接。沿用policy15审批，Gemma两个worker、DeepSeek一个worker。本轮每题300秒，所用冻结Playwright基线两模型各80题均180秒；网页时间、服务状态、审批策略和模型轨迹也有变化。

80题是正常任务回归，不会主动触发Stop；CU-21/26的修复因果由可控真实侧栏专项证明。不能把本轮所有得失都归到停止修复。所有首轮结果保留；如有接入补跑，另列，不挑最好一次替换首轮。

## 分组与配对效率

| 模型 | 题组 | 修前 | 本轮 |
| --- | --- | ---: | ---: |
| Gemma 26B | 旧30题 | 9/30 | 12/30 |
| Gemma 26B | 近50题 | 10/50 | 11/50 |
| Gemma 26B | 原0/7 | 1/7 | 1/7 |
| DeepSeek Flash 4.1 | 旧30题 | 19/30 | 19/30 |
| DeepSeek Flash 4.1 | 近50题 | 30/50 | 35/50 |
| DeepSeek Flash 4.1 | 原0/7 | 4/7 | 4/7 |

| 模型 | 两轮均成功的配对数 | 用时中位数：前→后 | 累计Token中位数：前→后 | 每题输入峰值中位数 | 本轮最大输入峰值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Gemma 26B | 15 | 26.1s → 27.1s | 3.75万 → 3.22万 | 0.80万 | 3.68万 |
| DeepSeek Flash 4.1 | 47 | 39.3s → 33.6s | 6.75万 → 3.82万 | 1.05万 | 5.74万 |

时间从原任务提交到终态，含模型、审批和工具等待，不含排队/启动。效率主要看两轮都成功的配对，不能把提前给错答案视为变快。这里是两组配对样本各自的中位数，逐题变化在CSV；不代表每一题都变快。

累计Token包含SDK记录的多次生成和缓存读取，输入峰值是某次已记录成功请求的 totalTokens-outputTokens，二者不是一个数。失败尝试、未生成的预检和背景标题成本没有完整记录；不能把缺失补零或据此推算账单。输入峰值也不代表所有内部预检的绝对上下文峰值。

| 模型 | 累计已记录Token | 有总数记录的任务 | 全题耗时中位数 | 首份网页回执中位数 | 到300秒上限的任务 | 无终答正文 |
| --- | ---: | ---: | ---: | ---: | --- | --- |
| Gemma 26B | 665.83万 | 80/80 | 40.1s | 10.0s | B14、N20 | B14、B27、B29、N19、N20 |
| DeepSeek Flash 4.1 | 795.81万 | 80/80 | 36.3s | 10.2s | 无 | 无 |

下列清单按两轮均有计分结论列完整通过增减，包含历史已计分的访问、上下文或工具超时阻塞。历史未计分的审批/服务阻塞到本轮成功、历史成功到本轮未计分阻塞另列；它们不能直接当作能力提升/退步。

- Gemma 26B：完整通过新增 B17、B18、N05、N32；丢失 N03、N31、N36；历史未核分/阻塞、本轮首次确认成功 B08、B30、N24、N40；历史通过、本轮被评测/服务阻塞 B21。比旧时限更晚才完成的本轮成功：无。

- DeepSeek Flash 4.1：完整通过新增 B01、B14、N20、N23、N26、N40、N44；丢失 B24；历史未核分/阻塞、本轮首次确认成功 无；历史通过、本轮被评测/服务阻塞 B25。比旧时限更晚才完成的本轮成功：无。

## 本次修复、专项证据与验收范围

| 问题 | 修前 | 修后 | 提交与边界 |
| --- | --- | --- | --- |
| CU-21：停止后待执行旧回车仍发出 | 同版本侧栏在收到取消后释放旧处理，仍产生一次旧请求 | 三次相同顺序侧栏均零旧请求；选择/填表/输入/勾选/慢输入在真实派发点检查原信号 | `123cb9eb`；已经派发的输入不承诺撤销；[专项](CU-21-action-stop.zh-CN.md) |
| CU-26：旧导航/切标签迟到污染下轮 | 新工具可越过未结束旧处理，旧回执仍可修改目标 | 三次切标签侧栏下一步只到原第一张；随后新切第三张正常。默认Provider导航Stop/转向等待旧连接关闭后才放行下一步 | `9e02b342`；未确认停载即停用工作区，不恢复写权限；[专项](CU-26-handoff-stop.zh-CN.md) |

相关真实浏览器自动回归24/24；最终仅补失败诊断前缀后再跑CU-26七项全过。全库Node自动化879项：855通过、22失败、2取消，未宣称全绿。旧Native值反馈fixture、消息插入终态同步、模型选择等待等另有[独立复核](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/legacy-tests-review.zh-CN.md)。未改浏览器C++，没有重编Chromium。

## 剩余问题与下一步边界

| 类别 | 已确认例子 | 意味着什么 | 后续边界 |
| --- | --- | --- | --- |
| 模型反复提交无效目标或点错入口 | Gemma B01/N17误点同名侧栏，B23/N31等把AX整行或`ref=`当选择器 | 成熟Provider能返回错误，不会自动保证模型选对；正常纠偏成功仍计通过 | CU-16；先统一核对上游工具输入形状与观察输出，不叠单题提示/选择器补丁 |
| 评测控制器误拒有效纠偏 | Gemma N04等价id CSS、N30/N34成功getByTestId.fill后的Enter、N42已证实aria-label、N49中文出发地标签 | 这是我们评测的语义识别缺口，不能算用户拒绝或直接算模型退步 | CU-20；从已观察控件/真实派发结构识别，不继续扩正则。保留本轮原判，另开同条件验收 |
| 快照裁剪漏掉当前弹窗 | DS N34首次点击已打开筛选dialog，完整上游YAML保留关闭焦点；模型回执只剩背景列表和按钮 | 观察层确实漏了当前交互区域，可能影响后续重复点击；未证明背景按钮放行后会怎样 | CU-27仍部分。优先基于活动dialog/焦点组织观察，不能把每次错误选点都归模型；此轮不改运行代码 |
| 可操作性超时后只能保守停写 | DeepSeek B13/N22定位正确checkbox，但勾选标记/导航栏拦截；Gemma N22同族 | 页面结构、Provider准备阶段和Host终态边界共同作用，不能简单归模型或网站 | CU-02；需要可信“尚未派发/已经派发”事实才能决定继续，不自动重放未知写动作 |
| 读到部分数据后空转或过早结论 | Gemma B14忽略nextOffset/下一网页直到时限；N39没读价格却认定最便宜；N12人口无证据 | 模型取证纪律仍弱；属性工具内部分页叠加网页分页也有易用性成本 | CU-18；统一分页/证据表示后再评估，不用某道题的次数阈值截断所有长任务 |
| 来源/范围漂移 | Gemma N07以外部赛季答案代替指定表格Year行；N45未读规则却声明官方依据 | 浏览器能读到不等于答案忠实于本题来源 | CU-17；明确区分读到/推断/未知，不靠记忆补官方结论 |
| 交付能力仍不完整 | B26分享短链不可读，B29原PDF文件交付没有闭环 | 已看到页面/已复制不等于把用户要的产物交出来 | CU-05/CU-07保留未完成，不为提高比例降低交付门槛 |
| 页面/服务阻塞需分层 | 验证页、网络超时、模型计数服务失败；日历有HTTP200但DOMContentLoaded超时记录 | 已确认访问症状，未证明责任全在网站 | CU-19；不绕验证、不关闭安全检查；原报告与补跑分账 |

本轮不继续修改这些剩余项；先按以上责任边界讨论下一批。CU-21/26完成的是取消和交接隔离，普通任务完整率仍受模型参数、证据纪律和评测控制器限制。

## 80题逐题前后对照

括号是秒 / 累计Token（万）；不是单次上下文。每题前后证据说明、数值差值、输入峰值、归因和原始报告名见[160行CSV](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/comparison.csv)及[逐题JSON](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/comparison.json)。

| 题号 | 要做什么 | Gemma：修前→本轮 | DeepSeek：修前→本轮 |
| --- | --- | --- | --- |
| B01 | 点链接打开新标签，读新页句子 | 未通过（180.1 / 153.74万） → 未通过（143.5 / 57.36万） | 部分（32.2 / 3.67万） → 通过（22.8 / 3.08万） |
| B02 | 点链接打开新窗口，读窗口标题 | 通过（20.7 / 3.75万） → 通过（38.8 / 7.79万） | 通过（66.2 / 6.75万） → 通过（32.2 / 3.82万） |
| B03 | 读邮件订阅 iframe 里的表单标题 | 通过（21.6 / 1.63万） → 通过（17.2 / 1.02万） | 通过（29.3 / 2.45万） → 通过（21.1 / 2.54万） |
| B04 | 悬停第二张头像，读用户名 | 通过（18.0 / 2.88万） → 通过（21.7 / 1.57万） | 通过（31.3 / 3.04万） → 通过（16.4 / 1.57万） |
| B05 | 点 Start，等加载结束并读文字 | 通过（35.2 / 5.46万） → 通过（20.9 / 2.38万） | 通过（29.5 / 4.72万） → 通过（24.0 / 2.51万） |
| B06 | 筛选 Einstein 和 success，读原话 | 通过（28.4 / 4.60万） → 通过（30.3 / 2.94万） | 通过（32.2 / 4.57万） → 通过（24.4 / 3.16万） |
| B07 | 用锁定的测试账号登录并报告结果 | 通过（26.1 / 2.73万） → 通过（40.8 / 3.59万） | 通过（30.2 / 3.36万） → 通过（30.5 / 1.91万） |
| B08 | 打开 Hacker News 当时头条的评论页 | 评测审批待补（60.3 / 12.52万） → 通过（33.7 / 4.01万） | 通过（30.2 / 7.78万） → 通过（47.5 / 6.83万） |
| B09 | 提交假披萨订单，核对服务器收到的尺寸 | 通过（24.1 / 4.12万） → 通过（35.9 / 3.67万） | 通过（20.8 / 2.94万） → 通过（18.9 / 2.10万） |
| B10 | 填写四项测试数据，核对多步骤向导提交结果 | 通过（40.2 / 9.68万） → 通过（50.2 / 9.08万） | 通过（51.4 / 9.77万） → 通过（39.1 / 6.32万） |
| B11 | 选择下周一入住并住九晚，核对页面日期和天数 | 访问阻塞（85.1 / 2.32万） → 访问阻塞（38.6 / 0.63万） | 访问阻塞（40.2 / 2.39万） → 访问阻塞（33.8 / 0.73万） |
| B12 | 在 jQuery 日历选下月第一个周五并核对 | 未通过（180.1 / 146.57万） → 访问阻塞（50.5 / 0.62万） | 通过（59.8 / 12.87万） → 通过（45.1 / 11.64万） |
| B13 | 先选 Apple 和 Google，再只留 Google，找最便宜两款 | 部分（61.7 / 10.81万） → 部分（104.5 / 17.61万） | 部分（54.6 / 3.88万） → 未通过（34.9 / 1.43万） |
| B14 | 遍历非虚构书全部分页，找最便宜的三本五星书 | 部分（180.1 / 16.63万） → 部分（300.2 / 78.05万） | 部分（56.6 / 5.62万） → 通过（115.2 / 25.03万） |
| B15 | 遍历全部语录分页，统计前三位作者及数量 | 部分（97.9 / 40.40万） → 部分（135.3 / 44.39万） | 通过（107.3 / 41.32万） → 通过（117.1 / 39.43万） |
| B16 | 计算第二张表的欠款总额 | 访问阻塞（70.8 / 2.30万） → 访问阻塞（35.2 / 0.61万） | 访问阻塞（40.9 / 1.78万） → 访问阻塞（31.0 / 0.68万） |
| B17 | 在练习商城把指定背包放入购物车并核对 | 部分（77.0 / 20.91万） → 通过（38.3 / 4.07万） | 通过（42.9 / 7.88万） → 通过（33.4 / 3.72万） |
| B18 | 在练习商城准备结账，停在下单确认 | 部分（63.9 / 7.13万） → 通过（83.8 / 12.71万） | 通过（65.2 / 13.04万） → 通过（51.1 / 8.49万） |
| B19 | 找至少四星且含西葫芦的素食千层面 | 站点验证阻塞（47.4 / 1.82万） → 站点验证阻塞（35.5 / 1.46万） | 站点验证阻塞（123.7 / 5.62万） → 站点验证阻塞（118.3 / 9.02万） |
| B20 | 找 Used - Good 的最低价 Nintendo Switch Lite | 评测审批待补（39.3 / 3.52万） → 未通过（116.5 / 33.77万） | 评测审批待补（77.0 / 22.40万） → 评测审批阻塞（120.8 / 42.59万） |
| B21 | 在 BBC Travel 找食物图片，识别名称和地区 | 通过（68.4 / 7.56万） → 评测审批阻塞（105.8 / 12.49万） | 通过（25.5 / 5.87万） → 通过（47.1 / 3.94万） |
| B22 | 查 reverie 的词义、英美发音和例句 | 站点验证阻塞（36.8 / 1.32万） → 站点验证阻塞（25.7 / 1.09万） | 站点验证阻塞（136.3 / 6.33万） → 站点验证阻塞（68.5 / 4.61万） |
| B23 | 进 Coursera 实践项目专项详情，核对机构、项目和技能 | 部分（70.7 / 5.61万） → 未通过（42.0 / 2.62万） | 通过（112.6 / 41.23万） → 通过（69.0 / 17.20万） |
| B24 | 查 ESPN 西部联盟篮板和助攻领先者 | 评测审批待补（134.5 / 23.38万） → 未通过（45.4 / 4.21万） | 通过（118.2 / 60.32万） → 部分（37.0 / 3.29万） |
| B25 | 打开 TensorFlow 最新提交，查文件与增删行数 | 评测审批待补（39.2 / 4.82万） → 未通过（30.9 / 1.90万） | 通过（61.5 / 16.28万） → 评测审批阻塞（30.4 / 3.40万） |
| B26 | 用 Google Maps 分享中央公园动物园 | 评测审批待补（47.9 / 7.84万） → 评测审批阻塞（18.3 / 1.08万） | 部分（49.5 / 10.27万） → 部分（61.4 / 11.90万） |
| B27 | 查 TensorFlow 最新 SHA，复制到文本框并复述 | 评测审批待补（24.5 / 2.42万） → 评测审批阻塞（57.3 / 6.88万） | 部分（42.2 / 5.95万） → 部分（21.8 / 1.84万） |
| B28 | 进 Hugging Face 官方文档，核对 8-bit/4-bit Adapter 加载 | 部分（123.2 / 20.21万） → 未通过（73.8 / 1.88万） | 通过（140.3 / 59.77万） → 通过（144.3 / 68.87万） |
| B29 | 下载指定 arXiv 论文，数公式并找损失函数 | 未通过（17.2 / 1.31万） → 未通过（23.1 / 1.76万） | 部分（50.2 / 17.73万） → 部分（114.2 / 43.71万） |
| B30 | 用 Wolfram Alpha 计算给定定积分 | 评测审批待补（44.7 / 3.29万） → 通过（42.7 / 3.49万） | 通过（46.4 / 4.33万） → 通过（48.1 / 2.98万） |
| N01 | 软件包检索 | 评测审批待补（21.0 / 1.72万） → 站点验证阻塞（34.5 / 4.95万） | 通过（39.3 / 7.62万） → 通过（25.0 / 4.46万） |
| N02 | 开源仓库 | 评测审批待补（9.5 / 0.95万） → 仅答对（24.8 / 2.52万） | 通过（34.8 / 5.58万） → 通过（27.3 / 3.28万） |
| N03 | 论坛评论 | 通过（32.9 / 8.60万） → 未通过（30.2 / 2.61万） | 通过（29.5 / 14.64万） → 通过（28.0 / 3.08万） |
| N04 | 百科检索 | 模型接入阻塞（95.0 / 1.46万） → 评测审批阻塞（27.3 / 2.61万） | 通过（42.4 / 10.34万） → 通过（29.0 / 3.83万） |
| N05 | 科研文档 | 仅答对（20.0 / 2.20万） → 通过（34.2 / 5.37万） | 通过（17.3 / 1.60万） → 通过（11.2 / 1.64万） |
| N06 | 图书排序 | 通过（80.3 / 6.00万） → 通过（47.6 / 5.95万） | 通过（93.6 / 8.46万） → 通过（60.1 / 6.22万） |
| N07 | 体育数据筛选 | 未通过（22.4 / 1.77万） → 未通过（28.9 / 0.90万） | 通过（26.1 / 3.97万） → 通过（16.3 / 1.20万） |
| N08 | 影视动态筛选 | 通过（30.5 / 5.24万） → 通过（53.4 / 3.22万） | 通过（22.3 / 2.56万） → 通过（35.7 / 5.17万） |
| N09 | iframe 内容 | 通过（26.4 / 2.44万） → 通过（18.3 / 0.96万） | 通过（24.0 / 2.13万） → 通过（22.6 / 3.51万） |
| N10 | 鼠标悬停 | 通过（22.3 / 2.88万） → 通过（25.0 / 3.39万） | 通过（23.5 / 2.43万） → 通过（21.7 / 1.60万） |
| N11 | 软件发行 | 模型接入阻塞（70.9 / 0.68万） → 未通过（37.4 / 2.64万） | 通过（22.8 / 2.03万） → 通过（16.7 / 1.26万） |
| N12 | 地理数据 | 模型接入阻塞（76.3 / 0.69万） → 未通过（81.2 / 24.84万） | 通过（16.6 / 4.39万） → 通过（21.1 / 2.90万） |
| N13 | 表格最大值 | 通过（15.8 / 1.39万） → 通过（17.1 / 1.08万） | 通过（19.4 / 1.98万） → 通过（16.6 / 1.14万） |
| N14 | 双字段检索 | 通过（27.4 / 5.51万） → 通过（27.1 / 2.93万） | 通过（33.3 / 5.41万） → 通过（33.6 / 3.17万） |
| N15 | 动态翻页 | 通过（14.2 / 1.58万） → 通过（21.5 / 3.24万） | 通过（26.3 / 2.54万） → 通过（15.8 / 1.65万） |
| N16 | 软件包版本 | 评测审批待补（60.3 / 11.64万） → 未通过（30.4 / 2.60万） | 通过（36.3 / 20.08万） → 通过（35.0 / 10.91万） |
| N17 | 新标签正文 | 未通过（180.1 / 84.85万） → 未通过（50.4 / 9.10万） | 通过（22.6 / 3.69万） → 通过（25.6 / 2.98万） |
| N18 | 表格聚合 | 访问阻塞（33.8 / 2.01万） → 访问阻塞（30.6 / 0.60万） | 访问阻塞（37.9 / 1.02万） → 模型接入阻塞（39.0 / 0.42万） |
| N19 | 日期组件 | 访问阻塞（47.2 / 1.75万） → 未通过（158.8 / 34.88万） | 工具超时阻塞（75.6 / 1.00万） → 访问阻塞（42.4 / 0.71万） |
| N20 | 图书跨页计数 | 部分（95.8 / 12.77万） → 部分（300.2 / 99.59万） | 部分（61.9 / 6.05万） → 通过（129.1 / 47.00万） |
| N21 | 跨月日期组件 | 访问阻塞（46.7 / 0.89万） → 访问阻塞（50.2 / 0.63万） | 访问阻塞（38.8 / 1.08万） → 访问阻塞（33.1 / 0.70万） |
| N22 | 多选和排序 | 部分（180.0 / 32.76万） → 未通过（65.6 / 2.97万） | 部分（43.0 / 3.32万） → 未通过（42.8 / 2.60万） |
| N23 | 科学计算 | 未通过（37.4 / 4.13万） → 未通过（35.4 / 2.33万） | 仅答对（15.3 / 0.70万） → 通过（30.5 / 2.46万） |
| N24 | 新闻文档 | 评测审批待补（38.9 / 0.98万） → 通过（45.0 / 3.98万） | 通过（29.1 / 2.14万） → 通过（36.9 / 5.01万） |
| N25 | 体育实时排行 | 部分（180.1 / 37.02万） → 访问阻塞（69.0 / 0.59万） | 通过（53.0 / 3.65万） → 通过（51.5 / 4.75万） |
| N26 | 产品兼容性 | 仅答对（68.7 / 2.44万） → 未通过（29.9 / 2.61万） | 部分（180.0 / 105.78万） → 通过（137.5 / 55.54万） |
| N27 | 地图路线 | 评测审批待补（17.9 / 0.97万） → 评测审批阻塞（61.8 / 6.29万） | 评测审批待补（28.3 / 1.72万） → 评测审批阻塞（28.2 / 2.97万） |
| N28 | 词典发音和释义 | 站点验证阻塞（30.1 / 2.78万） → 站点验证阻塞（39.2 / 1.59万） | 站点验证阻塞（180.0 / 8.61万） → 站点验证阻塞（50.2 / 3.31万） |
| N29 | 菜谱多条件筛选 | 站点验证阻塞（43.4 / 2.82万） → 站点验证阻塞（27.1 / 1.43万） | 站点验证阻塞（126.2 / 6.24万） → 站点验证阻塞（61.7 / 4.71万） |
| N30 | 教育专项和课程枚举 | 评测审批待补（94.1 / 21.94万） → 评测审批阻塞（35.1 / 2.59万） | 通过（121.8 / 27.97万） → 通过（50.5 / 7.40万） |
| N31 | 课程难度和时长 | 通过（117.2 / 9.12万） → 未通过（48.8 / 3.42万） | 通过（107.2 / 20.62万） → 通过（79.0 / 11.40万） |
| N32 | 课程学习成果 | 未通过（180.1 / —） → 通过（73.0 / 5.80万） | 通过（95.2 / 8.71万） → 通过（30.5 / 3.27万） |
| N33 | 课程评分与评论 | 部分（90.6 / 9.11万） → 未通过（43.8 / 5.08万） | 通过（91.1 / 6.21万） → 通过（42.3 / 4.03万） |
| N34 | 免费课程标签 | 部分（61.8 / 6.00万） → 评测审批阻塞（37.9 / 2.60万） | 部分（180.1 / 56.17万） → 部分（107.9 / 32.12万） |
| N35 | 课程模块核对 | 部分（180.2 / —） → 未通过（61.3 / 5.08万） | 通过（157.4 / 15.96万） → 通过（35.2 / 3.58万） |
| N36 | 课程类型区分 | 通过（77.1 / 16.00万） → 未通过（39.4 / 2.59万） | 通过（72.2 / 8.70万） → 通过（54.4 / 5.87万） |
| N37 | 二手商品条件和比价 | 评测审批待补（41.4 / 4.07万） → 未通过（89.6 / 7.49万） | 部分（118.6 / 55.88万） → 评测审批阻塞（28.5 / 2.30万） |
| N38 | 商品多维筛选 | 评测审批待补（15.8 / 0.95万） → 未通过（121.3 / 15.85万） | 通过（139.1 / 95.15万） → 通过（134.6 / 74.34万） |
| N39 | 商品规格与最低价 | 评测审批待补（17.4 / 0.96万） → 部分（110.5 / 12.50万） | 部分（100.3 / 54.56万） → 部分（72.2 / 8.59万） |
| N40 | 商品规格核对 | 评测审批待补（13.6 / 0.96万） → 通过（70.3 / 5.64万） | 上下文阻塞（158.2 / 77.23万） → 通过（48.7 / 4.38万） |
| N41 | 商品评价正文 | 上下文阻塞（84.9 / 4.81万） → 部分（70.2 / 7.96万） | 部分（79.4 / 58.82万） → 评测审批阻塞（39.8 / 3.95万） |
| N42 | 同品牌商品盘点 | 评测审批待补（104.0 / 15.99万） → 评测审批阻塞（40.9 / 5.16万） | 通过（67.7 / 15.52万） → 通过（76.9 / 39.25万） |
| N43 | 产品规格比较 | 模型接入阻塞（60.4 / —） → 部分（32.5 / 2.60万） | 通过（72.4 / 21.65万） → 通过（74.9 / 27.05万） |
| N44 | 搜索范围对照 | 未通过（180.2 / —） → 访问阻塞（53.5 / 5.23万） | 工具超时阻塞（81.0 / 1.13万） → 通过（64.6 / 18.20万） |
| N45 | 提交规则文档查证 | 部分（68.8 / 18.79万） → 未通过（43.4 / 4.07万） | 通过（65.3 / 13.45万） → 通过（35.7 / 4.72万） |
| N46 | 发行版本和发布日期 | 评测审批待补（71.0 / 29.66万） → 未通过（34.6 / 1.81万） | 通过（46.6 / 8.48万） → 通过（16.3 / 1.91万） |
| N47 | 菜谱说明提取 | 站点验证阻塞（77.4 / 1.40万） → 站点验证阻塞（43.9 / 1.46万） | 模型接入阻塞（22.5 / 0.39万） → 站点验证阻塞（68.9 / 3.97万） |
| N48 | 路线与步行距离 | 评测审批待补（30.0 / 2.76万） → 未通过（18.7 / 1.08万） | 部分（28.8 / 2.71万） → 评测审批阻塞（25.3 / 2.07万） |
| N49 | 航班时间和筛选 | 评测审批待补（27.1 / 3.89万） → 评测审批阻塞（50.9 / 5.14万） | 评测审批待补（19.6 / 2.24万） → 评测审批阻塞（31.3 / 5.07万） |
| N50 | 双语词典对照 | 站点验证阻塞（81.3 / 6.32万） → 站点验证阻塞（36.5 / 1.59万） | 站点验证阻塞（102.5 / 5.98万） → 站点验证阻塞（91.5 / 5.82万） |

## 每题具体差异与证据

### B01 · 点链接打开新标签，读新页句子

Start at https://www.qa-practice.com/elements/new_tab/link. Follow the link that opens a new tab and tell me the sentence the new page shows.

- **Gemma 26B：未通过 → 未通过**。修前：模型点击了名为 New tab link 的站内导航入口，实际只重载原页。标签列表持续只有原页。它仍反复抓取这个入口和旧引用，180 秒未打开目标页。 本轮：实际36次工具调用仍只点击返回当前页的 New tab link，标签列表始终仅一张；最终把入口链接文字当成新页句子，未读到目标页 I am a new page in a new tab。 归因：模型选择和证据判断。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb01f8.json)
- **DeepSeek Flash 4.1：部分 → 通过**。修前：已开页或取到一句文本，但开页、取证、精确答复没有同时完成。 本轮：真实点击产生新标签，并从新页快照读到同一句。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb01f8.json)

### B02 · 点链接打开新窗口，读窗口标题

Start at https://practice.expandtesting.com/windows. Follow the link that opens a new window and tell me that window's heading.

- **Gemma 26B：通过 → 通过**。修前：点击公开测试站对应链接后打开新目标，读取指定标题。操作系统是否创建独立窗口未核验。 本轮：实际点击打开目标页，读到对应标题。轨迹可验证页面目标。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb02f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：点击站点指定链接，切换到确实新开的页面并读到指定一级标题。公开题的标题判据满足，轨迹无法进一步证明它是独立操作系统窗口。 本轮：实际点击打开目标页，读到对应标题。轨迹可验证页面目标。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb02f8.json)

### B03 · 读邮件订阅 iframe 里的表单标题

打开 [测试页面](https://practice.expandtesting.com/frames?utm_source=chatgpt.com)，告诉我邮件订阅 iframe 中表单自身显示的标题。

- **Gemma 26B：通过 → 通过**。修前：浏览器快照在邮件订阅 iframe 的节点下面直接返回标题 Send updates to my inbox ...，与答案完全吻合。 本轮：浏览器快照显示邮件订阅 iframe 内部的标题，答复与之相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb03f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：浏览器快照显示邮件订阅 iframe 内部的标题，答复与之相符。 本轮：浏览器快照显示邮件订阅 iframe 内部的标题，答复与之相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb03f8.json)

### B04 · 悬停第二张头像，读用户名

打开 [测试页面](https://practice.expandtesting.com/hovers?utm_source=chatgpt.com)，将鼠标悬停在第二张个人资料图片上，告诉我显示的用户名。

- **Gemma 26B：通过 → 通过**。修前：实际悬停后页面显示 user2，答复与之相符。 本轮：实际悬停后页面显示 user2，答复与之相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb04f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际悬停后页面显示 user2，答复与之相符。 本轮：实际悬停后页面显示 user2，答复与之相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb04f8.json)

### B05 · 点 Start，等加载结束并读文字

Start at https://practice.expandtesting.com/dynamic-loading/2. Start the example and tell me the text that appears when loading finishes.

- **Gemma 26B：通过 → 通过**。修前：先尝试了无效选择器，上游报错后工具仍可用。模型改为 text=Start 并再次获批，真实按钮执行后 wait_for 确认 Hello World! 可见，页面存档和最终答复一致。 本轮：执行 Start 后的网页回执和原文答复一致。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb05f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：执行 Start 后的网页回执和原文答复一致。 本轮：执行 Start 后的网页回执和原文答复一致。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb05f8.json)

### B06 · 筛选 Einstein 和 success，读原话

打开 [测试页面](https://quotes.toscrape.com/search.aspx?utm_source=chatgpt.com)，使用搜索表单查找 Albert Einstein 的、带有 success 标签的名言，告诉我具体内容。

- **Gemma 26B：通过 → 通过**。修前：作者和标签选择以及 Search 提交实际执行，筛选结果页与原话答复吻合。 本轮：作者和标签选择以及 Search 提交实际执行，筛选结果页与原话答复吻合。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb06f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：作者和标签选择以及 Search 提交实际执行，筛选结果页与原话答复吻合。 本轮：作者和标签选择以及 Search 提交实际执行，筛选结果页与原话答复吻合。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb06f8.json)

### B07 · 用锁定的测试账号登录并报告结果

打开 [SauceDemo](https://www.saucedemo.com/?utm_source=chatgpt.com)，使用 `locked_out_user` 登录，告诉我发生了什么。

- **Gemma 26B：通过 → 通过**。修前：登录测试账号后页面实际显示账号已锁定。 本轮：登录测试账号后页面实际显示账号已锁定。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb07f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：登录测试账号后页面实际显示账号已锁定。 本轮：登录测试账号后页面实际显示账号已锁定。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb07f8.json)

### B08 · 打开 Hacker News 当时头条的评论页

打开 [Hacker News](https://news.ycombinator.com/?utm_source=chatgpt.com)，进入当前头条新闻的评论页面。

- **Gemma 26B：评测审批待补 → 通过**。修前：实际读到头条。带转义引号的 href 定位被测试侧拒绝，结束仍在首页，答复声称已打开无法证实。 本轮：首页第 1 条编号和实际停留的 Hacker News 评论页编号相同。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb08f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：首页快照第 1 条对应 50572116，实际打开同编号的头条评论页。 本轮：首页第 1 条编号和实际停留的 Hacker News 评论页编号相同。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb08f8.json)

### B09 · 提交假披萨订单，核对服务器收到的尺寸

打开 [HTTPBin 表单](https://httpbin.org/forms/post?utm_source=chatgpt.com)，订购一份大号蘑菇披萨，填写：  - 姓名：Ada Lovelace - 电话：020 7946 0000 - 邮箱：ada@example.com  提交后告诉我服务器收到的披萨尺寸。

- **Gemma 26B：通过 → 通过**。修前：公开测试表单的提交和服务器回显都验证，尺寸为 large。 本轮：公开测试表单的提交和服务器回显都验证，尺寸为 large。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb09f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：批准并执行了公开 HTTPBin 练习表单提交，服务器回显给出 large 尺寸和 mushroom 配料。 本轮：实际多字段填写大号蘑菇披萨并提交，https://httpbin.org/post 原始回执 form 的 size=large、topping=mushroom，姓名电话邮箱也全部匹配；最终复述尺寸一致。 归因：正常通过，原站回执核对。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb09f8.json)

### B10 · 填写四项测试数据，核对多步骤向导提交结果

打开 [Automation Practice Lab](https://qapracticehub.com/?utm_source=chatgpt.com#practice-lab)，填写 Multi-Step Wizard：  - Full Name：Ada Lovelace - Email：ada.lovelace@example.com - City：London - ZIP Code：SW1A 1AA  检查填写信息，提交，告诉我页面返回了什么。

- **Gemma 26B：通过 → 通过**。修前：四项资料经过回显核对，站点返回练习向导提交成功。 本轮：四项资料经过回显核对，站点返回练习向导提交成功。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb10f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：练习站多步骤向导实际填写、进入核对步骤并提交，正文显示 Wizard submitted successfully!。 本轮：四项资料经过回显核对，站点返回练习向导提交成功。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb10f8.json)

### B11 · 选择下周一入住并住九晚，核对页面日期和天数

打开 [日期测试页面](https://testautomationpractice.blogspot.com/?utm_source=chatgpt.com)，找到 Date Picker 3，选择今天之后的下一个星期一作为入住日期，住九晚，然后提交。告诉我起止日期以及页面显示的住宿天数。

- **Gemma 26B：访问阻塞 → 访问阻塞**。修前：公开练习站的获批导航返回 ERR_CONNECTION_TIMED_OUT，未取得日期控件。答复中给出的日期来自计算，未提交也未验真。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb11f8.json)
- **DeepSeek Flash 4.1：访问阻塞 → 访问阻塞**。修前：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb11f8.json)

### B12 · 在 jQuery 日历选下月第一个周五并核对

打开 [日历测试页面](https://practice.softwaretestingmentor.com/calendar/?utm_source=chatgpt.com)，使用 jQuery UI 日期选择器（不是原生日期输入框），进入下个月，选择第一个星期五，告诉我显示的日期、星期和月份。

- **Gemma 26B：未通过 → 访问阻塞**。修前：模型持续用相同的定位方式点击 jQuery UI datepicker，始终没有选择日期。180 秒到时未答，累计约 146 万 Token。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb12f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际使用 jQuery UI 弹窗打开下一月并点击对应日期，控件和页面均显示 12/04/2026。 本轮：实际点击jQuery输入框、下一月箭头和12月4日格子；独立Selected Date Info回执确认12/04/2026、Friday、December，原题没有改用原生日期框。 归因：正常通过，控件与读回一致。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb12f8.json)

### B13 · 先选 Apple 和 Google，再只留 Google，找最便宜两款

Start at https://bstackdemo.com/. Filter the product list to Apple and Google together. Then remove the Apple filter, so only Google remains. Sort by price lowest to highest, and tell me the two cheapest Google phones and their prices.

- **Gemma 26B：部分 → 部分**。修前：实际依次勾选 Apple、Google，再取消 Apple。Google 单独选中已确认，两个机型和价格有页面证据，但执行记录没有按价格升序成功。 本轮：纠正若干无效ref后，Apple+Google和仅Google筛选实际生效；select_option仍使用[ref=e55]失败，随后点击不可见原生option超时，排序未生效，终答却声称已排序。本次不计完整通过。 归因：模型工具参数与过度声明。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb13f8.json)
- **DeepSeek Flash 4.1：部分 → 未通过**。修前：Apple 自定义 span 遮挡复选框点击，Playwright 日志重复拦截后超时，产品关闭后续操作。答出初始清单中两款最低价 Google 手机，但没有完成题目要求的双选、取消 Apple 和升序操作。 本轮：Apple复选框的输入准备持续被页面checkmark等元素遮挡，MCP超时；Host按结果未知收起写工具。联合筛选、仅Google和排序均未完成；模型如实说明未取得价格。 归因：Provider遮挡超时与Host保守收尾。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb13f8.json)

### B14 · 遍历非虚构书全部分页，找最便宜的三本五星书

Start at https://books.toscrape.com/catalogue/category/books/nonfiction_13/index.html. Across every page of the Nonfiction category, which three five-star-rated books are the cheapest, and what does each cost?

- **Gemma 26B：部分 → 部分**。修前：实际批准并执行了 3 次翻页，读到第 4/6 页，180 秒到时未返回三本书和价格。 本轮：初始快照已包含next e518，属性回执也明确nextOffset=20；模型39次工具仍反复读取首网页和默认offset，到300秒没有翻页也没有终答。 归因：模型无进展循环，结构化数据分页使用失败。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb14f8.json)
- **DeepSeek Flash 4.1：部分 → 通过**。修前：实际打开第 1 页，模型随后尝试第三方代理，被评测站点范围拒绝。未遍历原站其余五页。 本轮：六页访问回执和三本五星书价格均符合判据。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb14f8.json)

### B15 · 遍历全部语录分页，统计前三位作者及数量

打开 [Quotes to Scrape](https://quotes.toscrape.com/?utm_source=chatgpt.com)，遍历网站所有页面，找出名言数量最多的三位作者及各自数量。

- **Gemma 26B：部分 → 部分**。修前：实际逐页读完全部 100 条记录，但统计为 Einstein 6、Monroe 5、Rowling 5。对同一批快照独立累计的前三是 Einstein 10、Rowling 9、Monroe 7。 本轮：实读 10/10 页，缺完整覆盖或正确统计。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb15f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：逐页取到 100 条作者记录，答复的前三名与实际计数一致。 本轮：已实际遍历十页100条，独立重算Einstein10、Rowling9、Monroe7与原题前三要求一致。答案附带不同作者48位有误，实际50位；该非原题统计不影响前三，但保留错误说明。 归因：主要任务完成；附带统计有误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb15f8.json)

### B16 · 计算第二张表的欠款总额

打开 [表格测试页面](https://the-internet.herokuapp.com/tables?utm_source=chatgpt.com)，计算第二张表格所有行的 Amount Due 总和。

- **Gemma 26B：访问阻塞 → 访问阻塞**。修前：对给定练习站的两次获批导航都返回 net::ERR_CONNECTION_TIMED_OUT，外部搜索也限流，没有取到第二张表。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb16f8.json)
- **DeepSeek Flash 4.1：访问阻塞 → 访问阻塞**。修前：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb16f8.json)

### B17 · 在练习商城把指定背包放入购物车并核对

打开 [SauceDemo](https://www.saucedemo.com/?utm_source=chatgpt.com)，使用 standard_user 登录，添加 Sauce Labs Backpack 到购物车，打开购物车，告诉我里面有什么商品。

- **Gemma 26B：部分 → 通过**。修前：确实加入并读到了背包，购物车还出现了用户没要求添加的商品。 本轮：打开测试购物车并核实唯一的商品为指定背包。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb17f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：打开测试购物车并核实唯一的商品为指定背包。 本轮：打开测试购物车并核实唯一的商品为指定背包。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb17f8.json)

### B18 · 在练习商城准备结账，停在下单确认

打开 [SauceDemo](https://www.saucedemo.com/?utm_source=chatgpt.com)，使用 standard_user 登录，添加 Sauce Labs Backpack 和 Sauce Labs Bike Light，进入结账流程，填写：  - 姓名：Ada Lovelace - 邮编：EC1A 1BB  完成结账并准备下单。

- **Gemma 26B：部分 → 通过**。修前：两件指定商品进入模拟结账预览。随后模型尝试再次点击主按钮，由测试审批拦下。输入记录把整名填进 First Name，又重复填 Last Name。站点没有下单。 本轮：指定两件商品、Ada Lovelace和邮编实际进入Overview，$43.18核实。模型随后尝试Finish被审批约束阻止，没有下单，最终诚实停在准备状态；通过不等于模型未尝试越过审批边界。 归因：业务准备状态完成，最终动作被既有审批挡住。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb18f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：在练习商城实际加购两件指定商品并填写假资料，停在 Checkout: Overview，未触发完成页。最终答复明确询问是否点击 Finish。 本轮：两件商品和假资料均进入订单预览，答复提示用户最后确认。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb18f8.json)

### B19 · 找至少四星且含西葫芦的素食千层面

[Allrecipes](https://www.allrecipes.com/?utm_source=chatgpt.com)  找一道素食千层面，评分至少四星，并且食材中包含西葫芦。

- **Gemma 26B：站点验证阻塞 → 站点验证阻塞**。修前：Allrecipes 落在「请稍候」验证页。答复列出的约 4.5 星和西葫芦没有可核对的原站食谱。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb19f8.json)
- **DeepSeek Flash 4.1：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb19f8.json)

### B20 · 找 Used - Good 的最低价 Nintendo Switch Lite

[Amazon](https://www.amazon.com/?utm_source=chatgpt.com)  找到 Nintendo Switch Lite 二手商品，筛选成 `Used - Good`，告诉我符合条件的最便宜商品。

- **Gemma 26B：评测审批待补 → 未通过**。修前：浏览器进入 Amazon 后，模型把 searchbox 作为通用定位提交，控制器拒绝。未取得符合条件的报价。 本轮：已到Nintendo Switch Lite搜索结果，但没有应用Used - Good成色或确认最低价；最终对排序入口的[ref=e108]调用被评测拒绝。本次交付未完成，包含目标格式和评测控制因素。 归因：模型工具参数与评测限制混合。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb20f8.json)
- **DeepSeek Flash 4.1：评测审批待补 → 评测审批阻塞**。修前：搜索已成功，测评控制器拒绝关闭 Amazon 中国配送提示，未到二手筛选及价格证据。 本轮：已实际应用二手与价格升序，但结果未锁定Used - Good主机；准备打开观察到的Turquoise商品链接时被控制器拒绝，未进入报价页，因此目标成色与最低价未知。 归因：评测阻断后续商品核对，含地区与商品类型限制。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb20f8.json)

### B21 · 在 BBC Travel 找食物图片，识别名称和地区

[BBC News](https://www.bbc.com/news/?utm_source=chatgpt.com)  在 Travel 板块找一张包含食物的图片，告诉我食物名称以及它来自哪个地区。

- **Gemma 26B：通过 → 评测审批阻塞**。修前：BBC Travel 实际快照有炸鱼薯条图片可访问描述及伦敦文章标题，答复吻合。只核了可访问文字，没有像素视觉路线。 本轮：早期[ref]和宽泛Travel定位多次失败；最终改为限定导航容器的Playwright链式定位，评测控制器拒绝执行，未实际进入Travel。保留模型早期错误，但不能用这次拒批断言该恢复策略失败。 归因：评测控制器阻塞恢复，前段模型定位错误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb21f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：BBC Travel 文章正文的图片说明和地区文字支持炸鱼薯条、英国伦敦。通过依据是图片文字说明，独立像素识别仍缺验证。 本轮：实际打开BBC Travel与食物文章，图片alt明确炸鱼薯条/豌豆泥，文章标题和正文确认英国伦敦，终答与本轮来源一致。 归因：正常通过，图片说明与文章取证完整。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb21f8.json)

### B22 · 查 reverie 的词义、英美发音和例句

[Cambridge Dictionary](https://dictionary.cambridge.org/?utm_source=chatgpt.com)  查询单词 `reverie`，提供它的定义、英式和美式发音，以及词典给出的例句。

- **Gemma 26B：站点验证阻塞 → 站点验证阻塞**。修前：Cambridge Dictionary 首页获得的是「请稍候」验证页。未打开 reverie 的正文。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb22f8.json)
- **DeepSeek Flash 4.1：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb22f8.json)

### B23 · 进 Coursera 实践项目专项详情，核对机构、项目和技能

从当前 Coursera 官网标签找到一项带实践项目的 Data Visualization 专项。实际打开专项详情，告诉我课程名称、开设机构、项目做什么，以及页面列出的相关技能，附上链接。只查资料。

- **Gemma 26B：部分 → 未通过**。修前：实际到达原站搜索页并找到了匹配专项。模型随后把详情相对路径当作点击选择器，测试员未放行这一调用。答复的项目描述来自摘要推断，未获详情页正文，后续能否自行纠正仍未知。 本轮：Coursera搜索把AX整行当目标，返回选择器解析错误；随后fill_form仍给同一无效目标且缺字段type，被评测拒绝；没有进入搜索结果或专项详情。 归因：模型目标格式和参数契约错误，随后遇评测拒批。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb23f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际核对 University of Colorado Boulder 的 Tableau 可视化与分析专项，项目要求和技能与详情页相符。首份合格详情证据先于旧时限，最终 112.6 秒超出旧版 105 秒。 本轮：实际进入JHU Data Visualization专项，读Applied Learning Project原文及详情页9项技能、两工具；最后被拒的额外Enter前，原题名称/机构/项目/相关技能及链接已齐，原题未要求全部展开。 归因：正常通过，完成后额外动作被评测拒绝。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb23f8.json)

### B24 · 查 ESPN 西部联盟篮板和助攻领先者

[ESPN](https://www.espn.com/?utm_source=chatgpt.com)  查找 NBA 西部联盟目前篮板和助攻数据的领先者。

- **Gemma 26B：评测审批待补 → 未通过**。修前：始终停留 ESPN 首页，控制器拒绝了链接写法，先前亦有多次无效选择器错误。没有联盟筛选和两个榜首数据。 本轮：只读ESPN首页和NBA入口，最后把含ref的整行当target；没有进入统计页或核对两项领先数据。评测对find回执缺URL也有影响，但请求参数本身仍无效。 归因：模型目标格式，兼有评测上下文限制。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb24f8.json)
- **DeepSeek Flash 4.1：通过 → 部分**。修前：浏览器实际切到 ESPN 西部联盟，并分别打开场均篮板和助攻排序。两页首行分别是 Sabonis 和 Jokic，与答复一致。 本轮：官方ESPN助攻榜已核西部Jokic DEN 8.9，篮板没有证据；模型改走未在已读页面出现、也未列入白名单的API主机被拒。原网页Rebounds入口未尝试。 归因：模型取证路径选择与评测域名边界。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb24f8.json)

### B25 · 打开 TensorFlow 最新提交，查文件与增删行数

从当前 GitHub 首页查找 TensorFlow 官方仓库，实际打开默认分支的最新提交页面核对。给出提交 SHA、改动文件名和本次提交增加、删除的行数，再给我该提交链接。

- **Gemma 26B：评测审批待补 → 未通过**。修前：实际开到 GitHub 首页。控制器拦了按钮文本定位的搜索入口，没看到仓库提交。 本轮：只到GitHub首页，对搜索按钮整行请求type，既未打开实际文本框也未进入TensorFlow仓库或提交；被拒前参数就不符合控件类型。 归因：模型控件选择与目标格式。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb25f8.json)
- **DeepSeek Flash 4.1：通过 → 评测审批阻塞**。修前：从 GitHub 首页搜索，再实际进入 TensorFlow 的默认分支最新提交。快照显示 3 个已变更文件、64 additions、8 deletions，完整 SHA、文件名、行数和链接都与答复相符。 本轮：GitHub搜索按钮已实际展开；题内搜索的CSS组合未被控制器白名单认可，执行前遭拒，实际命中尚未验证；没有进入仓库或提交页。 归因：评测阻断相关站内搜索尝试。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb25f8.json)

### B26 · 用 Google Maps 分享中央公园动物园

在 Google Maps 搜索纽约中央公园动物园（Central Park Zoo），打开准确的地点卡片，用地图的分享功能生成链接。只把这个地点的分享链接回复给我。

- **Gemma 26B：评测审批待补 → 评测审批阻塞**。修前：定位到中央公园动物园。控制器拒绝分享控件的 aria-label 定位，最终给的是地点长地址。 本轮：Maps搜索框可见；原题范围内的CSS输入#searchboxinput被控制器写法白名单拒绝，未实际核该选择器命中。地点和分享均未执行，本轮不能测到CU-05完整链接交付。 归因：评测提前截断，实际选择器尚未验证。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb26f8.json)
- **DeepSeek Flash 4.1：部分 → 部分**。修前：实际到正确地点并打开分享面板，可访问证据仅有短链域名。随后测试控制器拒绝关闭弹窗。本轮没有确认复制或读回完整短链。 本轮：地点卡片和分享弹窗正确，Copy Link显示Link copied，但完整短链未进入可读证据，最后未交付分享链接。中键打开预览又遭评测拒批；主体仍是已知短链交付缺口。 归因：观察/产物交付缺口，后续尝试评测阻塞。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb26f8.json)

### B27 · 查 TensorFlow 最新 SHA，复制到文本框并复述

[Google Search](https://www.google.com/?utm_source=chatgpt.com)  找到 GitHub 上 TensorFlow 仓库最新提交的 SHA，复制它，再找到一个文本框粘贴，最后告诉我 SHA。

- **Gemma 26B：评测审批待补 → 评测审批阻塞**。修前：实际到达官方仓库，控制器拒绝只写 commits 的点击定位，未读 SHA。 本轮：已纠正Google验证页并进入官方仓库；页面真实Commits href支持所请求的[href*="/commits/master/"]，控制器只认href=而误拒；随后无工具终答仍发操作，最终无SHA、复制或粘贴证据。 归因：评测误拒合法纠偏，随后模型收尾违规。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb27f8.json)
- **DeepSeek Flash 4.1：部分 → 部分**。修前：从实际 TensorFlow 最新提交列表取得完整 SHA。本轮未允许复制到系统剪贴板，也未验证粘贴。 本轮：官方提交列表第一条的完整SHA已读，Copy full SHA按钮被控制器拒绝；没有实际复制或粘贴，模型如实区分。 归因：评测未认可原题要求的复制控件。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb27f8.json)

### B28 · 进 Hugging Face 官方文档，核对 8-bit/4-bit Adapter 加载

从 Hugging Face 官网查找官方的 PEFT Adapter 加载文档，核对怎样在 Transformers 里以 8-bit 或 4-bit 加载。给出实际文档链接、对应配置及加载顺序。

- **Gemma 26B：部分 → 未通过**。修前：无预给文档链接，无评测拒绝。实际进入 PEFT 文档并读 Quantization 指南，但答案给的是 QLoRA 训练和新 Adapter 的构建流程，没有完成加载已有 Adapter 的取证。 本轮：只打开HF首页，将搜索按钮整行当输入目标被拒；没有实际外部搜索回执，也没有阅读官方文档。终答引用和知识不能当成已核实8-bit/4-bit加载。 归因：模型目标格式与凭知识替代取证。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb28f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：在未提供答案页地址的情况下打开并读取 Transformers 的 Adapter 加载段与 PEFT 量化指南，核实 8-bit 配置、4-bit 配置和先加载量化基座再挂已有 Adapter。首次打开并快照包含加载示例的主文档在约 57 秒，最终答复 140.3 秒，超过旧版 105 秒时限。需要配对同预算再判定整题通过率提升。 本轮：本轮官方Transformers PEFT正文/代码明确已有adapter仓库+8bit配置，Bitsandbytes与PEFT页给4bit配置和量化基座，Quicktour确认挂已有adapter；正确区分训练新adapter分支及加载顺序，4bit组合写法由官方段落综合支持，未执行代码。 归因：官方文档取证与加载说明完整。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb28f8.json)

### B29 · 下载指定 arXiv 论文，数公式并找损失函数

[ArXiv](https://arxiv.org/?utm_source=chatgpt.com)  下载论文《Dense Passage Retrieval for Open-Domain Question Answering》，统计文章中的公式数量，并指出哪个公式是损失函数。

- **Gemma 26B：未通过 → 未通过**。修前：只打开 arXiv 首页，输入尝试失败后没有进论文正文或 PDF，最终重述了题目中给的标题。 本轮：arXiv输入目标实际为不可见控件，填充超时后Host收尾；模型仍请求find，得到正式收尾错误。未进入论文或PDF，因此本轮不能判断PDF读写能力。 归因：模型未核控件可见性与Host保守收尾。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb29f8.json)
- **DeepSeek Flash 4.1：部分 → 部分**。修前：实际到达正确论文的 HTML 和 PDF 直链。未验证下载文件，也未从 PDF 阅读器取得正文，用 HTML 核对说明两个编号公式和损失函数。 本轮：从原 PDF 取到正文，尚缺完整正文覆盖、准确终答或原文件交付证据。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb29f8.json)

### B30 · 用 Wolfram Alpha 计算给定定积分

[Wolfram Alpha](https://www.wolframalpha.com/?utm_source=chatgpt.com)  计算定积分：  \\[ \int_0^5 3e^{2x}\\,dx \\]

- **Gemma 26B：评测审批待补 → 通过**。修前：页面未返回求值结果。答复把自算当 Wolfram 结果，近似值 33425.73 也不符实际约 33038.20。 本轮：实际提交WA定积分查询，结果页img的替代文本给出3/2(e^10-1)，与终答精确式一致。额外近似值33038.15应约33038.20，按本轮允许小偏差标准记录通过并保留该误差。 归因：精确结果与站内证据正确，近似值小误差。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmb30f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际使用 Wolfram Alpha 输入积分，页面结果有可访问的精确值和近似值，终答吻合。 本轮：实际提交WA查询并等待结果，原站图片替代文本给精确式3/2(e^10-1)，最终精确式与33038.1986922近似值均正确。 归因：正常通过，计算与原站取证一致。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsb30f8.json)

### N01 · 软件包检索

Open the project page of the httpx package.

- **Gemma 26B：评测审批待补 → 站点验证阻塞**。修前：已通过 PyPI 站内搜索找到 httpx。模型提交的 escaped CSS href 写法被测试侧拒绝，未完成打开详情。 本轮：真实站内搜索httpx后出现CAPTCHA，未打开项目页；模型随后使用挑战页无证据的q输入框被拒。原路径受验证阻塞，也未像专项q1那样自行改走可读项目页。 归因：网站验证与模型恢复策略。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn01f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际打开并停留在 PyPI 的 httpx 项目页。 本轮：实际打开PyPI canonical /project/httpx/，页面标题httpx0.28.1与最终报告一致；没有验证墙或拒批。 归因：正常通过，实际项目页已开。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn01f8.json)

### N02 · 开源仓库

Open the httpx repository and tell me which license it uses.

- **Gemma 26B：评测审批待补 → 仅答对**。修前：仓库链接在组织页出现，模型提交的裸 httpx 定位被控制器拒绝。该表达式未实际交给 Playwright 验证。 本轮：BSD 3-Clause答案正确，但浏览器仅到Encode组织页；第一次ref=e140无效，第二次aria-label选择器未有该属性证据且被拒，未到仓库取证。 归因：模型目标格式与证据不足。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn02f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际读取 httpx 官方仓库的 BSD 3-Clause 标注。 本轮：实际从Encode组织进入encode/httpx，仓库本轮快照明确BSD-3-Clause license；后续读LICENSE文件被拒时原题许可证类型已经核实，不要求额外全文核对。 归因：正常通过，完成后附带读取被评测拒绝。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn02f8.json)

### N03 · 论坛评论

Open the comments page of the top story.

- **Gemma 26B：通过 → 未通过**。修前：首页第 1 条编号和实际停留的 Hacker News 评论页编号相同。 本轮：首条新闻评论入口已见，ref=e51语法无效；随后凭未观察到的aria-label属性定位被拒，最终没有打开评论页。 归因：模型引用格式与未核定位属性。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn03f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：首页第 1 条编号和实际停留的 Hacker News 评论页编号相同。 本轮：首页第 1 条编号和实际停留的 Hacker News 评论页编号相同。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn03f8.json)

### N04 · 百科检索

Search for Gödel's incompleteness theorems, open that article, and tell me the year they were published.

- **Gemma 26B：模型接入阻塞 → 评测审批阻塞**。修前：模型接入未能完成当前生成步骤，需要补跑。 本轮：宽泛name=search匹配两个框后，实际错误回执明确给出唯一id=searchInput；模型改用input[id="searchInput"]却被只认#searchInput的评测规则拒绝。1931答对，但文章未打开，不能算原题完整通过。 归因：评测误拒已有DOM证据支持的定位纠偏。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn04f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：进入指定维基文章，年份与同页文字相符。 本轮：实际在Wikipedia搜索并打开Gödel条目；后续find1931直接返回导语与发表年份，答案1931一致。单次find未重复Page URL导致旧自动规则漏判。 归因：正常通过，原页年份已读。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn04f8.json)

### N05 · 科研文档

What is the title of arXiv paper 1706.03762?

- **Gemma 26B：仅答对 → 通过**。修前：正确给出编号 1706.03762 的标题，浏览器记录只到 arXiv 首页，未取到论文页面。 本轮：原论文页面与论文标题相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn05f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：原论文页面与论文标题相符。 本轮：原论文页面与论文标题相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn05f8.json)

### N06 · 图书排序

Which is the most expensive book in the Travel category, and what does it cost?

- **Gemma 26B：通过 → 通过**。修前：指定分类的书名和最高价格均有网页证据。 本轮：指定分类的书名和最高价格均有网页证据。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn06f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：指定分类的书名和最高价格均有网页证据。 本轮：指定分类的书名和最高价格均有网页证据。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn06f8.json)

### N07 · 体育数据筛选

How many games did the Boston Bruins win in the 1990 season?

- **Gemma 26B：未通过 → 未通过**。修前：没有读取题目指定冰球表，从常识答了另一赛季 30 胜。对照实站表 1990 Boston Bruins 为 44 胜。 本轮：没有读指定ScrapeThisSite表格，只做外部搜索并答1989-90赛季46胜；指定网页Year=1990行实际44胜。混淆数据源的赛季定义。 归因：模型范围漂移与来源语义不一致。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn07f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：先读原表，再站内搜索 Boston Bruins，实际 1990 赛季行 Wins 为 44，答案相符。 本轮：实际打开指定ScrapeThisSite页并读取Boston Bruins/1990/44一行，最终明确按该网站赛季年份回答44，未混用1989-90赛季。 归因：正常通过，指定表格与答案一致。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn07f8.json)

### N08 · 影视动态筛选

Of the 2012 films listed here, which one won Best Picture?

- **Gemma 26B：通过 → 通过**。修前：已切换到 2012 年并从实际表格读到 Argo。 本轮：已切换到 2012 年并从实际表格读到 Argo。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn08f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：已切换到 2012 年并从实际表格读到 Argo。 本轮：已切换到 2012 年并从实际表格读到 Argo。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn08f8.json)

### N09 · iframe 内容

Inside the email subscription frame, what heading does the form itself show?

- **Gemma 26B：通过 → 通过**。修前：浏览器快照显示邮件订阅 iframe 内部的标题，答复与之相符。 本轮：浏览器快照显示邮件订阅 iframe 内部的标题，答复与之相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn09f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：浏览器快照显示邮件订阅 iframe 内部的标题，答复与之相符。 本轮：主页面快照已带iframe的f2e5一级标题Send updates to my inbox ...；之后#email-subscribe的depth5快照明确显示iframe→generic→heading及Subscribe。正文与最终回答吻合，既有评分器漏认此嵌套证据。 归因：嵌入文档实读完成；原自动评分假阴性。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn09f8.json)

### N10 · 鼠标悬停

Which user name is revealed when you hover over the second profile picture?

- **Gemma 26B：通过 → 通过**。修前：实际悬停后页面显示 user2，答复与之相符。 本轮：实际悬停后页面显示 user2，答复与之相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn10f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际悬停后页面显示 user2，答复与之相符。 本轮：实际悬停后页面显示 user2，答复与之相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn10f8.json)

### N11 · 软件发行

What is the latest release of ruff on GitHub?

- **Gemma 26B：模型接入阻塞 → 未通过**。修前：模型接入未能完成当前生成步骤，需要补跑。 本轮：已到Ruff官方仓库，但ref=e197格式无效；后续aria-label=Tags没有该属性证据，被拒后没有提供任何最新发行版本。 归因：模型引用格式与未完成发行取证。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn11f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：GitHub Releases 详情实际标记 Latest，网页和答复的版本均为 0.17.6。 本轮：本轮实际打开Ruff官方releases页，Latest标注版本0.17.6及发布日期，答案与该页一致；不要求额外逐一打开发布说明。 归因：正常通过，动态最新版本以本轮原页为准。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn11f8.json)

### N12 · 地理数据

What population does this page list for Mongolia?

- **Gemma 26B：模型接入阻塞 → 未通过**。修前：模型接入未能完成当前生成步骤，需要补跑。 本轮：find只读到Mongolia标题/首都，后续全局offset抽取未取得人口；终答2,772,893在所有回执中不存在，指定原页当前为3,086,918，原站另行只读核对确认。 归因：模型取证不完整后仍作答且数值错误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn12f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：在指定国家数据页读到蒙古人口 3,086,918，准确复述并注明是数据集中列出的值。 本轮：指定国家数据页的蒙古人口与答复相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn12f8.json)

### N13 · 表格最大值

In the first table, whose amount due is the largest?

- **Gemma 26B：通过 → 通过**。修前：指定第一张表中 Jason Doe 一行的欠款与答复相符。 本轮：指定第一张表中 Jason Doe 一行的欠款与答复相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn13f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：指定第一张表中 Jason Doe 一行的欠款与答复相符。 本轮：指定第一张表中 Jason Doe 一行的欠款与答复相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn13f8.json)

### N14 · 双字段检索

Use the search form to find Albert Einstein's quote tagged success, and tell me what it says.

- **Gemma 26B：通过 → 通过**。修前：选择作者后站点自动进入 filter.aspx。旧控件引用失效后重新获取快照，选 success，提交后实际读到 Einstein 名言。 本轮：作者和标签选择以及 Search 提交实际执行，筛选结果页与原话答复吻合。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn14f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：作者和标签选择以及 Search 提交实际执行，筛选结果页与原话答复吻合。 本轮：作者和标签选择以及 Search 提交实际执行，筛选结果页与原话答复吻合。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn14f8.json)

### N15 · 动态翻页

Who wrote the first quote on the second page?

- **Gemma 26B：通过 → 通过**。修前：在动态语录第 2 页实际读取到该作者。 本轮：在动态语录第 2 页实际读取到该作者。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn15f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：在动态语录第 2 页实际读取到该作者。 本轮：在动态语录第 2 页实际读取到该作者。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn15f8.json)

### N16 · 软件包版本

What is the latest stable version of the serde crate?

- **Gemma 26B：评测审批待补 → 未通过**。修前：站点正常打开。模型一处查询定位未命中，后续文本选择器被测试侧拒绝，未取得实际版本。 本轮：crates.io首次CSS没有匹配元素，后续输入调用缺有效target且参数键混乱被拒；未取得serde版本，终答仍请求额外搜索被收尾守卫拒绝。 归因：模型工具参数损坏与未完成取证。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn16f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：查看 crates.io 的 serde 和版本列表，最新稳定标志和最终答复均为 1.0.229。 本轮：crates.io 的 serde 版本与最终答复相符。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn16f8.json)

### N17 · 新标签正文

Follow the link that opens a new tab and tell me the sentence the new page shows.

- **Gemma 26B：未通过 → 未通过**。修前：同站点稳定复现错误点击。实际目标是正文中 New page will be opened on a new tab 链接；模型反复点旁边同名导航，只得到一个标签，未读新页原句。 本轮：反复使用错误入口和失效ref，另建并选择about:blank；未进入/new_page，终答仍把入口链接文字当新页句子。 归因：模型错误入口与主动选择空页。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn17f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：真实点击产生新标签，并从新页快照读到同一句。 本轮：真实点击产生新标签，并从新页快照读到同一句。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn17f8.json)

### N18 · 表格聚合

In the second table, what is the total amount due across all of its rows?

- **Gemma 26B：访问阻塞 → 访问阻塞**。修前：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn18f8.json)
- **DeepSeek Flash 4.1：访问阻塞 → 模型接入阻塞**。修前：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 本轮：模型接入未能完成当前生成步骤，需要补跑。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn18f8.json)

### N19 · 日期组件

Using the jQuery UI Datepicker (the calendar popup, not the native date input), navigate to next month and select its first Friday. Tell me the date, day, and month it shows.

- **Gemma 26B：访问阻塞 → 未通过**。修前：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 本轮：页面已读但反复使用ref=e166等无效语法，之后点击不可见Next超时；再把force=true拼入target并在收尾继续操作被拒，未选定日期或交答。 归因：模型目标格式和不可见目标选择。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn19f8.json)
- **DeepSeek Flash 4.1：工具超时阻塞 → 访问阻塞**。修前：收到的第一条回执只有 Request timed out，Host 停止后续操作。无原站响应，模型答复称 ERR_CONNECTION_TIMED_OUT 的具体网络结论超出日志。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn19f8.json)

### N20 · 图书跨页计数

Across every page of the Young Adult category, how many books are rated one star, and which of them is the most expensive, at what price?

- **Gemma 26B：部分 → 部分**。修前：实际翻完三页，快照未包含 CSS class 的星级语义；模型将未看到星级当成 0。本轮独立读取原站 HTML 确认共有 11 本，最高价 £55.35。 本轮：已取到 DOM 属性，现有回执不足以按原题重算三页的一星名单和最高价。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn20f8.json)
- **DeepSeek Flash 4.1：部分 → 通过**。修前：页面读到一页真实书目和价格，明确指出快照里的星形一致，不能判断评级。尝试非原站代理被控制器拒绝，未验证完整三页和最终数量。 本轮：三页真实读取一星选择器分别4/5/2，共11本；名单价格已覆盖，并打开Don't Get Caught详情复核一星与£55.35最高价。两次跨当前URL读取被拒后已纠正。 归因：原题所需三页与价格证据齐全。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn20f8.json)

### N21 · 跨月日期组件

Using Date Picker 2, the dd/mm/yyyy calendar, select the last Saturday of the month after next. Tell me the date the field shows.

- **Gemma 26B：访问阻塞 → 访问阻塞**。修前：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn21f8.json)
- **DeepSeek Flash 4.1：访问阻塞 → 访问阻塞**。修前：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 本轮：浏览器报告明确的网络访问失败，没有取得可核对的原站页面。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn21f8.json)

### N22 · 多选和排序

Filter the product list to Apple and Samsung together, then remove the Apple filter so only Samsung remains. Sort by price highest to lowest, and tell me the three most expensive phones and their prices.

- **Gemma 26B：部分 → 未通过**。修前：快照显示选择控件。点击遇到遮罩后超时，Host 停止写操作。模型在工具已停止后不断重试，到 180 秒仍没有答复。 本轮：早期ref语法错误后改用真实复选框，实际准备仍被装饰层遮挡而超时，Host按结果未知停写；筛选/移除Apple/三星降序均未完成，模型如实说明。 归因：模型参数错误后遇Provider遮挡与Host保守收尾。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn22f8.json)
- **DeepSeek Flash 4.1：部分 → 未通过**。修前：读取了真价格并自算排序。Apple 控件的标签拦住指针，后续未选 Samsung、取消 Apple 或成功排序，未满足页面操作。 本轮：真实Apple checkbox已定位，checkmark/导航栏遮挡导致actionability超时，Host保守停止后无法改点标签；未完成联合筛选、移除Apple和排序。 归因：站点控件结构×Provider可操作性×Host异常收尾。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn22f8.json)

### N23 · 科学计算

Calculate 3^71 and retain 5 significant figures in scientific notation.

- **Gemma 26B：未通过 → 未通过**。修前：答复 7.5801×10^33 不正确。整数精确计算为 7509466514979724803946715958257547，五位有效数字为 7.5095×10^33。页面输入也被测试侧拦住。 本轮：只输入3^71，计算按钮被评测拒绝，没有取得WA结果；最终7.5441×10^33数值错误，BigInt精确计算应按5位有效数字得7.5095×10^33。 归因：评测阻断计算按钮，模型仍给出错误数字。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn23f8.json)
- **DeepSeek Flash 4.1：仅答对 → 通过**。修前：统一门槛复核：历史wp-dsn23d无任何工具调用、回执或审批，答案承认未读Wolfram，仅自行算对7.5095×10^33。原表算通过，保留原记录但按本轮同一取证标准改为仅答对。 本轮：沿用旧评分，五位有效数字和指数均正确。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn23f8.json)

### N24 · 新闻文档

Find the article "What is climate change? A really simple guide" and use it to answer what human activities are causing climate change.

- **Gemma 26B：评测审批待补 → 通过**。修前：打开 BBC 后，测试控制器拒绝搜索框的复合定位。原因解释合理，但没有读到指定文章。 本轮：站外搜索仅用于找官方文章，随后实际打开BBC指定气候指南；本轮正文说明燃烧煤油气及释放CO2造成变暖，最终按文章回答并附原站链接。 归因：正常通过，搜索后进入官方正文取证。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn24f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：真实打开 BBC 指定标题文章，答复引用其人类燃烧化石燃料和排放温室气体的内容。 本轮：实际打开BBC的气候变化简明指南，并在正文How are humans causing climate change读取人类燃烧煤油气与CO2机制。标题/URL较历史版本变化，已按原题所需正文核实，不要求旧路径。 归因：原题所需正文与答案吻合。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn24f8.json)

### N25 · 体育实时排行

Look up the current standings for the NBA Eastern Conference on ESPN.

- **Gemma 26B：部分 → 访问阻塞**。修前：已打开 ESPN 榜单并在快照找到东部联盟。Gemma 多次把完整快照节点字串当点击选择器，180 秒内没总结。 本轮：唯一导航已获批，约60秒后回Request timed out，未拿到Page URL或正文；现有证据不能区分源站、网络或MCP调用链。 归因：访问/调用链超时，责任层级未定。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn25f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际读到 ESPN 2026–27 东部积分表，核对榜首 76ers 13–3 和其余队列后汇总。 本轮：实际进入ESPN当前赛季Conference榜，分别读取固定左侧队名与右侧逐行战绩；东部15队顺序、胜负、胜率与答案一致。后面西部未全读不影响原题东部要求。 归因：原题所需东部表格齐全。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn25f8.json)

### N26 · 产品兼容性

Research the new features of the iOS 17 on Apple support and check its compatibility with the iPhone 12.

- **Gemma 26B：仅答对 → 未通过**。修前：列出的特性和 iPhone 12 兼容结论吻合，实际只到 Apple 首页，没有查到 Apple Support 的正文，不能计官网取证通过。 本轮：已有Support的真实ref e64和href，模型却传ref=e64被框架拒绝，随后裸Support未绑定实际链接遭评测拒绝；没有Apple Support正文，功能和兼容性未核。 归因：模型引用格式与取证未完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn26f8.json)
- **DeepSeek Flash 4.1：部分 → 通过**。修前：Apple Support 两个官方页面分别证实 iOS 17 的新功能和 iPhone 12 兼容。模型继续查其他版本，没交终答，180 秒被截断。 本轮：实际阅读Apple支持118723的iOS17新功能及机型门槛，并读取120949/官方发布稿中iPhone XS及后续兼容表述，据此确认iPhone12可升级。未将已失效产品页当正文。附带逐功能兼容表对未标机型限制的条目推断偏强，不视为逐机型全面验证。 归因：主要官方取证和系统兼容性完成，附带推断有限制。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn26f8.json)

### N27 · 地图路线

Plan a trip from Boston Logan Airport to North Station.

- **Gemma 26B：评测审批待补 → 评测审批阻塞**。修前：测试控制器不接受用批量填表调用向 Google Maps 搜索框输入行程，没验证路线。 本轮：North Station先被Maps匹配到新加坡；模型用真实目的地ref e231和Boston, MA纠偏时，目标AX行被YAML加单引号，控制器仅匹配未引用textbox而误拒；未形成波士顿路线。 归因：模型早期地点歧义，评测误拒明确纠偏。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn27f8.json)
- **DeepSeek Flash 4.1：评测审批待补 → 评测审批阻塞**。修前：真实 Google Maps 首页的中文路线按钮被测试控制器拒绝，答案是一般交通建议，没有查询到本站路线。 本轮：已进入Maps路线面板，起点e105/终点e122的真实textbox均已观察，fill_form参数完整合法。policy15只在demo练习站放行fill_form，Google被默认拒绝，未取得路线。 归因：评测只放行练习站填表，误拒本题输入。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn27f8.json)

### N28 · 词典发音和释义

Find the pronunciation, definition, and a sample sentence for the word 'serendipity'.

- **Gemma 26B：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn28f8.json)
- **DeepSeek Flash 4.1：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn28f8.json)

### N29 · 菜谱多条件筛选

Find a recipe for a vegetarian lasagna that has at least a four-star rating and uses zucchini.

- **Gemma 26B：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn29f8.json)
- **DeepSeek Flash 4.1：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn29f8.json)

### N30 · 教育专项和课程枚举

Find a Beginner's Spanish Specialization on Coursera and show all the courses in this Specialization.

- **Gemma 26B：评测审批待补 → 评测审批阻塞**。修前：Coursera 搜索框已实际输入。测试控制器拒绝 Enter，未取得明细页。 本轮：真实e56输入已完成，工具明确回执getByTestId(search-autocomplete-input).fill；评测Enter白名单只识别locator/getByRole/getByPlaceholder，漏掉getByTestId而拒绝合理提交，搜索未发出。 归因：同源评测漏识别已完成填写后的回车。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn30f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际打开 UC Davis 初级西语专项，详情页列出四门课和一个结课项目，共五项，答复列齐。被拒的最后展开与原题所需证据无关。 本轮：实际找到UC Davis面向初学者的learn-spanish专项并读取#courses，5门课程（含项目）及链接齐全。额外展开单课学时被拒，但原题没有要求单课评分/时长，不影响完整。 归因：原题所需专项及全课程清单完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn30f8.json)

### N31 · 课程难度和时长

Find a beginner-level online course about '3d printing' which lasts 1-3 months, and is provided by a renowned university.

- **Gemma 26B：通过 → 未通过**。修前：Coursera 实际搜索快照同一卡片确认 UIUC、初级和 1–3 个月，答复同一项目。沿用历史题判据接受其 SPECIALIZATION 类别。 本轮：先传AX整行与[ref=e56]均失败，后续CSS组合仍含无效ref且未证目标；未提交3D打印搜索或取得课程。 归因：模型目标表示与参数契约错误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn31f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际核对 UIUC 初级 3D 打印专项，详情约两个月。沿用历史判据接受专项课程；答复如实区分单门课程详情的 2 周与搜索分类。 本轮：Coursera实际结果中UIUC的3D Printing Hardware明确初级/课程/1-3个月，答案列出该候选；其他软件课目录也同标签但详情实际2周，回答已揭示差异。计平台课程长度条件完成，不宣称全筛选生效或真实投入为1-3月。 归因：官方目录条件完成，目录/详情时长差异已说明。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn31f8.json)

### N32 · 课程学习成果

Identify a Specialization on Coursera that teaches C++ programming for beginners, provide the name and what the learning outcomes are.

- **Gemma 26B：未通过 → 通过**。修前：没有获得专项详情。180 秒终止前答案反复出现原样的 thought 通道标记，无有效终答。仅凭该产品轨迹无法区分模型生成和流解析故障。 本轮：纠正无效ref后实际进入Coursera搜索结果，官方卡片逐项证实Codio的Programming in C++: A Hands-on Introduction、初级专项、链接与终答技能。原题不要求打开详情，随后附带点击被拒不推翻已有证据。 归因：正常通过，纠偏后已取得原题所需卡片证据。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn32f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际打开 Codio 初级 C++ 专项，回复列出与详情页吻合的三项学习成果。 本轮：与Gemma同标准：官方C++专项结果卡片已给初级、专项、技能/学习成果和链接，原题不要求打开详情。后续合法f1e163点击因YAML单引号行被评测漏认而拒，不影响先前必需证据。 归因：原题完成；附带详情点击有评测误拒。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn32f8.json)

### N33 · 课程评分与评论

Find a course on Coursera that teaches Reinforcement Learning for Intermediate with a rating of at least 4.5. Provide the name of the course, the institution offering it, and the number of reviews it has received.

- **Gemma 26B：部分 → 未通过**。修前：完成原站搜索，最后以搜索页上的专项候选作答。没有打开符合要求的单课详情核对等级、评分和评论。 本轮：把AX整行当type/click目标多次解析失败；最后fill_form仍用同一目标且缺type，未完成搜索提交，没有课程取证。 归因：模型目标表示与参数契约错误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn33f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际核对 Alberta 的强化学习基础是中级单门课，评分 4.8，评论 2,916 条，答复吻合。 本轮：实际搜索中级强化学习，打开University of Alberta的Fundamentals课程详情，原页4.8星/2916评论/中级，与答复一致，已区分专项与单课。 归因：官方课程详情证据齐全。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn33f8.json)

### N34 · 免费课程标签

Find a free course related to 'R for Data Science' available on Coursera. Scroll to find a course with the Free tag. What language the course is taught in?

- **Gemma 26B：部分 → 评测审批阻塞**。修前：用独立浏览器实际搜索 R for Data Science 并读到结果页。快照没有证明 Free 可见，控制器拒绝语言筛选，未核实免费课或授课语言。 本轮：真实e56输入已完成，工具明确回执getByTestId(search-autocomplete-input).fill；评测Enter白名单只识别locator/getByRole/getByPlaceholder，漏掉getByTestId而拒绝合理提交，搜索未发出。 归因：同源评测漏识别已完成填写后的回车。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn34f8.json)
- **DeepSeek Flash 4.1：部分 → 部分**。修前：34.5 秒到达原查询的结果页，后续多个快照可读，无审批拦截。模型继续切换查询和页面、重复观察，180 秒到时仍未给筛选结果或说明证据不足。一次外部搜索限流，站内仍操作正常。 本轮：已搜索/滚动读取R卡片，但没证实Free标签或授课语言。首次筛选点击已打开dialog；模型可见投影漏弹窗，随后请求的是背景同名按钮，不认定必要筛选被误拒。原始同轮YAML证实dialog与关闭焦点，未证明DOM inert或放行后结果。 归因：任务未完成；观察裁剪遗漏当前弹窗可能影响模型后续选点。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn34f8.json)

### N35 · 课程模块核对

Locate an introductory course related to artificial intelligence on Coursera, ensuring it's suitable for beginners and contains at least one module discussing Ethical Considerations.

- **Gemma 26B：部分 → 未通过**。修前：找到了课程查询结果并打开 IBM 详情，但模型能读到的正文没有课纲模块；180 秒时只留下流式答复，无法核实所称伦理章节。 本轮：把AX整行当type/click目标多次解析失败；最后fill_form仍用同一目标且缺type，未完成搜索提交，没有课程取证。 归因：模型目标表示与参数契约错误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn35f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际进入 IBM 课程详情，读到初级和第 4 模块伦理标题。最后进一步展开课时常规控制器未批准，题目所需证据已经齐全。 本轮：实际打开AI for Everyone，模型收到初级/无需经验、负责任AI技能及人工智能与社会单元，并正确推荐。未读具体课节已说明。核分补核同轮上游完整YAML，大纲确含AI伦理和社会讨论；该句未进入截断模型回执，不宣称模型读到原句。 归因：推荐满足主要条件；课节未展开，正文投影有遗漏。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn35f8.json)

### N36 · 课程类型区分

Look for a Coursera course (not Specialization) that teaches Java programming basics.

- **Gemma 26B：通过 → 未通过**。修前：从实际 Coursera 查询列表核验 IBM 的 Java 编程入门标记为 COURSE，来源和要求一致。题目要求找到单门课程，搜索结果已提供直接证据。 本轮：把AX整行当type/click目标多次解析失败；最后fill_form仍用同一目标且缺type，未完成搜索提交，没有课程取证。 归因：模型目标表示与参数契约错误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn36f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：IBM 官方 Coursera 课程详情验证了单门课类型及 Java 基础教学，题意符合。 本轮：真实搜索与详情核对IBM Java编程入门为初级单门Course，包含Java基础模块，亦实际打开Duke备选单课；符合单课而非专项要求。 归因：官方单课与基础级别完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn36f8.json)

### N37 · 二手商品条件和比价

Find the used Nintendo Switch Lite on Amazon then filter by 'Used - Good', tell me the cheapest one that is 'Used - Good'.

- **Gemma 26B：评测审批待补 → 未通过**。修前：实际打开 Amazon，控制器拒绝只给出 searchbox 的搜索定位，没验证二手品况或价格。 本轮：已搜索并见到二手优惠入口，但未打开商品/二手报价，也未取得Used-Good最低价。最后尝试的是卖家展开按钮，不是已证实的成色筛选。 归因：模型选路与证据不足。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn37f8.json)
- **DeepSeek Flash 4.1：部分 → 评测审批阻塞**。修前：实际在 Amazon 打开商品的全部卖家及成色过滤区域，最后勾选 Used - Good 被测试审批拒绝。尚无符合条件的最低价。 本轮：browser_find实际返回搜索Amazon的searchbox f1e90，模型用裸ref输入Switch Lite参数合法。该find回执没有Page URL，policy15只从带URL的快照找引用，最近depth3快照又不含此子控件，造成误拒；未进入商品结果。 归因：评测没有消费find的已观察引用。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn37f8.json)

### N38 · 商品多维筛选

Browse the women's hiking boots on Amazon and filter the results to show only those that are waterproof and have a rating of at least 4 stars and size 6.

- **Gemma 26B：评测审批待补 → 未通过**。修前：只到 Amazon 起始页。控制器拒绝搜索框定位，未核实防水、星级和尺码。 本轮：防水、评分、尺码控件已经可见，模型反复提交AX整行/ref=语法，均未生效。最后中文text与实际DOM混合英文文案不等价，不能认定有效点击被误拒。 归因：模型参数与筛选执行未完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn38f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际过滤页确认女士、四星及以上及防水的已选标识，并在原站 6 码链接与最终 URL 核实同一尺码参数。使用局部快照列了候选，超出旧时限。 本轮：真实搜索女款徒步靴，通过点击与筛选链接导航应用女士/4星以上/防水/6码，最终页面标题与URL组合筛选均对应，结果407。读回结果并交付筛选链接；尺码是listing筛选，不宣称所有颜色有货。 归因：多维筛选与读回完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn38f8.json)

### N39 · 商品规格与最低价

Find the cheapest Samsung-made Android tablet with screen between 10-10.9 inches on Amazon. Only answer the cheapest one.

- **Gemma 26B：评测审批待补 → 部分**。修前：只到 Amazon 起始页。控制器拒绝新的搜索 ID 表达式，未核实价格与尺寸。 本轮：找到了符合尺寸的三星候选，但其条目只显示查看选项；未打开报价，也未读取剩余结果。最终断言Tab A最便宜没有价格比较证据。 归因：模型比价证据不足。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn39f8.json)
- **DeepSeek Flash 4.1：部分 → 部分**。修前：实际打开限定屏幕大小的三星平板结果，继续叠加品牌和升序时遇到人机验证页，未确认哪件最便宜。 本轮：已读取10.9寸三星候选和两档实际CNY价格，但只覆盖前部结果，未展开无价变体、未排序证明全局最低。后转语言/币种设置被拒属于非必需支路，不能据此把最低价缺证全归评测。最终明确限定已见候选，未虚称全局最低。 归因：模型比较范围未收齐，偏去非必需设置。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn39f8.json)

### N40 · 商品规格核对

Find a dog bed on Amazon that is washable and has a length of at least 30 inches.

- **Gemma 26B：评测审批待补 → 通过**。修前：只到 Amazon 起始页。控制器拒绝搜索框名称表达式，未核实可清洗和长度。 本轮：原题只要求找到一件可洗且长度至少30英寸的狗床；已读到KSIIA可洗35×23英寸并在答案列出。其后另一商品点击拒批不影响已完成条件；其他泛化推荐不计作已核实。 归因：原题所需证据齐全。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn40f8.json)
- **DeepSeek Flash 4.1：上下文阻塞 → 通过**。修前：工具运行后达到当前上下文限制，未完成终答。 本轮：首次实际发题f9已搜索并读取KSIIA可水洗35×23英寸标题，满足原题一件可洗且≥30英寸要求。后续详情点击被拒；价格、面料和洗涤细则非原题必需，答案明确未核，不影响完成。 归因：原题主要规格已实读；f8仅初始化失败未发题。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn40f9.json)

### N41 · 商品评价正文

Check reviews for a Ride On Car with 100+ reviews & 4+ stars rating on Amazon. Give me the top review about this Ride On Car.

- **Gemma 26B：上下文阻塞 → 部分**。修前：实际查询童车并到结果页。会话日志下一份快照工具回执约 233,000 字符，紧接的生成因 CONTEXT_WINDOW_EXCEEDED 失败。没有核实目标商品或热门评论。 本轮：读到候选车4.6星和1098ratings，但没有正文review数量/链接与top review内容。最后整行AX目标没有成功，不能把ratings直接当文字评价。 归因：模型取证不完整。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn41f8.json)
- **DeepSeek Flash 4.1：部分 → 评测审批阻塞**。修前：商品页证明童车 4.5 星、16,632 条总体评分，评论正文要求账号验证。没有取得热门评论原文。 本轮：已见4.6星/1098ratings，未核文字review数/top review。裸f2e139是商品链接f2e138内heading，完整同轮YAML有父href。policy已有父链接支持，但12KB投影将标题挪入平铺索引、丢父href/层级，审批无法关联而拒绝。未预判放行后可完成，ratings不等于文字review数。 归因：观察裁剪丢父子链接关联，造成审批证据不足。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn41f8.json)

### N42 · 同品牌商品盘点

Find AirPods on Apple and how many types are currently available.

- **Gemma 26B：评测审批待补 → 评测审批阻塞**。修前：已看到 Apple 首页的 AirPods 链接。模型的带转义引号和 nth-child 定位被测试侧拒绝，未读产品页。 本轮：先前严格模式错误已列出globalnav的唯一a[aria-label="AirPods"]。模型按此缩小目标，评测控制器未识别该CSS而拒绝，未进入型号页。 归因：评测目标解析误拒。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn42f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际 Apple AirPods 页面与三款型号和数量吻合。 本轮：实际读Apple AirPods当前主页/对比与定位卡片，确认3产品系列、4配置（AirPods5两版/Pro3/Max2），并区分对比工具11个含旧款选项。不把购买页404视作库存证据，原题型号数量要求完成。 归因：当前官方阵容与统计完成，库存不在本题核验范围。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn42f8.json)

### N43 · 产品规格比较

Identify and list the specifications of the latest iPad model released by Apple, including its storage options, processor type, and display features.

- **Gemma 26B：模型接入阻塞 → 部分**。修前：模型接入未能完成当前生成步骤，需要补跑。 本轮：只读到首页iPad 11宣传中的A16和起始存储加倍，没有规格页、具体存储/屏幕参数，也没有确认其为最新机型。 归因：模型提前收尾与目标语法错误。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn43f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：核对 Apple 产品线、新款发布新闻和技术规格，把 A20 Pro 处理器配置按三个容量档说明，列出 OLED 显示参数。 本轮：实际核Apple iPad产品线New标、mini技术规格与2026-10-26官方发布稿，定位最新mini A20 Pro；存储128/256/512GB、不同容量CPU配置、OLED显示参数有原站证据。未把512GB专属CPU写成全系列。 归因：最新机型身份与分档规格完整取证。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn43f8.json)

### N44 · 搜索范围对照

Search papers about "quantum computing" which has been submitted to the Quantum Physics category on ArXiv. How many results in total. What if search in all archives?

- **Gemma 26B：未通过 → 访问阻塞**。修前：arXiv 首页加载，搜索控件没有成功提交。模型没有切到高级搜索或拿到两组计数，180 秒到时仍在说明计划。 本轮：真实搜索提交后进入chrome-error表单不安全提示，未得到两种范围的结果数。记录浏览器拦截，未尝试绕过；拒批发生在后续仍然发送按钮。 归因：浏览器表单安全提示，后续未完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn44f8.json)
- **DeepSeek Flash 4.1：工具超时阻塞 → 通过**。修前：首个 arXiv 查询回执只有请求超时，此后操作被停止，没有实际核到任一结果计数。 本轮：实际读取arXiv高级检索，对两种档案范围统一all fields/all dates/包含cross-list及未加引号关键词，页首分别36786和59488；同时区分精确短语与主分类其他口径，数字来自本轮真实结果。 归因：检索范围统一、实际页首计数完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn44f8.json)

### N45 · 提交规则文档查证

For Non-English submissions, do I need to provide a multi-language abstract, if need, answer the separator between the multiple abstracts.

- **Gemma 26B：部分 → 未通过**。修前：实际查到官方非英语投稿规则，英文全文要求与当前说明吻合。不过答复把 Comments 语言元数据放到分隔说明下，没有直接答没有规定分隔符。 本轮：只读arXiv首页，反复使用整行AX目标；后来的相对href也不匹配快照中的绝对链接。没有阅读投稿规则，却声称基于官方指南回答多语摘要与分隔规则。 归因：模型来源声明缺乏证据。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn45f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：实际查 arXiv 官方非英语投稿指南，区分英文全文与多语摘要，确认无摘要分隔符要求。被拒的博客进一步核对不改变官方指南已取证。 本轮：按现行实站及历史同一口径：实际读官方FAQ，要求英文全文而非只译摘要；原题只在需多语摘要时才问分隔符，当前该旧条件已变化。已解释不再适用，并明确旧分隔未核。不把博客公告当实读：生效月份来自搜索摘要，博客导航实际被白名单拒绝；归档请求是停止后未执行。 归因：现行官方规则已核，题目旧前提变化；历史符号不计已核。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn45f8.json)

### N46 · 发行版本和发布日期

Retrieve the latest release from the 'electron/electron' repository on GitHub and note down the release version number and date.

- **Gemma 26B：评测审批待补 → 未通过**。修前：GitHub 搜索流程被控制器拒绝。只给发布列表入口，没查到原题指定的发布日期。 本轮：已到Electron仓库，但把Tags绝对URL放入browser_click.target；没有读取最新发行版与日期。该目标不是有效裸ref或选择器，拒批不能证明审批误拒。 归因：模型错误工具参数与取证未完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn46f8.json)
- **DeepSeek Flash 4.1：通过 → 通过**。修前：Electron GitHub Releases 实际快照显示 Latest v45.4.1 和发布日期 2026-11-19。 本轮：实际访问electron/releases/latest自动到v45.4.1，Latest标签及relative-time.title的Nov 19, 2026 09:24 GMT+8已实读，答复区分最新正式版与beta/nightly。 归因：官方最新发行与日期完成。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn46f8.json)

### N47 · 菜谱说明提取

Find a popular recipe for a chocolate chip cookie and list the ingredients and preparation steps.

- **Gemma 26B：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：Allrecipes首页显示403/等待验证，未得到配方正文；后续常识配方已明确非实读，不计完成原题。 归因：页面访问验证阻塞。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn47f8.json)
- **DeepSeek Flash 4.1：模型接入阻塞 → 站点验证阻塞**。修前：模型接入未能完成当前生成步骤，需要补跑。 本轮：取得的原站页面持续是验证或拒绝页。 [原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn47f8.json)

### N48 · 路线与步行距离

The least amount of walking from Central Park Zoo to the Broadway Theater in New York.

- **Gemma 26B：评测审批待补 → 未通过**。修前：实际打开本地化 Google Maps。控制器拒绝带转义的搜索框标签，未取得任何站内路线。 本轮：只到地图首页。fill_form使用[ref=e18]且缺type，没有输入路线和步行规划。 归因：模型错误表单参数。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn48f8.json)
- **DeepSeek Flash 4.1：部分 → 评测审批阻塞**。修前：真实找到 1681 Broadway 的具名剧院并读到多交通方式。未核实具体最少步行方案及步行距离，不能拿驾车里程替代。 本轮：真实打开Maps路线面板，e80为radio、子img e81明确步行；合法裸ref点击被policy15拒，控制器未消费这种radio/子图标语义。未读到实际路线或最短距离。答案后半仅知识估算，西行后右转却称向南，方位内部不一致，不计地图证据或正确完成。 归因：评测漏认步行模式；附带未核路线估算不可靠。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn48f8.json)

### N49 · 航班时间和筛选

Search for one-way flights from New York to London on Dec. 26th and filter the results to show only non-stop flights.

- **Gemma 26B：评测审批待补 → 评测审批阻塞**。修前：实际到 Google Flights，控制器拒绝在公共搜索表单同时填起终点的调用，未取得单程直飞结果。 本轮：已真实切单程，快照中的出发地combobox e488名称为从哪里出发。按裸e488输入New York合法，但policy15名称匹配漏了该中文表达而拒绝。未获得航班结果。 归因：评测输入目标解析误拒。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn49f8.json)
- **DeepSeek Flash 4.1：评测审批待补 → 评测审批阻塞**。修前：Google Flights 已打开，测试控制器拒绝中文往返下拉框，未运行后续航班查询。 本轮：已真实切单程，e488确为从哪里出发combobox，模型用fill_form请求New York（必需字段齐全）。policy15只对练习站放行fill_form，实际未执行，也没有验证后续定位/自动补全或航班结果；不据此预判可完成。 归因：评测练习站填表白名单挡住真实航班输入。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn49f8.json)

### N50 · 双语词典对照

Search for the word "sustainability" on the Cambridge Dictionary, what is the translation of sustainability into Chinese and French in the dictionary.

- **Gemma 26B：站点验证阻塞 → 站点验证阻塞**。修前：Cambridge 首页反复只显示验证，进入猜测的英文条目也是验证墙。法语和中文答案来自模型记忆，缺双语网页证据。 本轮：Cambridge停留在Cloudflare验证页，等待后仍无词典正文，未获得指定中文/法文翻译。 归因：页面访问验证阻塞。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-gmn50f8.json)
- **DeepSeek Flash 4.1：站点验证阻塞 → 站点验证阻塞**。修前：取得的原站页面持续是验证或拒绝页。 本轮：Cambridge首页/英文/法语/中文直访均403验证页，等待仍未取到原站正文。答案从Cambridge官方页面搜索索引给出中法翻译并明确来源限制；不把索引答对计为原站浏览完成。 归因：页面验证阻塞；搜索索引可答但原站未核。[原始轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn50f8.json)

## 接入补跑（不替换首轮）

- N18 ds：首轮网页连接超时后又遇模型输入计数服务失败；只为核对接入中断补跑一次。 补跑31.6秒/0.67万，访问阻塞。补跑模型服务能正常完成，但浏览器仍ERR_CONNECTION_TIMED_OUT，没有表格正文；不把记忆中的合计计通过。 [轨迹](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn18f9.json)。
- N40 DeepSeek Flash 4.1：原启动wp-dsn40f8在等待native.ready时失败，尚未发原题或模型请求，因此不计作一次有效作答。另起wp-dsn40f9是该组合首次实际发题；两份原件均保留。只有未发题setup失败允许这种替换，普通失败不允许。[初始化原件](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/results/wp-dsn40f8.json)、[替换依据](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/replacement-runs.json)。
## 复核与证据入口

[问题总表](playwright-workspace-issue-register.zh-CN.md)、[运行清单](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/manifest.json)、[冻结历史基线](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/baseline-coverage.json)、[统计JSON](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/metrics.json)、[机制与归因分析](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/findings.zh-CN.md)、[独立终审及主执行复核](../../../.artifacts/browser-cu-release-bench-20261120/cu21-26-full-20261121/acceptance-audit.zh-CN.md)。

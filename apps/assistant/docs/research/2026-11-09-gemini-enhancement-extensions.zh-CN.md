# Gemini 增强扩展调研

检索日期：2026-11-09。目的：从真实存在、使用量较多的增强扩展识别聊天产品的缺口，特别是整段会话复制/导出。未安装扩展、未登录第三方服务、未向扩展交付会话；功能是开发者说明，不能当作本机验收。

## 已核对的候选

| 扩展 | 商店快照 | 主要增强 | 对我们有价值的点 |
| --- | --- | --- | --- |
| [Voyager](https://chromewebstore.google.com/detail/voyager/iifacdnjakkhjjiengaffnegbndgingi) | 100,000 用户；4.8/5，约 1,500 评价；2.3.1，2026-11-01 更新 | 文件夹、消息时间轴、收藏、提示词库、导出、阅读宽度、引用 | 长会话快速定位、收藏关键结论、完整导出与完整性说明 |
| [AI Exporter](https://chromewebstore.google.com/detail/ai-exporter-save-chatgpt/kagjkiiecagemklhmhkabbalfpbianbe) | 100,000 用户；4.8/5，约 1,900 评价 | 多站点导出；全部或勾选消息；Markdown/PDF/Word/JSON；图片、代码、表格、出处 | 让调研结论方便交付，保留来源和格式，允许排除无关轮次 |
| [Superpower for Gemini](https://chromewebstore.google.com/detail/superpower-for-gemini-fol/ahmdidjajeicoopcdpablhecokaepofl) | 10,000 用户；4.4/5，133 评价；1.6.2 | 文件夹、导出、书签、消息队列、回收站、快捷操作、提示词库 | 书签和删除恢复；消息队列涉及提交/停止语义，不能仅加按钮 |
| [Toolbox for Gemini](https://chromewebstore.google.com/detail/toolbox-for-gemini-folder/cbdpdhfnjbkjphmminnkfbeekodlphlp?hl=en) | 6,000 用户；4.3/5，81 评价；1.4.2 | 文件夹、导出、置顶消息、图片汇总、提示词库、批量整理、右键发送 | 对话内图片汇总和置顶，比堆更多顶层菜单有用 |
| [LLM Chat Exporter](https://chromewebstore.google.com/detail/llm-chat-exporter/aiienkcfiaklilljllikmckfopepglkd) | 1,000 用户；5.0/5，4 评价 | Markdown/ZIP、附件与图片 | 附件打包而非只输出图片占位；评价样本很小 |

用户量不等于质量或安全审计，评价与版本会变化。以上只用于筛选值得实测和阅读的对象，没有据此认证“好用”。小量同名 exporter 很多，核对时必须绑定商店 ID。

## 网页与原生侧栏不能混淆

Voyager 的[官方商店说明](https://chromewebstore.google.com/detail/voyager/iifacdnjakkhjjiengaffnegbndgingi)明确面向桌面 AI 聊天网站；[所查源码 manifest](https://raw.githubusercontent.com/voyager-crew/voyager/main/manifest.json) 的默认内容脚本匹配 Gemini/AI Studio 网站。Toolbox 更明确只支持 `gemini.google.com`。其他导出器宣称的“侧栏”可能是导出器自己的界面，并非 Chrome 原生 Gemini。

结论：已确认这些扩展存在并声明支持网页版；尚未找到足够证据证明上述候选能直接读取或导出原生 Gemini in Chrome 侧栏。不能沿用 Gemini 自述“安装扩展即可”作为操作保证。若侧栏的同一历史对话可以在官方 Gemini 网页打开，可再在那个网页实测；这仍不是扩展直接支持原生侧栏。

## 最值得借鉴的细节

Voyager 的[官方导出指南](https://voyager.nagi.fun/en/guide/export.html)说明：导出长对话会读取完整内容、默认全选并允许取消；不能确认开头与结尾时提示可能不完整；切换会话停止导出。它比“下载成功就算完整”更值得复用为验收标准。

我们的 DSH 正式日志是消息来源，应通过官方事件/查询能力导出用户对话，不靠滚动 DOM 抄屏，也不导出内部系统提示、授权材料或供应商诊断。复制、Markdown 导出和附件归档是不同交付：只复制已加载窗口不能叫完整会话；图片占位不等于图片已保存。

优先建议（尚未作为本轮实现授权）：

1. 对话菜单内“复制完整对话”，清楚区分谁说了什么，保留 Markdown 与来源链接。
2. Markdown 导出；有图片时明确附件处理方式，不生成失效 blob 链接。
3. 轻量会话内导航与关键回答收藏，不在窄侧栏堆一排常驻工具。
4. 日后再评估文件夹、批量管理、提示词库。使用量/限额显示必须来自真实服务，不能模仿猜测额度。

Voyager 当前主分支的 [LICENSE](https://raw.githubusercontent.com/voyager-crew/voyager/main/LICENSE) 是 GPL-3.0；旧 fork README 可能仍写 MIT，不能拿旧文案作为当前代码复用依据。本次仅借鉴产品思路，未拷贝其实现。

## 视频补充核验

Google 当前[官方 Chrome 帮助](https://support.google.com/chrome/answer/16283624?hl=en)列出对已播放媒体内容提问，以及“Media understanding”设置。因此用户给出的那一次只读选集、混用时长并编造步骤的表现，不能推出“Gemini 所有版本都不能理解视频”。我们仍按实际拿到的目录、字幕、帧与时间证据验收，不依据产品名称推断能力。

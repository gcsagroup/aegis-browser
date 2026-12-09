# 来源字母图标：实现与限定真实验收独审

结论：实际差分符合已审方案，未发现阻断问题；相关59项回归及 free-b-64 的来源图标真实显示可限定收口。没有取得图标的来源显示本地字母，不是补取网站官方logo。此结论不包括模型回答的营业供应或地址准确性，也不等于完整助手目标通过。

## 实际实现

已逐份比较 `.artifacts/notice-closeout-20261206/source-icons` 中三个 before 副本与当前源码：

- page-icon.ts 只增加可选来源URL，复用 normalizeBrowserLink，取规范化hostname并去www前缀。字母使用textContent；颜色仅由固定4个CSS类决定，无HTML/style注入或外部图像地址。
- 更新条件同时比较验证PNG及sourceHost，相同PNG但换来源仍创建当前图片。旧图片error保留firstChild身份门；当前error回到当前来源字母。没有URL的既有调用仍使用通用图标。
- turn-evidence.ts 的来源按钮、来源卡和缓存刷新均传相应URL；来源元数据、摘要/全文区别、链接打开所属聊天均未改。
- app.css 只增加16px圆角字母标识及4种固定配色；计算当前文字/底色对比度约6.49、5.57、5.35、5.10。此为源码色值计算，不冒充所有主题和显示设备的视觉审计。
- app缓存、Native、Host、DSH、权限和现有favicon验证器均不在本轮生产差分中。仍优先使用有界缓存PNG，没有为图标引入fetch、第三方服务或主动开页。

## 红绿和相关测试

- `source-icon-before.mjs` 使用真实built createTurnEvidence与JSDOM，对未打开news来源要求N字母。旧实现 red.log 为 undefined不等于N；同脚本修后green由根执行回收exit0，日志为空。独审复读了脚本、错误原件和对应实现，没有另行重建或调用模型。
- `regressions.log` 实际footer为59/59，0fail、0cancel、0skip；复读了favicon、client-ui-feedback及transcript相关叶。
- 新测试保留PNG外部URL/SVG/HTML/尺寸字节拒绝、旧图片迟到门；增加来源切换、同站稳定、无样式注入、真实缓存替换。
- 按钮文案精确迁到 `.source-label`，同时仍要求原aria-label和图标aria-hidden。未通过删除文案/计数断言让测试过关。
- 本审未重新构建；标准构建及各命令退出状态由根执行记录提供，源码审查与真实显示证据分别记账。

## free-b-64 真实效果

独审亲看整浏览器图9、10、15，并对照原report、source-dialog、正式JSONL与运行时identity：

- 三轮自然输入：“广州麦当劳现在有草莓奶昔吗？”、“那几家店的地址给我就行。”、最后17+25。
- 图9来源按钮显示M/F/B；图10真实来源对话框里mcdonalds.com.cn、finance.sina.com.cn、bjnews.com.cn等显示对应本地字母，仍标“搜索结果”。原aria-label为“查看来源，10项”，并未把字母写成真实站标或改变资料类型。
- 首轮正式工具为两次web_search和一次官方麦当劳页面scrape；这属于资料检索，不是favicon补取。后两轮无工具；最后实际回答42。
- 每轮Native当前页均为原GitHub requests仓库、实际tabs数量1；正式调用中无浏览器开页工具，没有为取得图标打开来源站点。源码进一步保证pageIcon只赋值验证data PNG或本地DOM字母。
- 正式JSONL三组turn/end均completed；有效主模型均为 deepseek-v4.1-flash:1017 / low。Native自然exit0，gtest1项且0fail/error；17份运行时前后哈希逐项一致，cleanup/凭据扫描为空，无cleanupCancellation。

原report的观察/待审状态保持原样，独立资格另存 `free-b-64/qualification-review.json`，不改写原件。

## 明确保留的范围

任意未打开网站的真实favicon下载/ICO解码未实现；没有新增远程请求。PNG错误及后续缓存替换主要由相关UI回归覆盖，本次真实侧栏没有故意破坏PNG。有限字母与颜色不是全局唯一站点身份，完整hostname/链接仍是实际来源。本轮没有证明奶昔实时库存、全部门店地址或模型每个事实都正确。

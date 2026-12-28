# 来源字母图标：改前独立审查

结论：方案合理，可按所述小范围实施。复用 pageIcon/updatePageIcon、只给来源调用提供URL、保留真实缓存PNG优先，比新建远程图标服务更符合当前收口目标。此签字是方案与源码审查，不是实现、构建或真实界面验收通过。

## 已核事实

- `app.ts` 的缓存仅从Native目录实际tab图标更新，有512项上限；`cachedPageFavicon` 查精确URL或相同origin，没有未打开站点的图标请求链。
- `faviconDataUrl` 只接受规范base64 PNG，限制8192字节、宽高均不超过32；不接受外部URL、SVG/HTML。新兜底不得改变这些限制。
- 来源卡片与来源按钮都经pageIcon；缓存变化会调用refreshIcons。普通共享页等也使用该组件，所以URL参数须保持可选，仅来源传入，不能扩大所有调用的显示行为。
- 现有图片error处理检查 `holder.firstChild === image`，能阻止旧图片迟到错误替换新图片；这条门必须保留。
- 本机Chromium的 `components/favicon_base/fallback_icon_style.h:14-17` 明确采用单字母圆角方形兜底，支持此显示方向，但不证明当前实现已满足边界或视觉质量。

## 实施边界

1. 从通过HTTP(S)、无凭据检查的URL取得规范化hostname。hostname用于字母和固定调色板的稳定选择，不加入HTML、CSS URL或任意style值；字母用textContent。新DOM状态只需保存规范化host/origin，不必复制带query/hash的完整URL。
2. 可移除标准 `www.` 前缀后取首字符，避免大量来源全变成W；不要引入品牌名单、域名后缀猜测、第三方依赖或模型路由规则。域名文字与链接仍是来源真实身份，有限字母/颜色组合不保证全局唯一。
3. 更新键须覆盖当前验证PNG和来源host身份。相同PNG、来源切换时也须更新当前回退归属；没有图片时换来源不能因空PNG未变而直接return。
4. 现图片error回退到本次来源字母；旧图片error必须仍无法覆盖新来源/新PNG。失败后保持当前已处理键，避免每次render重新创建同一坏PNG而形成解码循环。后续真正不同的有效缓存PNG仍能替换字母。
5. 字母样式限定16px来源图标，固定小调色板、可读文字对比和圆角；不改变点击区域、来源按钮计数、链接所有者或摘要事实标签。图标继续aria-hidden，来源名称/链接保留可访问文本。
6. 无有效host时保留通用图标。来源回退是域名缩写，不能描述为已取得该站官方logo；任意未打开网站的真实favicon补取明确未实现。

## 最小验证与旧断言迁移

- `favicon.test.ts`：无URL的既有调用仍通用图标；有效/无效URL回退；同站点稳定；图片失败；来源A→B且PNG相同/均空；旧error迟到；后续真实PNG替换；外部URL/SVG/HTML/超限PNG拒绝仍保留。
- `client-ui-feedback.test.ts`：来源卡和按钮均有相同来源回退；来源摘要标签、原evidence不变、同源缓存隔离和点击所属聊天不变；没有远程img src或新增fetch。
- 旧 `sourceButton.textContent === '来源'` 会把aria-hidden字母也计入而失败。应改为严格核 `.source-label` 仍为“来源”、aria-label仍为“查看来源，2项”、图标确实aria-hidden。不能泛删按钮文案或计数断言，也不应为躲断言把字母塞进HTML或外部图片。
- 固定颜色只允许既定值；测试不应假定所有不同域名必然得到不同颜色，有限调色板允许碰撞。
- 标准JS构建与相关UI回归后，再真实Aegis侧栏搜索并亲看按钮和来源卡，包括真实缓存与未缓存两类。原生协议未变，不重复编译Chromium。

## 审查范围

读取了当前计划、page-icon.ts、turn-evidence.ts、app.ts缓存、browser/favicon.ts、当前两份测试和上述固定Chromium参考；未改产品、未构建、未CU或调用模型。本阶段可做显示回退，不能将其写成“未打开站点的真实logo已补取”。

# 来源图标显示：本阶段结果

来源卡片与正文下方的来源按钮已使用同一套站点标识：优先显示浏览器已有的真实PNG图标，缺图或当前图片加载失败时显示hostname首字母和固定浅色底。普通共享页的旧调用保持原行为；没有新增网络请求、第三方图标服务、读取权限或Native协议。

原因已核对实际代码：缓存只来自Native已打开页面，按精确URL及同origin复用；未打开来源没有额外取图链，所以原实现必然显示通用灰地球。此阶段解决重复灰地球的显示问题，不宣称已经能取得任意未访问网站的官方logo。远程图标补取不为本次收口另起服务。

复用pageIcon/updatePageIcon，按当前有效PNG和验证后的hostname共同更新；标准www.前缀只作显示归一化。字母用textContent、颜色仅固定CSS类，host不进入HTML/style；旧图迟到error仍受DOM身份检查，不能覆盖新的来源或图标。现有搜索摘要/网页读取标签及点击所属聊天规则不变。

验证：

- 原built来源UI重现未打开站点没有标识，`source-icons/red.log`为undefined!==N；标准JS构建后同脚本退出0（green.log）。
- favicon、来源反馈与转录UI的59项回归全部通过：真实PNG优先、缺图、无效URL、来源变化、迟到error、缓存后续更新、来源按钮/卡片一致、原aria-label及摘要事实保留。未使用远程img src。
- 真实Aegis侧栏`free-b-64`，Ollama Flash低思考，3轮实际输入；通过已存在的固定UI入口打开和关闭来源对话框。3个正式completed、15张整浏览器截图、Native退出0/gtest1PASS、17运行文件前后相同、凭据扫描空、没有清理取消任务。根代理亲看9/10：正文来源按钮及未打开的麦当劳、新浪、新京报来源均有字母标识，原GitHub用户页面保持不动。

Chromium本机源码的`components/favicon_base/fallback_icon_style.h`也把字母圆角色块定义为缺图样式；这里只借鉴该显示惯例，没有引入其网络回退或照抄Native实现。独立方案及实施审查另存同日source-icon-fallback记录。整体目标、插话队列卡、小选区及最终固定版综合复测仍未在此算完成。

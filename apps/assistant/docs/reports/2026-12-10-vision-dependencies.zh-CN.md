# 干净 Windows 的视觉运行依赖

## 根因

.52 沙盒的权重和投影文件已经下载完成；新会话也失败。原始 llama-server 的 `--version` 立即退出，真实退出码为 0xC0000135。PE 依赖检查确认 MSVCP140.dll、VCRUNTIME140.dll、VCRUNTIME140_1.dll，沙盒及下载运行包均没有这三个文件。不是会话残留，也不能通过重新下载权重解决。

## 修复

Windows 试用包在自带 Node 旁携带三个未经修改的微软 x64 VC 文件。准备脚本从获许可的 Visual Studio Redist 目录读取，核对固定哈希和微软签名；不从 System32 复制，不安装系统组件。运行器的最小 PATH 增加该自带 Node 目录，仍不继承用户任意 PATH 或远程凭据。安装器缺少这些依赖时拒绝编译，避免再次漏带。

DLL 缺失退出单独分类为 DEPENDENCY_MISSING，跨图片准入边界传递可处理的提示，保留草稿和已下载模型。原有超时、取消、在途输入和物理清理约束不变。

微软说明：[非管理员用户可以使用应用私有部署](https://learn.microsoft.com/en-us/cpp/windows/choosing-a-deployment-method?view=msvc-170)、[VS2022 可分发文件](https://learn.microsoft.com/en-us/visualstudio/releases/2022/redistribution)。私有依赖须随应用更新维护，本修复不修改系统更新或 DLL 搜索策略。

## 已验证与尚缺

- 同一真实 Windows 沙盒、同一原始运行器：原环境立即失败；增加私有依赖后 `--version` 正常。
- 修补的真实 LocalVisionRuntime 配真实 DSH/llama/Qwen，使用沙盒已下载模型，在独立测试资料目录连续观察红色矩形和蓝色图形成功。正常启动预算未放宽，没有替换 .52 安装或用户权重。
- 前两次冷启动遇到现有 35 秒启动超时；诊断预算运行成功时实际启动约 13 秒，随后正常预算运行成功。没有据此修改产品超时；冷启动波动仍需最终侧栏补验，不能声称所有设备启动性能已解决。
- 依赖缺失的有符号/无符号退出码、普通退出、清理及显式重试有回归；相关运行服务和准入回归通过。实际图片测试不等于整个安装器/侧栏全链路验收。

原始证据位于 D:/AegisFresh158-20261210/sandbox-evidence/vision-version-r2.json、vision-version-fixed.json、vision-imports.json、vision-image-default.json；原工作区 .artifacts/new-user-config-20261210 保留测试日志和问题台账。

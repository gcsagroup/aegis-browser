# 导航后首次网页操作：有限模型

这里保存2026-11-29实际运行过的 TLA+ 模型和7个配置，字节与 `.artifacts/core-repair-20261129/formal-first-cu-b-v1/freeze-b-v1.json` 中的输入一致。模型与产品不是同一个执行程序；不能以此代替真实 Native、DSH 或模型验收。

范围是一个 SID/RID、一个原标签及两版文档、一次导航/批准/动作和一次外部扰动，检查：

- 尚未开始的操作不会因合法导航被误终结；持有导航暂态令牌时不进入操作。
- 验证原标签、共享/选中版本、文档证明和新读取授权后，才可首次批准并开始操作。
- 真正停止、撤销或既有终态不复活；只在精确的派发前取消证明下恢复原文档资格。
- 不用旧文档的观察引用操作新文档，不自动继承旧批准。

执行目录为本目录，使用项目已核验的 Java 与 TLC jar，临时目录须可写：

```text
java -Xmx512m -Djava.io.tmpdir=<独立可写临时目录> -cp <tla2tools.jar> tlc2.TLC -workers 1 -config safety-all.cfg BrowserFirstCuNavigation
```

| 配置 | 预期 | 本次结果 |
|---|---|---|
| safety-all | exit0，11条有限安全不变量 | 16968个不同状态，通过 |
| witness-new / witness-same | exit12，产生可达动作见证 | 各14态见证 |
| witness-prep | exit12，callback后精确取消，零导航派发仍能首次操作 | 9态见证 |
| witness-token | exit12，令牌期间实际CU尝试被拒 | 3态见证 |
| negative-old-end | exit12，打开原误终结故障开关 | 3态反例 |
| negative-stop | exit12，删除抽象合并的生命周期检查 | 12态反例 |

见证配置故意用反向不变量寻找一条存在的轨迹，exit12是预期，不是产品失败。Stop负控删除的是抽象合并门，不声称真实源码删除一行即可绕过所有冗余检查。

未覆盖真实权限实现、完整并发/引用计数、会话许可的合法复用、重试第二次导航、时间上界和 LLM 选择；成功可达也不证明所有运行必然成功。原始 SANY/TLC 日志、工具 SHA、run-03逐项结果及独审在上述 artifact 目录；run-01工具临时目录失败和run-02较弱取消见证保留，没有覆写。

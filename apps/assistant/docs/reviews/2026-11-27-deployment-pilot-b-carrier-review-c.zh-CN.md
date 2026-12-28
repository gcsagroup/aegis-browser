# 候选 b 离线载体核对 C（2026-11-27）

结论：候选 b 的载体身份、当前三处 carrier 源码、冻结关键运行时与 services-only 配置一致，未发现离线交付阻断。仅作载体核对，不代表新的真实双模型/Native或普通窗口验收。

- 独立复算 ZIP SHA256：e9ee508b09f129bf4c845d2d70e591a6e9e3f11c616f3517e4e07d0daffaf9f9；大小554,715,035字节。归档、暂存及新Temp解压目录的 manifest 同为 b655e95a2fc5b973d700eb52361e82ebd2fc912fbeb587a66b0ef6a5bb67a64c。中央目录31,774文件项=31,773载荷+manifest，名字/大小与清单完全对齐，无大小写碰撞、加密项或符号链接属性。没有混用前一版或rejected旧ZIP。
- phase freeze实际含220路径，SHA256为881a16d72f560b0e99892a4e972514a9a85f85817b5a6d583837266af99bb570，归档build-info和manifest均指向它。其生产delta仅http-transport.ts、server/transport.ts、stream-carrier.ts三处，当前源码均吻合；server为最终owner围栏版40921e30…ba68f61。冻结列出的11个runtime同时匹配当前构建和ZIP清单；直接解压核了23个关键成员的内容哈希（含三处编译模块、UI bundle、deployment seam/入口及配置）。其余217处当前源码没有重复全量哈希。
- 浏览器4,769文件与原runtime_deps白名单同集；清单中的9个Native关键制品匹配built receipt，receipt自身SHA与归档build-info一致。Node记录v24.22.3，其清单SHA与build-info一致。未重复读取大DLL或所有31k文件；没有把Native测试EXE当成包内普通浏览器。
- 归档模板只有services-only、Exa搜索及Firecrawl MCP，无公司seed/假bootstrap模型路由。启动器从自身目录计算依赖，新默认Profile为AegisPilot/20261127b。真实搬迁CheckOnly exit0，另读该独立测试Profile的生成服务配置，command/cwd/Chrome/Node PATH确已指向AP27b解压根；未读取任何私有凭据。
- 中央目录未发现Profile运行状态/credentials/session日志，亦无gguf/safetensors/onnx/pt/pth权重文件；这只是明确文件名/扩展名范围。既有全载荷UTF-8/UTF-16LE已知Key扫描findings=[]；本人仅核其实际脚本与回执，没有读取Key或复跑扫描，不能推广为未知秘密绝对不存在。

实际已读final-build exit0、final-tests正式43pass/0fail/0skip及exit0，完整解压校验脚本/日志/报告的31,773文件SHA通过、CheckOnly和Node权限回执；Node为中完整性且Temp/工作目录可写。已知Key扫描、解压校验的计数/字节/manifest身份互相一致。build-info及试用说明明确是内网候选并保留普通人工窗口、异机和多人并发边界，未把受控43项或CheckOnly写成真实模型/正文验收。

本轮没有启动模型、Native、GUI或服务；只读载体，写报告在包外。新的真实双Native结果应另按这个ZIP/manifest身份后核；复杂跨站、后台标签身份、原文件交付及完整公开正文读取也未因本次核对获得验收。详见机器摘要：.artifacts/http-stream-throughput-20261127/candidate-b-review-c.json。

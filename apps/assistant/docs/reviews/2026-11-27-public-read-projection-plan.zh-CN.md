# 公开读取结构与裁剪：实施前合同

2026-11-27。原双红问题和独立审查见stage-closeout及stage-closeout-plan-supplement。范围仅修正结构状态与正文裁剪的顺序、持久保真、未知分类，不放开URL/参数策略、不修改官方包或MCP原isError、不建状态库。

事实链：官方MCP result.value.content是执行期原文本块，result.content会合并文本并进入正式tool/result。实际Local样本structuredContent丢了blocked，不能只优先它。Host先在原文本块提取已有顶层文档状态；如果canonical投影仍能保真且小于输出上限就沿用，否则经官方accept.content写一个仍合法的同类JSON文本文档。旧日志只读，Host下一轮/Client/冷恢复共同解释持久投影。

分类：原isError优先failed；预算内完整JSON仅解释顶层blocked:true→failed，blocked:null或无效状态→unknown；JSON形状但无法完整解析→unknown，绝不递归解释markdown。未判定与失败分开；非空资料returned只表示工具返回数据，不证明全文或核实；无资料empty。已确认failed优先于unknown，truncated不单独决定成功/失败。

资源：最多检查64个原content块、累计1MiB UTF8文本；字符串length大于剩余字节预算时直接未判定，不复制/parse。TextEncoder只编码已被字符下界检查允许的字符串，编码临时内存有明确最多3MiB上界。1MiB/64是产品资源上限，不是上游限制或行业标准。public-read-parser-budget.json记录同Node24.22.3本机5次样本：常规文档<1ms，极端深数组52–94ms/约30MiB额外heap；不作为别的机器性能保证。

输出：仍沿用Firecrawl文本文档形状{markdown,truncated,blocked?}，known failed保留true，unknown用null，不新增Host magic outcome/schema或伪造blocked:false来宣称成功。blocked:null明确是产品文本投影扩展，不称官方原生字段。markdown只保留有限前缀；使用JSON.stringify，最终全部content文字包括转义、字段、URL和提示都必须≤120000 UTF8字节。不得按网站或题目特判。合法单文档可用其markdown，否则保留有界原文本前缀，不改写内容结论。

消费者：Host收据增加unknown及说明；Client独立记pageReadUnknown及净化host，不把未知变pageReadFailed，重新回答继承相应事实。正常回答不恢复用户要求删除的长解释段落。无来源失败的简短状态另有确认缺口，后续同一小阶段处理，不能说本次分类就已关闭全部UI。

最小验收：首/尾130KB blocked与正常对照；小型多块JSON合并；超过累计bytes/块数且不继续访问/解析；旧截破JSON；正文伪造内层字段；Unicode及大量转义最终字节界限；原isError/取消；Host正式结果、下一实际请求、Client、导出与冷重开一致。先跑红例，再实施；真实模型复测不得将受控peer当实际互联网抓取。

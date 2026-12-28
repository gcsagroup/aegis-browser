# 可选文档研究后端

这里组合官方 DocsGPT 1.1.0 的原生 API、worker、Postgres 和 Redis，固定镜像摘要；不修改上游包。主助手仍使用 DSH。研究后端只在可信安装配置启用，不由网页或模型指定地址。

复制此目录到独立部署目录，编辑 `models/example.yaml` 的实际模型 ID、端点及上下文窗口。在部署目录创建私有 `.env`，填写 `JWT_SECRET_KEY`、`INTERNAL_KEY`、`ENCRYPTION_SECRET_KEY`（分别生成随机32字节）、`POSTGRES_PASSWORD`（随机字母数字）、`RESEARCH_MODEL_ID` 和 `RESEARCH_MODEL_TOKEN`。后者在官方模型目录中必须非空：需要认证时填实际密钥；对于明确忽略 Authorization 的本机免认证网关，显式填写 `local-no-auth`。空值会使上游跳过此模型配置。不要提交此文件。`session_jwt` 在本机给各浏览器 Profile 签发独立属主，不是公开网站登录系统。

```powershell
docker compose --env-file .env -f compose.yaml up -d
```

只开放 `127.0.0.1:18103`，不公开数据库或 Redis。迁移完成后才启动 API/worker。worker 不启用 beat，默认外部工具、后台任务、自动续跑与监控关闭。研究模型必须在此后端声明 `attachments: []`，客户端会读取官方目录验证，以免上游因视觉能力自动加入公网图片抓取工具；这不改变浏览器 CU 的视觉模型能力。普通附件内部只读分析沿上游实现工作。

在现有的**可信公司模型配置**中增加（provider/model 对应 DSH 已有选择，backendModel 对应该后端目录）：

```json
{
  "documentResearch": {
    "baseURL": "http://127.0.0.1:18103",
    "timeoutMs": 600000,
    "models": [
      { "provider": "aegis-company", "model": "replace-with-model-id", "backendModel": "replace-with-model-id" }
    ]
  }
}
```

这是新增字段示意，不替换原配置其他内容。无配置时不开放工具；有材料且当前模型有映射时，模型自然选择普通读取或研究。每次研究独立子对话，属主令牌仅存于官方 DSH Profile 凭据库，不放在模型参数或会话日志。初始化整体最多10秒，研究默认10分钟，可由可信配置设为1至30分钟；用户可随时停止，旧结果不会进入下一轮。

后端会持久保存原件、解析产物和隐藏子对话。**删除 Aegis 本地附件不等于删除后端原件。** 目前不声明已有逐附件删除/TTL。销毁部署数据卷会删除所有属主资料，需要另行明确操作。官方取消只确认收到请求；握手前停止、断网或远端未确认时，后端是否停止可能未知。

DocsGPT 内部也会调用模型，其用量不包含在主助手的 DSH token 计数中，需要在后端或实际模型账单中另算。少量外层 token 不代表整个研究便宜；本轮实验用独立计量代理核对了实际请求，没有把这个测试代理作为产品组件。

普通文本、PDF文字、表格研究已经有独立实测；OCR 镜像下载受阻另列，不能把此默认配置当扫描件 OCR 已验收。模板使用官方预构筑镜像；本机集成实验目前使用同版本官方 PyPI 包，镜像部署要单独验证，不能互相冒充验收。

官方依据：[独立部署](https://github.com/arc53/DocsGPT/blob/f9381df8294dac9b6adcc1e39318fc44d1b5b3ae/deployment/docker-compose-standalone.yaml)、[原生 API](https://github.com/arc53/DocsGPT/blob/f9381df8294dac9b6adcc1e39318fc44d1b5b3ae/docs/content/API/agent-api.mdx)、[模型配置](https://github.com/arc53/DocsGPT/blob/f9381df8294dac9b6adcc1e39318fc44d1b5b3ae/docsgpt/core/model_registry.py)。

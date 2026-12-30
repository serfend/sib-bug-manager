# SibTrack 多实例事件

默认 SQLite（包括一体化 Web、Electron 本地模式）继续使用进程内 SSE，无需配置。不要用多进程共享 SQLite 做水平扩容。

[即时沟通](../operations/chat.md) 复用同一 SSE 连接的命名事件 `chat`，使用独立的已读位置和历史分页，不改变下述工作空间同步版本。

## 启用

1. 按 [PostgreSQL 说明](../operations/postgresql.md) 初始化或离线导入团队库。用服务管理器给独立 API 进程注入**同一库**的 `SIB_TEAM_POSTGRES_URL`，分别设置不同的 `PORT`，运行 `node release/backend/server.cjs`。每个实例除连接池外还需要一条支持会话级 `LISTEN` 的连接；不要用事务池代理这条连接。文件附件必须使用相同的共享存储，默认内置附件不需要。
2. Web 和 Electron 远程模式使用同一 API 入口，保留 Host、Origin、Cookie，关闭 SSE 缓冲和缓存，代理读超时建议至少 90 秒。无需粘性会话。不要把数据库地址配置在前端。
3. 验收时让两个已登录窗口分别连接不同实例，在同项目中新增缺陷、评论或上传附件。另一窗口应收到 `data: sync` 并拉取增量；撤销全部项目权限后旧连接收到 `data: expired` 并关闭。重连会立即收到一次刷新提示。

可选 Compose 示例：按 [部署说明](../operations/team-operations.md) 准备独立发布产物、镜像和初始化密钥。将已配置的 PostgreSQL URL 单独放入仅 API 用户可读的 `src/deploy/secrets/team-postgres-url` 文件，不提交。以下命令在 `src/deploy/` 下使用，**仅用于已准备好的 PostgreSQL 团队库**；切换配置不会迁移 SQLite 数据。

```sh
docker compose -f compose.yaml -f compose.events.yaml config --quiet
docker compose -f compose.yaml -f compose.events.yaml up -d --no-build --pull never --wait
```

## 可靠性与替换

- 业务事务同时提交版本和变更索引。提交成功后才发 `sibtrack_changes` 通知，载荷只有随机实例标识。通道由数据库隔离。接收端不转发通知，按已提交版本去重、批量复查会话与项目权限。目录变更或日志缺口唤醒全部有效会话，业务数据由[同步接口](workspace-sync.md)重新鉴权读取。
- 监听断开时退避重连，订阅成功后立即核对版本；即使未检测到断开，也每 5 秒核对一次。网络或数据库不可用时须等连接恢复。每 20 秒检查自然到期的会话。关闭服务会结束 SSE、停止轮询和重连、等待在途发布，再释放数据库。
- 在嵌入式调用 `startService` 时可给 PostgreSQL 团队传入 `teamEventTransport`，实现 `publish(origin)` 和 `listen(onMessage, onDisconnect)`。后者订阅就绪时返回取消函数（可异步）；中断时释放连接并调用 `onDisconnect()`。按库和工作空间隔离订阅，消息只传回 `origin`。版本、权限和补偿仍使用同一数据库。

## 验证

`node --test src/tests/workspace/workspace-events.test.mjs` 使用模拟传输注入故障。按 PostgreSQL 说明设置 `SIB_TEST_PG_BIN` 后执行 `npm run test:postgres`，在临时集群测试真实断连、漏报、双服务 SSE、跨实例游标和异库隔离；未设置时跳过真实数据库用例。

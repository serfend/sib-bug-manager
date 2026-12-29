# 独立团队 API 使用 PostgreSQL

独立 API 入口（`npm run start:backend`、`node release/backend/server.cjs`）和[含网页的服务端发布包](../../README.md#打包发布)（`node server.cjs`）读取
`SIB_TEAM_POSTGRES_URL`。不设置时默认使用 SQLite：团队库实际路径为 `SIB_DB` 加 `.team`。
设置后 `/team/api` 只读写指定 PostgreSQL；空值、无效配置、
驱动或连接失败、版本不兼容都不能切回 SQLite。启用 PostgreSQL 后不会再打开 SQLite 文件。
从源码运行的 `npm start`、`npm run dev` 与 Electron 本地服务仍用 SQLite；远程客户端只配置服务地址，不下发数据库凭据。

## 建库和启动

使用单独的空数据库和受限账号（首次建表须有建 schema 权限，后续升级须能修改所属表）。
Node.js 22.13+，建议使用 PostgreSQL 16。用服务管理器注入密钥，不写入前端、仓库或命令参数。
PowerShell 示例（占位值须替换，账号密码中的特殊字符做 URL 编码）：

```powershell
$env:SIB_TEAM_POSTGRES_URL = 'postgresql://USER:PASSWORD@HOST:5432/DB?sslmode=verify-full'
npm run postgres -- init
npm run start:backend
```

非本机默认验证 TLS 证书，本机回环地址默认无 TLS。仅支持可选参数 `sslmode=verify-full`、
`require`（均验证证书）或明确的 `disable`。不读取通用数据库 URL 选择后端。
启动时自动按顺序迁移专属 schema `sibtrack`，`init` 可提前执行。新团队沿用
`SIB_SETUP_KEY` 初始化保护；已有 SQLite 团队请先离线导入，**不要先注册**。
`npm run build:backend` 输出独立的 `server.cjs` 和运维用 `postgres.cjs`，均含驱动。
发布目录中用 `node postgres.cjs` 替代 `npm run postgres --`。

## 从 SQLite 切换

1. 停止所有写入者。备份并保留 SQLite 团队库、同名 WAL/SHM 和完整附件根目录；在隔离副本上操作。
   v0 JSON 库会在系统临时目录生成私有副本并升级，需要额外磁盘空间，v1 直接只读。
   如已有文件附件，先将 `SIB_ATTACHMENT_ROOT` 指向源附件根目录的绝对路径。
2. 配置上述 URL，目标必须为空；用**实际团队库路径**，不要传演示库。离线执行：
   ```powershell
   npm run postgres -- import 'D:\Backup\sib.sqlite.team'
   npm run postgres -- verify 'D:\Backup\sib.sqlite.team'
   ```
3. 两次结果均应成功且行数相同。导入在一个数据事务内写入、重置 ID 序列、按主键顺序逐行核对；
   包含成员与项目关系、登录凭据、邀请、已读、缺陷、历史、关注、标签和附件原始字节。
   失败会回滚数据，空表结构可能保留。重复导入非空目标会拒绝；`verify` 不建表、不写入。
   会话、Cookie 标识和旧游标不迁移。首次切换需要重新登录。上线产生新数据后不再与原库等同。
   系统邮箱和收件地址也不跨库导入，避免在新环境自动向原团队发信。请按[邮件提醒](mail.md)配置统一的
   `SIB_MAIL_KEY`、重新测试 SMTP，并通知成员重新验证收件邮箱。
4. 源 BLOB 和文件都以校验后的字节导入 PostgreSQL `bytea`，不共用旧文件引用。
   新上传默认也使用 `bytea`。可在启动时配置 `SIB_ATTACHMENT_ROOT` 启用独立 UUID 目录，
   多实例须挂载同一存储。数据库与文件应一起备份。若已有文件引用，缺失配置或目录会阻止启动。
   不对 PostgreSQL 运行 SQLite 文件迁移工具。极端中断可能遗留孤立文件，先与
   `sibtrack.attachments.key` 核对，不要直接清空目录。
5. 单实例启动，检查登录、项目范围、缺陷历史和附件下载后再开放写入。
   回退时先停服、另存当前 PG 数据和文件，取消 `SIB_TEAM_POSTGRES_URL`，
   将 `SIB_DB` 恢复为原 SQLite 基础路径并恢复匹配的 `.team` 和文件配置。没有双写或反向同步；
   回退不含切换后的新写入，有新数据时须先制定对账和补录方案。

## 验证与事件契约

```powershell
$env:SIB_TEST_PG_BIN = 'D:\Tools\postgresql\bin'
npm run test:postgres
```

使用非特权用户和带 `initdb`、`postgres`、`pg_ctl` 的工具目录。测试只创建新临时集群、
随机密码、回环空闲端口和临时文件，不接收已有库的 URL；不设目录时跳过真实数据库用例。
测试失败时如需排查，只检查此次测试生成的临时目录。

浏览器也可在独立网页和打包 API 上验证 PostgreSQL。先设置上述工具目录，在仓库根目录执行：

```powershell
npm run build
npm run build:backend
node src/tests/fixtures/postgres-browser.mjs --timeout=60000 workspace-experience.spec.ts
```

该入口创建独立临时集群，覆盖子进程的数据库连接，禁用外部通知和外部附件目录，结束时清理集群。
最后的文件名可换为多个场景，不传文件名则跑完整分离部署套件。输出在 `src/tests/.results/postgres`。
与常规分离部署共用端口，不要同时启动两套测试。

`openTeamPostgres` 提供 `eventTransport.version()`、`listen(onMessage,onDisconnect)`
（独立连接，返回异步取消函数）与 `publish(origin)`（仅在提交后调用，通道
`sibtrack_changes`，只传实例标识）。业务写入在同一事务维护版本和最近 1024 条变更索引；
游标和数据在同一读快照内解析。通知是提示，丢失后可核对版本。
事务还提供 `tx.afterCommit(fn)`；关闭时先停订阅，再等待 `store.close()` 释放连接。

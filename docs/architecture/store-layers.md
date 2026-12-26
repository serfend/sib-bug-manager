# SibTrack 工作空间与数据访问

SQLite 使用 `node:sqlite`，PostgreSQL 使用 `pg`。两者都使用参数化 SQL，业务层不依赖数据库驱动。SQLite 由 `openStore(filename)` 打开，新库没有成员和项目。PostgreSQL 由 `openTeamPostgres(url)` 打开，连接失败不会切换到 SQLite。

## 类型与事务边界

[共享类型](../../src/shared/workspace-types.ts)定义成员、项目、缺陷和变更请求。[仓储接口](../../src/api/workspace/repository.ts)定义工作空间读写和关系表行的类型。服务端用 TypeScript 严格检查带 `// @ts-check` 的核心模块，类型导入不参与运行，Node 和 Electron 直接加载 `.mjs`。新增模块请显式启用检查。请求内容和数据库返回值仍需在运行时校验。

- `readWorkspace` 接收 `WorkspaceReader` 和已读记录，按成员权限过滤项目、成员与缺陷。列表按缺陷 ID 降序；`listIssues(undefined)` 查询所有项目，`listIssues([])` 返回空列表。无成员的完整快照只供内部使用。
- `applyWorkspaceChange` 接收事务内的 `WorkspaceWriter`，校验身份、权限与修订号。任一目标失败，整批回滚。实际编辑才递增 `rev`；评论更新历史与时间，关注只更新关注列表。已读时间只向前更新。
- [SQLite](../../src/api/sqlite/sqlite-repository.mjs) 实现完整的 `WorkspaceRepository`。`createWorkspaceService` 用同步事务包装写入。事务回调内不要等待 Promise 或再次调用 `mutate`。账号和附件复用同一连接。
- [PostgreSQL](../../src/api/postgres/store.mjs) 在异步事务中复查会话，按 ID 顺序锁定目标行，把所需数据交给同步业务逻辑，最后写回变更。两端的增量写入只追加新历史，不以待写事件覆盖已保存的日志。

## 追加迁移

两套库独立编号，迁移数组下标 `i` 对应目标版本 `i + 1`。只在末尾追加，不能修改或重排已发布的步骤。迁移逻辑不要自行提交事务。

- [SQLite 缺陷表](../../src/api/sqlite/issue-migration.mjs)：追加同步函数。打开库时在同一个写事务内逐步升级 `PRAGMA user_version`；任何一步失败，表、数据和版本号一同回滚。离线导入 PostgreSQL 时只升级临时副本。
- [PostgreSQL](../../src/api/postgres/schema.mjs)：在迁移数组末尾追加 SQL。在事务级咨询锁下检查 `sibtrack.migrations`，拒绝跳号和未知版本。只读校验要求版本已是最新。

## 验证

在项目根目录用 Node.js 22.13+ 运行。后端构建会先运行类型检查。

```sh
npm run typecheck:backend
node --test src/tests/workspace/workspace-service.test.mjs
node --test src/tests/storage/*.test.mjs
node --test src/tests/postgres/workspace-parity.test.mjs
```

最后一项需要按 [PostgreSQL 测试说明](../operations/postgresql.md#验证与事件契约) 设置 `SIB_TEST_PG_BIN`，否则跳过。测试使用内存 SQLite 和临时 PostgreSQL 集群，固定时间后对比同一组操作产生的完整快照、权限和回滚结果。

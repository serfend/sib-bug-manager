# 缺陷存储与旧库升级

Web 和 Electron 本地服务仍使用 `openStore`，无需运行单独的迁移命令。每个 SQLite 文件独立升级。数据库路径基名由 `SIB_DB` 指定（独立 API 默认 `.data/sib.sqlite`，桌面本地服务默认使用本地目录下的 `sib.sqlite`），SQLite 团队库为同路径加 `.team`。只连接远程服务的客户端不迁库。

## 操作与恢复

1. 先停止访问这些文件的所有服务和桌面端。把两个库（如存在）以及同名的 `-wal`、`-shm` 文件成套复制到受限的独立备份目录。若另用外部附件存储，同步备份附件目录。预留新表、索引、归档和 WAL 空间。
2. 只启动一个新版实例。新库直接建 v1；旧库的 `PRAGMA user_version=0` 且 `issues(id,data)` 时，在一个 `BEGIN IMMEDIATE` 事务内将原表改名为 `issues_legacy_v0`，建表、导入、核对四表行数，再按 ID 回读完整对象做深比较。成功才写版本 1。以后不重放归档；不支持的版本会拒绝打开。
3. 迁移异常会回滚该文件的表结构、数据及版本。按错误中的 ID 在副本上检查源 JSON 和字段类型，修复后重试。工作区缺少成员或项目记录、旧表被自定义外键引用时会拒绝自动升级；先恢复完整工作区或单独评估自定义表。不要手改版本号或让旧程序访问 v1。归档保留原文、包含敏感内容且不会跟进后续写入，不能替代备份。
4. 需回退时，停掉所有实例，另存整套当前库及边车文件，在空目录恢复同一备份时点的全套文件，核对路径后用匹配版本启动。不能混用新旧 WAL。回退会失去备份后的写入。

检查副本：`PRAGMA user_version;` 应返回 1，`PRAGMA foreign_key_check;` 应无结果。首次升级后、尚未新增缺陷时，`issues` 与 `issues_legacy_v0` 的 `count(*)` 相等；新库无归档。

## 映射与索引

| 旧对象 | v1 表及列 | 查询 |
| --- | --- | --- |
| 缺陷 | `issues`：原名 `id, project, title, description, owner, reporter, state, priority, module, version, environment, created, updated, rev` | `id` 主键；项目下按 ID、更新时间或创建时间降序，时间相同时按 ID 降序 |
| `history[]`，含评论 | `issue_history`：`user, time, action, text, assignedTo, fromState, toState` | 另建 `(time, issue_id)` 索引；还原时按位置，不按时间 |
| `followers[]`、`tags[]` | `issue_followers.member`、`issue_tags.tag` | 分别按 `(member, issue_id)`、`(tag, issue_id)` 反查 |

三张子表均以 `(issue_id, position)` 为主键，位置从 0 开始，保留重复值和顺序。时间是毫秒数，可含小数。未分配负责人是 0，不能转换成空值。缺陷和事件的 `extra` 只保存扩展属性、显式 null 和不能直接往返的文本；缺省可选字段不返回。附件仍按原 ID 关联，账号、工作区、已读状态不参与缺陷转换。

## Repository 契约

- `getIssue(id)` 返回独立完整对象或 `undefined`；`listIssues(projectIds?)` 按 ID 降序返回，省略范围表示全部，空数组表示无项目。主行与关联应来自同一个读快照。业务层仍校验项目权限。
- `saveIssue(issue)` 保存完整对象，不删除重建父行。编辑、评论和关注可选用成对的 `issueChanges.getIssue/saveIssue`，其中 `history` 初始化为空，只追加本次事件。不可单独实现其中一个，也不能把该视图返回给 API 或附件模块。
- PostgreSQL 适配需在同一写事务中分配唯一 ID、锁定目标、检查权限和 `rev`、分配历史位置、写所有关系；冲突返回 409 并回滚整批。只在实际编辑时递增 `rev`；评论和附件更新历史与时间，关注不更新时间。
- 跨库映射时，ID、序号、枚举和 `rev` 应无损返回 JS 安全整数；时间可用 `double precision` 保留小数毫秒。显式映射 `user` 和驼峰字段名，空列默认省略，再合并 `extra`。含 NUL 或孤立代理项的原文须从转义后的 `extra` 恢复，不能截断。此 SQLite 升级不做跨库搬运。

验证：在项目根目录运行 `node --test src/tests/storage/issue-relational.test.mjs src/tests/storage/store-contract.test.mjs src/tests/storage/store.test.mjs`，只使用内存库和自建临时库。

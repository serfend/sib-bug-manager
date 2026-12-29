# 用例库授权与检索

## 授权边界

保留一项目一库，以库号（所属项目 ID）和用例 ID 联合定位。管理员在「用例库 → 库权限」按人设置，不改变项目成员关系。管理员始终可维护；观察员最多只读，不能新授维护权。未配置的成员继续继承项目：可协作则可维护，观察员只读，无项目权则无库权。「继承项目」删除该人的覆盖项；「无库权限」即便有全工作区访问权也拒绝。显式授权独立于项目成员关系，移除项目成员不等于撤销独立授权。

| 本项目 | 本库 | 能做什么 |
| --- | --- | --- |
| 不可见 | 无 | 目录、数量、检索和版本均不可见 |
| 不可见 | 只读 / 维护 | 从已登录的其他项目切换到「共享库 #编号」，看模块和版本；维护者还能保存。没有源项目名称、计划、缺陷、执行统计或基线追溯 |
| 可见 | 无 | 仅按项目权限查看、执行既有计划快照。不可查新版本、规划、升级或编辑源库 |
| 可见 | 只读 | 可看库和本项目版本追溯，不能写库、规划或升级 |
| 可协作 | 维护 | 可维护和规划本项目库，仍校验计划修订号和所选版本 |

规划产生的快照属于项目。撤销库权不会回收已规划版本，也不阻止项目内执行、复制已有计划、基线冻结及从基线生成计划。这些操作不重新读取库。这里只支持已有可登录项目的团队账号，不新增纯库登录、跨项目规划、库改名、全文索引或独立角色体系。

## 接口与存储

- `POST /team/api/changes`：`{kind:"testLibrary", action:"access", project, member, access, rev}`。级别为 `inherit | none | read | maintain`，初始修订号 0，成功返回新的授权修订号；冲突返回 409。库内容版本、授权修订与计划修订分别计数。管理员可见完整 `project.libraryPolicy`，其他人仅能看到自己的有效覆盖 `project.libraryAccess`；无权者拿不到 `libraryRev`。
- 非项目共享仅在当前成员的 `libraryShares` 提供库号、有效权限和内容修订号，不扩充项目树或成员目录。授权变化经已有目录事件同步。显示中的历史和选择按库号、用户、权限隔离；检索响应绑定请求和授权快照，过期即丢弃。离线客户端无法即时回收已收到的信息；后续读取和写入均在服务端事务内重查会话及授权。
- `GET /team/api/test-library?project=…` 继续按页读取，含 `id` 时查看该库指定用例的历史。无权或不存在统一 403。原 `save`、`plan` 操作复用同一权限判定。共享库不展示源项目人员名单，外部维护页面只能选自己为维护人。
- `GET /team/api/test-library/search?q=…&current=…&page=1`：非空关键词最多 160 字，编号和标题不区分大小写，空格分词取交集。范围仅来自当前会话；`current` 只影响同分排序。SQL 先过滤可见库并按精确编号、精确标题、当前库等排序，再分页读取，返回 `{items, more}`，一页最多 30 项，只有 `project,id,code,title,version,updated`。不按已规划状态过滤，以免通过有无命中推断不可见项目的计划；已规划快照与源库最新版本为两类结果。
- 「全部」混合已同步内容与首批库摘要，`+` 表示还有库命中，「库用例」可独立翻页。空查询和仅搜索其他类型时不查库。方向键选择，回车按库号、用例 ID 重新鉴权打开版本。检索失败可重试，不影响本地结果。分页基于当前数据，跨请求新增或修改时顺序可能变化。
- SQLite 沿用项目 JSON，PostgreSQL 追加第 12 条迁移：可空 `projects."libraryPolicy"`，存储 `{rev, grants:{成员ID:级别}}`。旧数据无此字段，无需重写用例。迁移工具核验成员、级别和修订号，并对账。旧服务端不识别显式拒绝，**配置独立权限后不能与旧版后端混跑或直接降级**。

## 隔离验收

仅使用合成数据。先按仓库约定配置 `SIB_TEST_PG_BIN` 指向临时 PostgreSQL 二进制目录；不配置时 PG 测试会跳过。

```powershell
node --test src/tests/workspace/library-access.test.mjs src/tests/workspace/library-planning.test.mjs src/tests/postgres/library-access.test.mjs src/tests/postgres/library-storage.test.mjs src/tests/web/library-finder.test.mjs src/tests/web/finder.test.mjs
node --test --test-name-pattern='upgrading a pre-workflow PostgreSQL' src/tests/postgres/project-workflow.test.mjs
node node_modules/typescript/bin/tsc -p src/api --noEmit
node node_modules/typescript/bin/tsc -p src/web --noEmit
```

[独立浏览器场景](../../src/tests/browser/library-access.spec.ts)按[联合验收说明](sibtrack-collaboration.md)分别在一体服务和独立前后端运行。创建两个唯一项目、同编号未规划用例，按人授只读，模拟检索断连重试，360 像素宽下用键盘打开第二库；在历史和搜索仍打开时依次撤权。只修改新项目授权，不调整共享账号的角色和项目范围。

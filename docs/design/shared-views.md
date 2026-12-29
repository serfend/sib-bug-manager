# 共享视图与账号偏好

## 范围

- 缺陷列表、看板和计划内缺陷使用同一个视图菜单。本机视图继续使用原来的保存、重命名、更新和删除逻辑。旧版七列快照按现有规则补齐列配置，不自动上传。选择「同步到账号」保留本机原件。
- 有项目访问权的成员（含观察员）都能保存当前条件到账号、应用团队视图、复制到个人视图并独立修改。个人列表不对管理员或其他成员开放。只有项目管理员能发布、修订、重命名、删除团队视图，或设置、取消团队默认。
- 发布前展示搜索词、组合查询、筛选与布局摘要。**名称和查询文本对项目成员可见**，不宜放入敏感内容。只传定义，不传缺陷、附件、命中数量、选择集、页码等。应用时用接收者当前授权快照重新计算；“我负责的”等相对条件跟随当前账号，显式负责人、创建人仍是指定 ID。
- 进入空白缺陷管理页：个人默认优先，其次团队默认，最后内置视图。星标设为相应分组默认，再点取消；删除默认也会清空该分组的引用。想固定团队方案的个人版本，可复制后设为个人默认。菜单的「默认视图」只重置本次显示，不改持久设置。
- 首页图钉是账号偏好，不是项目默认。已有本机首页优先用于首屏，服务端返回后只在未交互时切换。项目链接、缺陷链接、显式导航、已有筛选、输入焦点和已打开弹窗优先于异步默认。手动刷新共享视图只更新菜单，不套用新条件。
- 每个项目、每个账号最多 50 个个人视图，每个项目最多 50 个团队视图。名称分组内不区分大小写且最多 32 字符；搜索词上限 512 字符，组合查询沿用 20 条、6000 字符与模板字段规则。上传时校验项目工作流、模板、计划、列和成员；原项目已移出的成员不能用于新上传的显式筛选，旧本机记录仍可使用。非法定义整份拒绝，不剔除个别条件后放宽范围。

## 接口与存储

入口 `/team/api/shared-views`，需会话 Cookie。客户端读写均带 `X-Sib-Actor`；POST 还必须提供同一数字 `actor`。身份由服务端重验会话决定，禁止传入存储层的 member，不能代表他人修改。SQLite 同步事务内重新读取账号；PostgreSQL 使用 teamWriter 共享目录锁重验，读使用一致快照。偏好不进入工作区快照、增量日志、通知或事件流。

| 请求 | 数据 |
| --- | --- |
| GET `?project=正整数` | 返回 `{actor,project,personal,team}`，分组为 `{rev,views:[{id,name,view}],defaultId}` |
| GET `?project=0` | 返回 `{actor,project:0,home:{rev,home}}`，首页为 `today` 或 `issues` |
| POST JSON | 公共字段 `actor,project,scope,rev,action`。项目 scope 为 `personal` 或 `team`，操作为 `create(name,view)`、`rename(id,name)`、`replace(id,view)`、`remove(id)`、`default(id或null)`。首页用 `project:0,scope:"home",action:"home",home:"today"或"issues"` |
| 响应 | 成功返回对应 GET 结构；400 非法内容，401/403 身份或授权失败，404 无此目标，409 版本冲突（`VIEWS_CHANGED`）或账号变化 |

SQLite 与 PostgreSQL 使用同名同编码表 `shared_views(project INTEGER, member INTEGER, rev INTEGER, payload TEXT)`，联合主键 `(project,member)`。缺行版本 0，首次写入版本 1。正项目 + 正成员存个人，正项目 + 成员 0 存团队，项目 0 + 正成员存首页；禁止两个 0。payload 为 JSON 文本，分别为 `{views,defaultId}` 和 `{home}`，版本只存在 rev 列。UUID 由服务端分配，默认只引用本分组中的一条记录。清空后保留版本，不复用初始版本。PostgreSQL 通过第 14 号迁移建表，离线导入时一并核验归属和默认项，见[联合验收说明](sibtrack-collaboration.md)。

## 冲突与降级

- 以整个分组为版本边界，修改同组不同视图也可能冲突。写入只接受读到的版本；冲突刷新列表但保留页面筛选，修改已有目标需重新确认，新增可校对后重试。应用中的快照不因远端刷新被重新定基。进入列表、重新加载或点击「刷新共享视图」获取跨端修改，不做实时推送。
- 旧服务或断网时仍可操作本机视图；不自动排队发布、删除或覆盖远端视图。请求超时可能已经落库，应先刷新列表。服务视图不持久缓存到本机。
- 首页兼容 `sibHome.<actor>`，旁路 `.sync` 保存版本和待同步标志，所有本机键沿用 API 来源隔离。旧图钉仅在服务端版本 0 时导入；离线修改先存本机，下次打开仅在版本匹配时重试，冲突采用服务器最新值并提示。禁用存储时依赖在线账号偏好。

## 验收

- `node --test src/tests/postgres/shared-views.test.mjs src/tests/web/views.test.mjs src/tests/web/workflow-views.test.mjs src/tests/web/defect-query.test.mjs`。不设 `SIB_TEST_PG_BIN` 时只跳过 PG 分支；设为临时集群工具目录后，两种数据库执行同一组 HTTP 用例，覆盖权限、并发、无效输入、默认、复制、撤权。
- `node node_modules/typescript/bin/tsc -p src/web --noEmit` 与 `-p src/api --noEmit`。
- 构建后通过既有 Playwright 配置运行 `shared-views.spec.ts`、`views.spec.ts`、`view-conflict.spec.ts`、`keyboard.spec.ts`、`workspace-experience.spec.ts`。新用例使用独立项目、独立观察员与隔离浏览器上下文，支持独立前后端。检查 360px 菜单、键盘退回、个人默认覆盖与恢复、跨账号首页隔离、延迟返回、旧服务回退和修订冲突。

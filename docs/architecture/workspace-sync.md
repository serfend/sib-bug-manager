# SibTrack 增量同步

Web 和 Electron 使用同一套客户端，不需要新建表或配置同步地址。按原方式启动前后端，打开同一空间的两个窗口，在一个窗口评论或关注，在另一个窗口查看更新。浏览器网络面板筛选 `sync` 可查看分页与后续增量。兼容旧的 `GET /api/workspace` 和 `GET /api/events`（`data: sync` / `expired`）。新客户端访问没有同步接口的旧后端时，收到 404 后回退到原快照接口。

## HTTP

- `GET /team/api/sync?limit=100`，使用原团队 Cookie。所有请求均重新鉴权，不从查询参数接受身份或权限。每页默认 100 条，最多 200 条。
- 首次或无效游标返回 `type: "reset"`，包含与快照一致的可见成员、项目、已读、身份和首批缺陷。按原样传回 `GET .../sync?cursor=<cursor>`。游标不可拼接或跨用户复用。
- 重新分页时，客户端将已展示的完整快照和正在加载的页分开保存。确认账号和可见项目集合都未变化时，保留原列表和草稿，角色变更立即生效。账号或项目范围变化、无法确认原范围时，立即清除旧快照。
- 当 `more` 为真时继续请求。后续 `page` 按 ID 降序追加，最后可能还有一份 `delta`，用于补齐翻页期间的写入。直到 `more` 不为真才把整批数据交给列表、统计、筛选和通知。中途再次收到 `reset` 必须丢弃之前的页。
- 平时用上次成功应用的游标请求。按 ID 替换或插入 `delta.issues`（含最新历史和关注者），合并 `seen`，有 `members`、`projects` 时替换相应目录。未出现的字段保持原状。空增量也要更新游标；401 清空数据。附件二进制仍由附件接口单独提供。
- SSE 只负责唤醒。客户端串行拉取，断流时每 5 秒轮询，连接正常时每 60 秒校准。HTTP 请求失败后 5 秒重试，窗口重新聚焦或网络恢复也会触发同步。游标只放在当前窗口内存，断网可继续，刷新页面会重新首载。若分页反复被重置，本窗口回退到原快照接口，避免无限请求。

## 提交后通知

`src/api/sync/workspace-sync.mjs` 的 `createWorkspaceSync(source)` 每个工作空间一个实例。先提交事务，再调用 `sync.record(change)`，最后广播 SSE。一次成功的批量事务只记录一次，回滚不记录。变更描述为 `{ issues: [id, ...] }`、`{ seen: memberId }` 或 `{ directory: true }`，可组合；`committedChange(input, result)` 处理普通写入。上传和删除附件都要记录对应缺陷 ID。不要按 `rev` 或毫秒时间推断是否变化。

默认内存日志保留最近 1024 次提交。进程重启、权限范围或账号变化、游标超期、积压超过 500 个不同缺陷时重置。没有可靠变更明细或上游检测到漏报时，调用 `sync.record()` 使旧游标失效，再唤醒客户端。多个实例不能只转发 SSE 而不更新各自日志。进程内游标不跨实例通用，分页请求应保持同一实例，或使用共享版本和共享变更源。

`await sync.read(actor, req.query, source)` 的第三个参数可传入绑定本次只读事务的适配器，省略时使用默认 source。需提供 `metadata(actor)`（仅可见目录和已读）、`page(actor, before, count)`（仅可见数据，ID 严格小于 before，0 表示首批，降序，含一条探测行）、`getIssue(id)`、`getSeen(member)`，均可异步。SQLite 只读适配在 `src/api/sqlite/sync-source.mjs`。

共享日志适配器在同一只读事务内提供 `head`（已提交版本）、`key`（该空间的游标签名密钥）和 `changesSince(sequence)`（按版本升序返回到 head 为止的 `{ change }` 行，每次提交一行）。协议检查行数是否连续，缺口触发重置。可提供 `getIssues(ids)` 批量读取权限内的缺陷，替代逐条 `getIssue`。

## 验证

`node --test src/tests/workspace/workspace-sync.test.mjs src/tests/workspace/workspace-sync-http.test.mjs` 使用内存库、独立临时目录和随机回环端口。输出同一时刻旧快照、单条评论增量及空增量的未压缩 JSON 字节数。浏览器用例为 `src/tests/browser/workspace-sync.browser.ts`，通过 `npm run test:split` 使用[分离部署配置](../../src/tests/playwright.split.config.ts)运行。

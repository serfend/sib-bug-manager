# SQLite 附件文件存储

默认仍把附件存入 SQLite。服务进程设置 **`SIB_ATTACHMENT_ROOT` 为私有目录的绝对路径**，重启后新上传的附件才写文件。`:memory:` 始终使用 BLOB。不要把目录放在项目、前端静态资源或公开共享目录内；只给服务账号读写权限。示例（PowerShell）：

```powershell
$env:SIB_DB = 'D:\SibData\sib.sqlite'
$env:SIB_ATTACHMENT_ROOT = 'D:\SibData\attachments'
npm run start:backend
```

合并运行的 Web 服务、Electron 独立运行时在启动前设置同一变量。连接已有服务时只配置实际持有数据库的后端，不向客户端下发路径。配置为相对路径或已有文件引用却缺少对应目录时，服务启动会失败，请检查挂载和权限。

每个库在 `attachment_storage` 中保存独立的随机目录标识。磁盘布局为 `根目录/<库 UUID>/<文件 UUID>.bin`；不同团队库即使附件 ID 相同也互不共用文件。`attachments` 保留名称、大小、类型等元数据；`attachment_files` 关联文件键与 SHA-256。纯文件记录的旧 `data NOT NULL` 列只存零字节占位。未迁移的 BLOB 可直接读取；启动服务不会自动搬迁或清理它们。

## 离线迁移

先停止所有写入者并完成下方备份。使用与服务同版本的源码和 Node.js（项目支持的 22.13+），设置上述两个环境变量。命令每次只处理**一个实际 SQLite 文件**，不会自动追加 `.team`。只处理已有库。

```powershell
$db = "$($env:SIB_DB).team"
node src/api/migrate-attachments.mjs copy $db
node src/api/migrate-attachments.mjs verify $db
```

- `copy` 逐条写入、刷盘、读回校验，再提交引用，**保留原 BLOB**。中断后可重跑；已有文件只校验，不重复写入。缺失单个文件且留存的 BLOB 长度、摘要都正确时，重跑可生成新文件。内容不符则报错，不覆盖损坏文件。
- `verify` 只读，检查文件、元数据、留存 BLOB 以及孤立文件。输出 JSON 中 `verified` 为通过校验的文件数，`retained` 为有原 BLOB 的记录数，`legacy` 为尚未转为文件的记录数，`orphans` 为无引用文件键。退出码 0 表示通过，2 表示仍有旧记录或孤立文件，1 表示失败。遇到失败先定位报错的附件 ID，勿继续清理。
- 核对数量、抽查下载并另做完整备份后，**可选**执行 `node src/api/migrate-attachments.mjs prune-blobs $db --confirm`。它再次校验全库，仅在所有附件都已有有效文件、原副本一致时，才在一个事务内清空旧 BLOB。不会自动缩小数据库文件。之后再运行 `verify`。跳过此命令可保留原副本。

## 故障与备份

- 上传写盘或保存历史失败会回滚，一并清理新文件；删除先提交数据库，再移除文件。进程中断或移除失败可能留下孤立文件。停服、备份后用 `verify` 核对，再按需运行 `node src/api/migrate-attachments.mjs clean-orphans $db --confirm`，仅删除本库目录内没有引用的托管普通文件。再次 `verify` 确认。不要在共用同一目录的数据库克隆上清理。
- 读取文件时核对长度和 SHA-256，文件丢失或损坏返回 503。保留异常文件供排查，移出库目录后可用 `copy` 从完好的原 BLOB 补回；没有原副本则从备份恢复。误撤配置后，旧 BLOB 和校验通过的保留副本仍可读，纯文件附件不能读取，带文件引用的记录不能删除。恢复配置再重启；撤配置不是回迁。
- **备份与恢复必须成套**：停止所有服务和桌面独立实例，在同一停写窗口备份所用 SQLite 库（含仍存在的 WAL 等旁文件）及整个附件根目录，保留目录结构和访问权限。仅支持内联附件的数据库快照工具不能替代它。还原到独立目录，配置新根目录，逐库运行 `verify`，核对后再开放服务。不要用旧版仅识别 BLOB 的程序打开文件库。
- SQLite 仍建议单服务持有，客户端通过 API 接入，不要跨主机共享 SQLite 文件。若多个实例使用同一元数据库，必须挂载**同一份具备一致读写语义的持久附件目录**，各实例的根目录配置要指向同一存储。独立副本、测试恢复库必须配独立根目录。

验证：`node --test src/tests/attachments/attachment-storage.test.mjs src/tests/attachments/attachments.test.mjs src/tests/workspace/team.test.mjs`。

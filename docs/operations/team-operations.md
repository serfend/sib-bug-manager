# SibTrack 团队集中部署与恢复

单机、单 API 实例、SQLite WAL、内置附件。沿用独立发布产物，Nginx 同源提供 Web 和 API；只发布 `127.0.0.1:18080`，不修改防火墙或系统服务。以下以 Linux、Docker Engine 28+（[回环端口注意事项](https://docs.docker.com/engine/network/port-publishing/)）、Compose v2.24+、Node 22.13+ 为例。使用本地磁盘，不把 WAL 库放在网络共享盘上。

## 默认 SSH 服务器（Windows）

在项目根目录运行 `.\scripts\deploy-ssh.ps1 --check` 可离线查看默认目标；运行 `.\scripts\deploy-ssh.ps1` 登录，或在命令后附加远程命令。登录不会自动发布或重启服务。

默认目标取自本机 `.data/deploy/ssh_config` 的 `Host default`（`HostName`、`User`、`Port`）。首次连接时请核对主机指纹，按提示登录。主机已在 `known_hosts` 中且账号、地址和端口都匹配时，脚本才使用当前 Windows 用户加密保存的密码。更新密码可在 PowerShell 中执行：

```powershell
$target = .\scripts\deploy-ssh.ps1 --check
Get-Credential -UserName $target -Message 'SibTrack SSH' | Export-Clixml .data/deploy/credential.xml
```

`.data/deploy/` 不提交、不上传到服务器。SSH 账号与下文的应用初始化密钥相互独立。

## 签名热更新部署

要使用「系统更新」，请单独使用 `compose.signed.yaml`，不要叠加静态 Web 容器。它沿用原来的 `sibtrack_data` 数据卷和回环端口，由完整服务端同时提供网页和 API。下文默认的独立 API + Nginx 模式不提供签名热更新。

用正式发布流程生成完整版本，部署工作区只需 `release/SibTrack-Server-<版本>/server.cjs`、同目录的 `dist/`（含 `version.json`）和 `src/deploy/` 中的部署文件。不要上传发布私钥、开发数据库或 Windows 运行时。在 `src/deploy/.env` 保留原密钥路径和项目名，设置 `COMPOSE_FILE=compose.signed.yaml`、`SIB_SERVER_VERSION=1.2.5`（替换为完整版本号）、唯一的 `SIB_RELEASE`。经过一层可信 HTTPS 入口时，设置 `SIB_SECURE_COOKIE=1` 和 [`SIB_TRUST_PROXY_HOPS=1`](#客户端-ip)。外层代理需将网页与 API 全部转发至同一个回环端口，并允许更新检查接口上传 16 MiB。

先执行下文的密钥初始化或升级备份步骤。切换模式前用旧配置停止旧服务，保留卷和旧镜像，切勿同时运行两个写实例。新配置下在 `src/deploy/` 执行：

```sh
docker compose config --quiet
docker compose build api
docker compose up -d --no-build --pull never --wait --wait-timeout 90
node scripts/check.mjs http://127.0.0.1:18080 --signed
```

已建队时检查加 `--initialized`。已应用的签名热更新包保存在卷内 `db/hot-updates/`，容器重建时重新验签。SQLite 快照不含热更新包和邮箱密钥，请另行保管。只接受版本更高、发布密钥相同且宿主和桌面指纹匹配的热更新包。业务 API 可以随网页切换，发布密钥须按服务端代码签名密钥保管。

新版 signed 镜像通过 `--start` 管理单个 SQLite 写实例。首次升级旧容器时重建镜像，此后可在「系统更新」确认[完整升级](../../README.md#完整升级)。只为 `/team/api/admin/updates/install` 放行最多 512 MiB 的请求。新版程序位于卷内 `db/server-updates/`，使用容器的 Linux Node.js 运行，不执行 Windows 程序。请限制数据卷访问，保留启动记录和数据库旁的备份。更新基础镜像、启动器和部署配置仍需重建镜像；同版或更高版本的镜像优先于卷内版本。

## 首次部署

在干净的构建工作区执行，保留锁文件。使用默认 `src/web/public/config.js`，不要配置 `VITE_API_HOST` 或改写 `apiHost`。不需要构建桌面安装包。

```sh
npm ci
npm run build:backend
npm run build:frontend
node --test src/tests/ops/ops-smoke.test.mjs
cd src/deploy
```

镜像只消费 `release/backend/server.cjs`、`dist/` 中的 Web 文件和部署配置。下列命令均在 `src/deploy/` 执行。首次创建密钥（仅一次，不覆盖旧文件）；密钥文件须可供 API 镜像的 `node` 用户（默认 UID 1000）读取，备份目录须可供该用户写入。示例假定宿主操作者也是该 UID，否则由管理员预配权限，不要开放给所有用户。

```sh
mkdir -p secrets backups
node -e "require('node:fs').writeFileSync('secrets/setup-key',require('node:crypto').randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})"
export SIB_RELEASE=r1
docker compose config --quiet
docker compose build
docker compose up -d --no-build --pull never --wait --wait-timeout 90
docker compose ps
node scripts/check.mjs http://127.0.0.1:18080 --web
```

- 访问 [团队空间](http://127.0.0.1:18080/team)，私下把密钥交给建队人，完成管理员注册。随后执行 `node scripts/check.mjs http://127.0.0.1:18080 --web --initialized`。检查只读、无需账号，验证协议、纯 API、团队库可查询、匿名访问被拒及前端资源；空库必须有密钥保护。失败返回非零。
- `SIB_RELEASE` 使用唯一镜像标签，`SIB_HTTP_PORT` 可改回环端口，`SIB_SETUP_FILE` 可指向其他密钥文件。日常在 `src/deploy/.env` 固定这些**非密**参数（含密钥路径，不含内容），或每次导出同样的环境变量。可用 `SIB_NODE_IMAGE`、`SIB_NGINX_IMAGE` 指定带摘要的已审核基础镜像；发布时留存两份成品镜像和对应部署文件。
- 多人访问只经一层受控 HTTPS 入口转发到该回环端口，设置 `SIB_SECURE_COOKIE=1` 和 [`SIB_TRUST_PROXY_HOPS=2`](#客户端-ip) 并重新 `up`，从 HTTPS 域名登录、生成邀请。外层同样要保留原始 Host（含非默认端口）、Origin、Cookie 和路径，禁用 API 缓冲与缓存，读取超时至少 90 秒，常规请求允许 5 MiB；[团队工具上传](#团队工具上传)和签名更新检查需单独设置。不要改端口映射为公网监听。Electron 连接同一 HTTPS 根地址，参见项目 README。

- API 在容器内监听 `0.0.0.0:18423`，不发布端口，只提供团队接口和健康检查。`SIB_DB=/var/lib/sibtrack/db/sib.sqlite` 是基名，团队库实际为 `sib.sqlite.team`。Compose 卷 `<项目名>_data` 挂载整个 `/var/lib/sibtrack`，默认项目名 `sibtrack`。只运行一个写实例，不用 `down -v`，不要将数据库放到 Web 目录。

### 客户端 IP

已登录设备、登录记录、运维日志和邮箱验证码限流使用同一来源。若所有人都显示类似 `172.19.0.1` 的地址，先核对入口转发和信任层数，不能按地址是否为内网来猜测客户端。Docker 端口映射不算 HTTP 代理。

| 到达 API 的路径 | `SIB_TRUST_PROXY_HOPS` |
| --- | --- |
| 直连签名版或独立服务 | 0（默认） |
| HTTPS 入口 → 签名版或独立服务 | 1 |
| 内置 Nginx → API | 1（普通 Compose 默认） |
| HTTPS 入口 → 内置 Nginx → API | 2 |

只有无法绕过代理且所有入口层数相同时才信任转发头。最外层代理必须覆盖客户端自带的 `X-Forwarded-For`，例如 Nginx 使用 `proxy_set_header X-Forwarded-For $remote_addr;`，直接面向客户端的 Caddy 使用默认 `reverse_proxy` 即可。后续 Nginx 逐层追加对端地址。转发链缺失、过短或可信范围内有无效地址时，服务退回连接地址。若入口本身只看到 NAT 出口地址，服务无法还原其后的设备地址。

已有部署在 `src/deploy/.env` 中设置对应层数，保留原有版本、项目名和密钥路径。使用原 Compose 文件执行 `docker compose up -d --no-build --pull never --wait api` 使环境变量生效，单纯 `restart` 或网页热更新不会更新容器环境。新部署也可在每次 Compose 命令中用 `docker compose --env-file https-signed.env --env-file .env …` 或 `docker compose --env-file https-web.env --env-file .env …` 加载单层 HTTPS 入口预设；后加载的配置优先。

在运维日志中核对服务启动时的代理层数，再从不同网络经 HTTPS 登录。已登录设备在下次已认证活动后更新 IP（通常每分钟最多写一次），登录记录保留每次登录当时的地址。旧记录无法从网关 IP 还原，不回填。

### 团队工具上传

新增和替换分别向 `/team/api/tools`、`/team/api/tools/:id` 发起 POST。新版网页单次请求体不超过 1 MiB：预留 16 KiB 给表单字段，超过 1008 KiB 的文件直接通过 `/team/api/tools/uploads/:offset` 分片上传，最后仅提交上传凭证、文件名和工具信息。请先升级业务 API 再更新网页，确保代理允许这三个路径接收 1 MiB 请求体，并将同一上传的请求转发到同一 API 实例。

每个实例最多暂存 4 份，分片与登录会话绑定，闲置 2 分钟后清除，重启或切换接口版本后需重新上传。文件收齐并通过校验后才会发布。若返回 HTTP 413 并提示团队总容量超过 256 MB，应清理旧工具，不要调高代理限制。

为兼容仍然整包上传的旧客户端，内置 Nginx 在新增和替换路径保留 `client_max_body_size 33m;`，可容纳 32 MiB 文件及表单字段。需要兼容时，外层代理也要为这两个路径预留相同大小。更新独立 Web 容器需重建镜像，网页热更新不会修改代理配置。

## 启停和核验

```sh
docker compose logs --tail 80 api web
docker compose stop
docker compose ps -a
docker compose up -d --no-build --pull never --wait --wait-timeout 90
node scripts/check.mjs http://127.0.0.1:18080 --web --initialized
```

停机先停 Web，再停 API。检查 `ps -a` 正常退出、原地址检查失败；启动后用同一账号确认缺陷与附件仍可读取，双窗口修改缺陷确认推送。容器异常退出有重启策略，健康检查失败本身不会重启；先查日志、磁盘与卷权限、密钥可读性、端口和镜像标签。不要以强杀代替正常停机。

## 快照、恢复和升级

[WAL](https://www.sqlite.org/wal.html) 可能仍含已提交记录，运行时不能单拷主库或分次复制三个文件。以下用 [VACUUM INTO](https://sqlite.org/lang_vacuum.html) 生成一致的单文件快照，再做 `integrity_check` 和团队表检查；只支持默认 SQLite 内置附件。不要用于外置附件或 PostgreSQL。备份目录使用支持硬链接的本地文件系统，预留足够空间，快照含账号、会话和附件，限制访问并加密异机留存。

```sh
docker compose run --rm --no-deps -v "$PWD/backups:/backup" api node database.mjs backup /backup/pre-r2.sqlite
node scripts/database.mjs verify backups/pre-r2.sqlite
```

每次使用新文件名。日常可在线备份；升级前先用新标签构建新版本，暂停入口写入，停止原服务后用旧版本再备一份。切换 `SIB_RELEASE` 到新标签，同项目名执行上面的 `up` 和核验；确认后才恢复写入。

回滚时停止新版本，保留故障卷、日志和变更后快照。使用旧版本的部署文件和镜像，**把升级前快照恢复到新项目的空卷**，不要用旧代码直接打开已迁移的库。示例（原服务已停，快照与密钥仍在相同路径）：

```sh
export SIB_RELEASE=r1
export COMPOSE_PROJECT_NAME=sibtrack_recovered
docker compose run --rm --no-deps -v "$PWD/backups:/backup:ro" api node database.mjs restore /backup/pre-r2.sqlite
docker compose up -d --no-build --pull never --wait --wait-timeout 90
node scripts/check.mjs http://127.0.0.1:18080 --web --initialized
```

恢复拒绝覆盖现有主库或残留的 `-wal`、`-shm`、`-journal`；失败时不要启动空库。核对账号权限、变更、附件和 SSE 后再切流，持久记录新的项目名和标签。恢复到备份时点会丢失之后的写入，并还原旧会话与邀请状态，需评估并撤销失效授权。

无 Docker 引擎时，在项目根运行 `node --test src/tests/ops/ops-smoke.test.mjs`。测试用独立临时目录、随机密钥、系统分配的回环端口和实际后端构建命令；Windows 在测试子进程内触发 SIGTERM 事件，其他系统发送真实信号。它不能代替容器、卷权限、Nginx 与外层 TLS 的实机验收。

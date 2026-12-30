# SibTrack 1.2 · 多人协作缺陷管理

[团队空间](http://127.0.0.1:18423/team) · [桌面端设计与验证](docs/architecture/desktop.md) · [1.0 产品与架构设计方案（PDF）](docs/design/SibTrack-Design.pdf)

以同一条缺陷贯穿分诊、修复、回归与验收。浏览器与 Windows 桌面共用 React + TypeScript 前端，Node.js 提供页面、接口和 SSE 事件流。`/` 和 `/team` 进入同一个团队空间。新库没有预置账号、项目或缺陷；首位注册者成为管理员，后续成员通过邀请加入。

## 第一次组队

1. 打开 [团队空间](http://127.0.0.1:18423/team)，或启动桌面端。输入姓名、账号和密码创建管理员账号。首个项目名称选填，留空可在本次或下次登录后创建项目。账号为 3 至 80 位英文字母、数字或 `. _ - @`，密码为 12 至 128 个字符。
2. 管理员在项目顶部“分享 → 邀请并授权”或“项目成员 → 邀请成员”选择项目或工作区、成员角色，生成并私下发送邀请链接。受邀人打开链接或在登录页输入邀请码加入。
3. 在一台电脑上体验双人协作，可用桌面端登录管理员、浏览器打开邀请。普通浏览器同一配置文件的标签页共享登录状态，不要用两个普通标签页同时扮演不同账号。
4. 成员创建缺陷并附上截图，指派给同事。对方从“缺陷管理 → 我负责的”或桌面通知进入详情，评论、提交验证，测试人员或创建者验收。管理者可从“版本风险”点开未关闭的 P0、P1 缺陷检查发布阻塞项。
5. 管理员从侧栏“用户管理”管理工作区内所有账号，也可由“项目成员 → 工作区账号与权限”进入。个人可从账号菜单修改密码，其他设备随即退出。

### 用户管理

- **查找用户**：按姓名、登录账号或编号搜索，按角色、授权范围和账号状态筛选。点击姓名可查看项目清单及该用户负责的未关闭缺陷。此页仅管理员可见。
- **邀请用户**：指定项目或整个工作区，选择角色。姓名和登录账号可分别预设，账号统一转为小写。只要填写任一项，邀请就仅用于注册新账号；受邀人不能修改预设项，只需补齐空项并自行设置密码。两项都留空时，也可用已有账号接受邀请。
- **管理邀请**：请私下发送链接，持有链接的人可查看预设资料并注册。有效期内，其他邀请和注册不能使用预留的姓名或账号。“待接受邀请”支持按姓名、登录账号、项目或编号搜索，按角色和范围筛选。资料填错时可撤销后重新邀请；过期或撤销后，预留自动解除。
- **编辑权限**：角色对该账号的所有项目生效。移除项目前须转交该成员在其中负责的未关闭缺陷；可从权限弹窗直接打开缺陷。取消所有项目会使现有会话退出，但不禁止再次登录。
- **停用与启用**：停用普通账号会注销全部会话并禁止登录，保留授权、历史和原有分派，不自动转交缺陷。启用后须重新登录。管理员账号不能被停用，也不能由此页授予或撤销管理员角色。

## 项目和工作区分享

- **已有权限**：点顶部“分享”，选择“分享项目”或“分享工作区”，复制普通链接。项目链接直接定位到指定项目，工作区链接打开团队空间。两者都要求登录，不增加访问权限。
- **需要授权**：管理员在分享弹窗点“邀请并授权”，核对范围和角色后点“生成邀请”。项目邀请只授权当前项目，不包含父子项目；工作区邀请覆盖全部现有项目及今后新建的项目，不授予管理员权限。邀请链接 24 小时内限用一次，可在相应范围的“待接受”列表撤销。
- **核对邀请**：管理员可点击“待接受”旁的刷新按钮，更新项目和工作区的邀请列表。已使用、撤销或过期的邀请会移除；本次弹窗中生成且仍有效的链接可继续复制。
- **接受邀请**：新成员可注册加入。未预设姓名和账号的邀请也可由已有账号登录后确认接受，原有项目权限保留。账号角色必须与邀请一致；角色不符或已有权限时不会消耗邀请。
- **收回权限**：邀请过期不影响已接受的授权。管理员在“项目成员 → 工作区账号与权限”编辑成员权限，取消“整个工作区”后勾选要保留的项目并保存。取消全部权限前须转交未关闭的缺陷。独立授予的库权限要在“用例库 → 库权限”单独撤回。

## 测试计划

从左侧「测试计划」新建计划。一个计划直接进入执行，多个计划先选择，返回时沿用本次会话的计划和页签。切换计划保留页签，各自的筛选条件互不影响。

在「用例库」维护版本、规划到当前计划，或在「执行用例」添加临时用例。可批量指派、逐步执行、复测及追溯历史。「基线评审」可冻结计划使用的库版本，评审通过后用于新计划。失败或受阻后，即使筛选结果不再包含该用例，也可以从本轮结果直接提缺陷或关联已有缺陷。「计划报告」统计整个计划，不受临时筛选影响。

新建项目时可分别选择工作流（标准四态、Scrum、Kanban、瀑布或混合）和缺陷表单（标准、GSX）。默认保留原规则，不改写已有项目。详见[能力清单](docs/design/pingcode-capabilities.md)、[实施计划](docs/design/sibtrack-implementation-plan.md)和[逐项核验与差距](docs/design/sibtrack-verification.md)。

- **字段与筛选**：新建或编辑时展开「缺陷分析与排期」。列表上可在搜索框右侧选择编号或标题，在「更多筛选 → 组合筛选」选择全部或任意条件，也可用文本输入，例如 `严重程度 = "严重" AND 复现概率 = "必现"`。
- **列表与视图**：「列表设置 → 字段设置」调整字段、顺序、锁定列。自定义视图按项目和账号保存计划范围、查询、列设置和分页大小。
- **部署**：测试计划需要同时更新服务端和前端，不支持仅发网页热更新包。详见[线上能力对照与验收](docs/operations/test-plans.md)。

## 日常协作

- **我的工作台**：跨项目查看负责缺陷、待验证缺陷、未测用例和待评审基线。按截止日期和优先级排列，可筛选已逾期和今日到期。点击侧栏图钉可设为本账号的首页，再点可恢复缺陷管理。其他客户端在重新进入或刷新后同步。
- **项目切换**：侧栏的“我的工作台”跨项目汇总；项目切换器下方是当前项目的概览、缺陷、测试和质量页面。切换项目时保留模块，项目成员和设置固定在侧栏下方。非管理员看到的是“项目信息”。
- **快捷访问**：在缺陷管理中选择“我负责的”等个人范围、标签或本机已保存视图，点标题旁的图钉，每个项目最多固定两项。选择“更多筛选”可一次设置多个条件，点“应用筛选”生效，按 Esc 逐层取消。
- **来源返回**：从搜索或消息打开缺陷，关闭详情先回到原结果，再关闭回原页面。临时查看其他项目的缺陷不会切换原项目。搜索内容和返回位置只保留在当前页面会话中。
- **全局搜索**：点击顶部搜索或按 `Ctrl+K`（macOS 用 `Cmd+K`），输入编号或关键词。支持项目、缺陷、测试计划、计划内用例、基线及已授权库用例。方向键选中，回车打开，`Esc` 取消。
- **协作与发布**：[用例库授权](docs/design/library-access.md)独立于项目授权；[截图和日志](docs/design/step-evidence.md)在上传前脱敏；缺陷详情可[查重并撤销归并](docs/design/duplicate-merge.md)；[自定义视图](docs/design/shared-views.md)区分本机、账号和团队；[版本风险](docs/design/release-check.md)可追溯到计划、用例和基线。[联合验收与升级说明](docs/design/sibtrack-collaboration.md)。
- **连续查看**：从列表打开缺陷后，用详情顶部左右箭头按原筛选顺序跨页查看；从看板进入时只查看同一列。翻阅按钮获得焦点时也可用左右方向键，评论和附件未保存会先确认。
- **执行证据**：在失败或受阻的执行历史上新建缺陷，检查预填内容后再提交。“清除预填”和“恢复预填”保留手动改写的内容。范围和验收见[高频工作流设计](docs/design/sibtrack-experience.md)。
- **子项目**：管理员可从“切换项目”或“项目概览”新建子项目，支持多级嵌套。已有项目默认在顶级，可在“项目设置 → 上级项目”中连同下级一起移动，选“无（顶级项目）”即可移回顶级。项目名称在工作区内唯一。
- **项目范围**：父子项目分别管理缺陷和项目授权，移动项目不会转移缺陷或改变成员权限。概览中的缺陷统计只计算当前项目，另列有权访问的直属子项目及各自的未关闭数和总数。
- **重复提示**：新建缺陷时，标题去掉空白和标点后满 3 个字符，会显示本项目中最相似的至多 3 条记录。忽略大小写、空白和标点后完全相同的标题排在最前。
- **产品型号**：每个项目都内置 GS1、GS3、ECO。缺陷和验证方案可选用当前项目的型号，也可留空。新方案默认带入缺陷的在用型号，另存新版时沿用来源版本的型号。历史缺陷可按关键词搜索，或在“更多筛选 → 产品型号”精确筛选。
- **产品型号管理**：只有建队时首位注册且仍为管理员的账号可以从项目侧栏或验证方案中进入，查看引用数量、新增、重命名或移除自定义型号。内置型号不可更改。目录变更不会改写已有缺陷或已归档的方案；复制含已移除型号的版本时，请重选或清空型号。
- **产品追溯与制样**：产品批次号、蓝牙号和序列号按文本保存，保留前导零。生产类型可选生产量产、生产样机、研发制样、NPI制样。后两种可勾选电极、点胶、包装，或单选全流程；切换到生产类型会清除制样部分。
- **新增负责人**：管理员可从“负责人 → 新增负责人”邀请同事，待其加入项目并取得协作权限后再指派。邀请链接不代替指派邮件；新建或转派给他人时，根据系统邮件设置和对方已验证的订阅发送提醒。见[负责人、邮件和飞书](docs/design/owner-assignment.md)。
- **样品变更与验证**：选择样品有变更时须填写变更内容，改为“否”或“未注明”后保存会清空原内容。可在“更多筛选”中分别选择“样品是否变更”和“验证类型”，也可组合保存为个人视图。“未注明”不等于“否”，“体内和体外”是单独选项。型号、样品变更和验证类型均可导出到 CSV。
- **电流与电压图表**：新建缺陷或查看详情时，在附件区选择“导入电流”或“导入电压”，导入 CSV、TXT、TSV、DAT、LOG 数据，核对横轴、采样列和单位后下载 PNG 或添加为附件。原始数据仅在本机解析，不自动上传。电流图按电流输出图保存，电压图按普通 PNG 附件保存，均可预览、下载和重试。“添加电流输出图”仍可直接上传已有截图。
- **数据工具**：可清洗通用键值日志、JSON、JSONL、CSV 和 TSV 文本，核对单位和有效样本后下载 CSV 或直接绘图。支持下载 CSV、JSONL 模板及离线清洗工具。未添加为附件的临时数据及绘图设置不写入草稿。
- **确认验收**：缺陷可以先创建和处理。确认验收前，须在同一条缺陷下至少正式提交并归档一版验证方案。仅填写解决方案、关联测试计划或保留一份未提交的草稿均不满足要求。看板、批量操作和服务端接口执行相同规则。
- **验证方案**：在缺陷详情中选择“提交方案”，已有归档时选择“新建方案”。方案名称和验证步骤必填。可按问题记录、问题定位、验证与结论补充信息。“带入缺陷信息”只填空白项，撤销时保留之后手动修改的值。截图可从缺陷附件选择或在提交时上传，视频可填写链接。删除原附件后，对应截图将无法预览。归档后可查阅“历史版本”或基于任意版本“另存为新版”。“版本对比”优先对比来源版本，否则对比上一可用版。观察员也可查看对比。
- **权限分级**：管理员在“项目成员”邀请或编辑成员时选择角色、授权项目。观察员只读，可查阅方案和下载附件；开发工程师、产品经理可协作、归档和验收自己的缺陷；测试工程师还可验收他人缺陷；项目管理员管理所有项目、成员和附件。角色对该账号的全部授权项目生效。
- **飞书部门群**：服务端可按项目向指定群推送新建、指派和状态变更。默认关闭，不发送标题、描述、评论、样品信息或附件。启用条件和配置见[飞书部门群通知](docs/operations/feishu.md)。
- **邮件提醒**：默认关闭。建队管理员在「账号菜单 → 系统邮箱」中配置 SMTP、发送测试邮件并启用；成员在「邮件提醒」验证自己的收件邮箱，按需订阅指派、评论提及和相关缺陷状态变更。详见[启用与恢复](docs/operations/mail.md)和[通知规则与实现方案](docs/design/mail-notifications.md)。
- **定位与导出**：输入完整编号（如 `SIB-123` 或 `#123`）可精确定位缺陷，其他筛选仍然生效。未勾选时导出全部匹配结果，勾选后只导出本页所选记录。详情与 CSV 中同一标签只显示一次，按首次出现的顺序排列。
- **按成员查找**：“更多筛选 → 创建人”列出本项目的提交者。“负责人”还可筛出由前成员负责的历史记录，显示为“前成员 #编号”，不能再向其指派缺陷。两项可与状态等条件组合并保存为个人视图。
- **按状态分诊**：缺陷页的状态卡和趋势会计入搜索词、标签、负责人等条件。再次点击选中的状态，或点击缺陷总数，只移除状态限制。要重置全部条件，请用“清空筛选”。
- **退回缺陷**：在详情中，“处理中”的缺陷可以退回“待处理”，保留负责人。只有从“待验证”退回到“处理中”才计入验证退回次数。
- **统计和版本**：“统计分析 → 每日流转”按天展示新增、关闭、重开和验证退回次数，同一缺陷多次退回会分别计数。“版本风险”默认列出阻塞项，点击“未关闭”或“未分配”展开相应清单，再点一次收起。“未分配”只计入尚未关闭的缺陷。
- **个人视图**：同一浏览器的其他标签页更新视图后，旧页面不能直接覆盖新版，也不能用旧的确认框将它删除。重新选择该视图可应用最新条件，自己的筛选可以另存为新视图。
- **项目切换与改名**：从当前项目打开缺陷再返回，保留原来的页面和筛选。若其他窗口先改了项目名，当前草稿会保留。核对并确认最新名称后，再决定是否保存。
- **批量修改**：提交期间暂停勾选和重复提交，成功后显示实际更新条数。遇到版本冲突会撤销整批修改并清空选择。等待同步时无需重复操作，恢复勾选后请先核对最新内容。
- **成员权限**：若其他窗口先保存了角色或项目变更，重新载入最新权限后再编辑。若仅因存在未转交的缺陷而保存失败，当前权限草稿仍可修改。成员离开项目后，已关闭缺陷保留原分派记录；重开时若原负责人已无权限，缺陷转为未分配，开始处理时由操作人领取。
- **草稿与附件**：新建时可“保存草稿”，无需先填完必填字段。之后用同一浏览器或桌面端、同一账号进入原项目，打开“新建缺陷”并选择“恢复草稿”。表单和已添加的待上传附件按服务、账号和项目保存在本机，不跨设备同步，清理站点数据会删除草稿。创建成功只清除本次使用的草稿；若上传失败，请在已创建的缺陷上重试。未保存的改动、编辑已有缺陷时的内容和详情页的评论草稿只保留在当前窗口。
- **消息中心**：在“全部”“未读”或“提及我”中，可按项目、发送者、缺陷标题、评论或操作搜索，也可用 `SIB-123` 或 `#123` 精确查找。打开消息可定位到对应项目的缺陷。“提及我”包括已读评论。“全部已读”不受搜索和筛选限制，以点击时所有可访问项目中最新一条相关消息的时间为准，之后的新消息仍为未读。
- **评论提及**：通过提及菜单选择成员，姓名会插入光标所在位置或替换选中文字。若插入后超过 2000 个字符，原文保持不变。手动输入时，在完整姓名后加空格或标点，避免相似姓名误收提醒。
- **键盘操作**：在弹窗内用 Tab 或 Shift+Tab 切换焦点，菜单支持方向键、Home 和 End。Esc 每次只关闭最上层菜单或弹窗。

## 运行

**Windows x64**：运行 `npm run desktop:pack` 按当前版本生成未签名的安装包和解包目录。可安装 `release/SibTrack-Setup-<版本>-x64.exe`，也可直接运行 `release/win-unpacked/SibTrack.exe`。两种方式在使用时均不依赖本机 Node.js。

**从源码运行**需要 Node.js 22.13+（已在 22.17 验证）和 npm。项目依赖中包含字体，页面不依赖外部图片或字体服务。

```sh
npm ci
npm run desktop
```

桌面端与 Web 端共用同一份 React 源码、Vite 构建和 SSE 事件流。托盘右键可以在浏览器打开同一服务。桌面消息中心可设置提醒范围、隐藏通知内容、发送测试通知。关闭窗口保留托盘，彻底退出后不推送。

只运行 Web 端用 `npm run dev`。默认地址为 [http://127.0.0.1:18423](http://127.0.0.1:18423/)。也可以先执行 `npm run build`，再用 `npm start` 提供构建后的版本。需要热更新时先启动 Web 开发服务，再运行 `npm run desktop:dev`。Node 22 可能为内置 SQLite 打印实验性提示。

- `PORT`：调整后端监听端口。一体化模式只绑定本机回环地址，独立 API 可配置 `HOST`。
- `SIB_HMR_PORT`：`npm run dev` 的热更新端口（默认 24678）。同机启动第二个开发实例时，除 `PORT` 外也要换用空闲的热更新端口，并用独立的 `SIB_DB` 隔离数据。
- `SIB_DB`：SQLite 的路径基名。源码运行默认 `.data/sib.sqlite`，安装版独立运行默认 `%APPDATA%\SibTrack\sib.sqlite`。服务自动追加 `.team`，实际文件为 `.data/sib.sqlite.team` 或 `%APPDATA%\SibTrack\sib.sqlite.team`。升级直接沿用团队库，不读取、导入或删除旧版无后缀的演示库。`:memory:` 仅供临时测试，进程停止即丢弃。
- `SIB_SETUP_KEY`：限制首次创建管理员，必须在初始化前设置并私下交给建队人。`SIB_SECURE_COOKIE=1`：仅在 HTTPS 接入时启用。
- 示例：PowerShell 中先执行 `$env:SIB_DB = ':memory:'`，再运行开发命令。

**多台电脑协作**：127.0.0.1 是当前电脑，不能把这个地址发给其他电脑。请指定一台主机运行构建后的服务（`npm start`），仅在受控网络中通过 HTTPS 反向代理接入，保留原始 Host、关闭 SSE 响应缓冲，并设置 `SIB_SETUP_KEY` 和 `SIB_SECURE_COOKIE=1`。浏览器从共享域名进入团队空间后再生成邀请，桌面端在完全退出后设置 `SIB_SERVER_URL` 为同一 HTTPS 根地址再启动。不要让多个服务直接读写共享磁盘上的数据库。开发服务仅供本机使用。

## Windows 快捷脚本

双击 [scripts/menu.bat](scripts/menu.bat) 打开中文菜单，或直接运行下列脚本。要求 Node.js 22.13+ 和 npm。脚本会自动切换到仓库根目录，**相对路径也以仓库根目录为准**。在终端运行 `.\scripts\menu.bat --help` 可查看参数。

| 脚本 | 用途 |
| --- | --- |
| [install.bat](scripts/install.bat) | 首次安装或按锁文件重装依赖（`npm ci`，会重建 `node_modules/`）。 |
| [dev.bat](scripts/dev.bat) | 一键开发启动，默认地址 `http://127.0.0.1:18423`。传 `backend` 或 `frontend` 可分开开发。 |
| [start.bat](scripts/start.bat) | 一体化启动已构建的 Web 与 API，使用 SQLite。 |
| [start-backend.bat](scripts/start-backend.bat) / [start-frontend.bat](scripts/start-frontend.bat) | 分开运行时先开后端，再开前端，保留两个窗口，访问 `http://127.0.0.1:18429`。 |
| [start-desktop.bat](scripts/start-desktop.bat) | 构建前端并启动 Electron。 |
| [release.bat](scripts/release.bat) | 默认[同时发布服务端和 PC 端](#打包发布)，成功后递增一次补丁版本。可传 `backend`、`desktop` 或 `frontend`。 |
| [build-all.bat](app-builder/build-all.bat) | [双环境客户端发布](app-builder/README.md)：APK、EXE、IPA。传 `--skip-ipa` 仅本机构建 APK 和 EXE。 |
| [test.bat](scripts/test.bat) | 运行 `npm test`。 |
| [db-backup.bat](scripts/db-backup.bat) | 备份内联附件的 SQLite 团队库（`SIB_DB` 基名加 `.team`）。默认写入 `.data/backups/`，也可传新快照文件路径，不覆盖已有文件。 |
| [db-migrate.bat](scripts/db-migrate.bat) | 打开迁移菜单，支持 PostgreSQL 初始化、团队库导入与核对、SQLite 附件复制与核对。 |

`start.bat` 和 `start-frontend.bat` 只在缺少 `dist/index.html` 时自动构建。源码更新后请先运行 `release.bat frontend`，或用 `dev.bat` 热更新。分开启动时，两个终端需设置一致的 `PORT` 和 `SIB_WEB_PORT`；默认仅为本机补全前端地址和跨域来源，显式设置的 `SIB_API_HOST`、`SIB_CORS_ORIGINS` 优先。使用 PostgreSQL 请启动独立后端或下方的服务端发布包。

### 打包发布

在 Windows x64 上首次构建先运行 `npm ci`。双击 `scripts/release.bat` 或执行 `.\scripts\release.bat all`，共用一次网页构建，生成以下同版本的本地产物：

| 交付物 | 使用方式 |
| --- | --- |
| `release/SibTrack-Server-<版本>.zip` | Windows x64：完整解压，双击与 `server.cjs` 同级的 [start.bat](src/deploy/server/start.bat)，自动打开[团队空间](http://127.0.0.1:18423/team)。网页与 API 共用端口。 |
| `release/SibTrack-Server-<版本>/` | 与 ZIP 内容一致的本机启动目录，直接运行其中的 `start.bat`，无需再解压。不会覆盖同名目录。 |
| `release/SibTrack-Setup-<版本>-x64.exe` | Windows 安装包。连接共享服务时，按[桌面端说明](docs/architecture/desktop.md)设置 `SIB_SERVER_URL` 后启动。 |
| `release/SibTrack-HotUpdate-<版本>.sibhot` | 同版签名网页包。由建队账号在「账号菜单 → 系统更新」中检查并确认应用，不要解压。 |

**发布不等于切换服务**。脚本不会停止或替换运行中的进程。若在本机检测到其他版本，会显示当前版本和新版本。升级时先停止旧服务、备份数据和附件，核对新目录的 `server.env` 与实际数据路径（不会自动复制旧配置或数据库），再运行新目录的 `start.bat`。访问 [版本接口](http://127.0.0.1:18423/version.json) 确认切换，非默认端口请替换地址。服务端版本以 `baseVersion` 为准，旧包没有该字段时看 `version`。

默认或 `all` 同时发布两端；`backend` 只发布服务端（含网页），`desktop` 只发布 PC 端。每次成功后按 `npm version patch` 规则更新 `package.json` 和 `package-lock.json` 一次，失败不升版，不提交 Git、不打标签、不上传。仅刷新网页用 `frontend`，仅构建独立 API 用 `npm run build:backend`，这两项不升版。

**旧版归档**：发布成功后，脚本将旧版 `.sibhot` 和本次发布端的旧版 ZIP、EXE 及对应的 `.blockmap` 移入 `release/archive/v<旧版本>_<归档时间 UTC>/`。单独发布一端时，另一端的发布包仍留在原处。每次成功发布时，脚本自动删除归档时间超过 7 天的发布包，恰好满 7 天仍保留。解压目录、运行数据及其他文件不参与清理。

**按环境发布客户端**：先按[客户端发布说明](app-builder/README.md)设置测试服、正式服的 HTTPS 地址和工具链，再执行 `.\scripts\release.bat clients --skip-ipa`。去掉 `--skip-ipa` 时，Windows 会推送临时 GitHub 分支，用 macOS Actions 构建未签名 IPA。单渠道可用 `.\scripts\release.bat apk dev`、`exe prod` 或 `ipa prod`。这些入口按批次升一次次版本，产物在 `app-builder/dist/`，不包含服务端。

构建机首次打包服务端时会下载并校验 Windows x64 运行时。离线构建可提前将 [Node.js 原始 ZIP](https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip) 放入 `node_modules/.cache/sibtrack/`（在 `npm ci` 之后），保留原文件名。校验失败时请重新获取文件。

### 网页热更新

1. **首次部署完整版本**。旧版没有更新入口和验签公钥。共享部署先升级一体化服务端，桌面客户端使用配套安装包；独立本机模式安装新版 EXE。仅 API、独立静态站点、开发服务和不含发布清单的构建不支持在线切换。
2. **保管发布私钥**。首次升版在构建机生成 `.data/release-ed25519.pem`，立即离线备份，限制读取权限，不要提交或分发。也可提前设置 `SIB_HOT_SIGNING_KEY` 指向已有 Ed25519 PEM 私钥文件。换机、CI 和跨渠道发版需使用同一把密钥。密钥丢失或更换时须通过完整版本重新部署公钥。
3. **生成更新包**。默认、`all`、`backend`、`desktop` 在 `release/` 生成一个同版 `.sibhot`；`clients`、`apk`、`exe`、`ipa` 在 `app-builder/dist/` 每批生成一个。`frontend`、`--check` 和不升版的构建不会生成。更新包是完整网页，不含服务程序、数据库、附件、私钥和部署专用的 `config.js`。
4. **检查后应用**。首位注册且仍有管理员角色的账号可打开「账号菜单 → 系统更新」（未建项目时直接点「系统更新」）。可选择单个包，也可选择发布文件夹。系统会在该文件夹及子文件夹中查找 `.sibhot`，仅上传非空且不超过 16 MB 的候选包逐个校验，按包内版本选出最新可用包。核对文件路径和目标版本后点击「确认应用」。反向代理也需允许相应请求大小。检查结果仅限当前登录会话，10 分钟内有效，新检查会替代旧检查。只接受比当前网页更新、签名有效且服务端和桌面组件指纹相同的包。不匹配时请使用配套完整发布包。
5. **生效和恢复**。更新仅作用于当前托管网页的服务实例。已打开的项目窗口在聚焦或定期检查时提示刷新，不强制重载。多实例请统一部署完整版本。访问 `/version.json` 查看网页 `version` 和安装 `baseVersion`。异常时在「系统更新」选择「恢复内置版本」，或先打开 `/team?recovery=1` 绕过更新页再恢复；只还原网页，不回退业务数据。服务端将生效包保存在本次安装目录下的 `.data/hot-updates/`，本机安装版保存在用户数据目录的 `hot-updates/`，启动时重新验签，损坏时使用内置页。

**提示「服务端或数据接口已变化」时**：重新选择同一个 `.sibhot` 不会改变结果。可以从文件夹查找兼容包；要升级到被拦截的目标版本，请先停服并备份数据库和附件。共享部署请用目标版本的 `SibTrack-Server-<版本>.zip`，核对配置和数据路径后启动。本机独立版从托盘退出后使用 `SibTrack-Setup-<版本>-x64.exe`。完整升级已包含同版网页，无需再应用同版热更新包。

发布脚本会用升版前版本号对应的 `release/SibTrack-Server-<旧版本>/dist/version.json` 检查新包的签名和兼容性。找不到该清单时会提示无法验证，不影响完整发布。此检查只针对本地发布目录，实际部署的结果以「系统更新」为准。

### 服务端一键启动

发布包已带 `runtime/node.exe`，无需管理员权限、联网或执行 `npm install`。启动器先检查运行时、网页文件和监听端口，服务就绪后打开浏览器。请保持窗口开启，按 Ctrl+C 停止。内置运行时缺失时会尝试本机 Node.js 22.13+。其他系统可在解压目录用本机 Node.js 执行 `node server.cjs`；`postgres.cjs` 仅供运维使用。

- **数据**：Windows 默认使用 `%LOCALAPPDATA%\SibTrack\Server\sib.sqlite.team`，同一用户换版本目录仍可沿用。解压目录已有 `.data/sib.sqlite.team` 时优先使用该旧库。升级前请停服并备份；若从旧版换目录，请显式指定旧库基名，核对启动窗口显示的实际路径。不要将数据库或附件放入 `dist/`。
- **配置**：需要调整时，在包内复制 `server.env.example` 为 `server.env`，取消相关注释后重启。系统环境变量优先。可指定 `PORT`、`SIB_DB`（不含 `.team`）、`SIB_NO_BROWSER=1` 等。使用 [PostgreSQL](docs/operations/postgresql.md) 时设置 `SIB_TEAM_POSTGRES_URL`。请单独保管配置和凭据。
- **端口**：默认仅监听本机 `127.0.0.1:18423`。检测到同端口已有同版本网页服务时只打开页面，不启动第二个实例。其他程序或旧版本占用时请先停服，或在 `server.env` 中指定空闲端口。通过 `/version.json` 可核对版本。

### 数据迁移

SQLite 自身的表结构由服务启动时自动升级，见 [SQLite 升级说明](docs/operations/sqlite-issues.md)。跨库或附件迁移前，请停止所有写入并备份数据库及外置附件。写入操作会显示目标，输入 `YES` 才执行。参数必须是**实际 SQLite 文件**，不自动补 `.team`。

```powershell
# 按 PostgreSQL 运维说明设置 SIB_TEAM_POSTGRES_URL，目标库必须为空。
# 新建空库可单独运行 .\scripts\db-migrate.bat init；import 会自动建表。
.\scripts\db-migrate.bat import "D:\Backup\sib.sqlite.team"
.\scripts\db-migrate.bat verify "D:\Backup\sib.sqlite.team"

# 以下为独立的 SQLite 附件迁移流程，不用于 PostgreSQL。
$env:SIB_ATTACHMENT_ROOT = 'D:\SibData\attachments'
.\scripts\db-migrate.bat attachments-copy "D:\SibData\sib.sqlite.team"
.\scripts\db-migrate.bat attachments-verify "D:\SibData\sib.sqlite.team"
```

连接凭据只通过环境变量提供，不要写入 BAT 或命令参数。附件复制保留原始 BLOB。详见 [PostgreSQL 迁移](docs/operations/postgresql.md)和[附件迁移](docs/operations/attachment-storage.md)。自动化运行可设 `$env:SIB_NO_PAUSE = '1'` 取消结束等待，迁移确认仍然有效。脚本保留子命令退出码。

## 目录结构

源码、测试和运维逻辑都在 [src/](src/) 下，根目录的 [scripts/](scripts/) 只放 Windows 快捷入口。请在仓库根目录执行 npm 命令，Web、API 和桌面端共用一份 `package.json` 和锁文件。

| 目录 | 职责 |
| --- | --- |
| [src/web/](src/web/) | [应用组装](src/web/client/app/)、[业务功能](src/web/client/features/)、[基础逻辑](src/web/client/core/)和[复用控件](src/web/client/ui/)。[一体化入口](src/web/server.mjs)和[独立站点入口](src/web/standalone.mjs)共用[页面托管模块](src/web/host.mjs)。 |
| [src/api/](src/api/) | [服务入口](src/api/server.mjs)装配 HTTP、工作空间、同步、附件与数据库适配器。 |
| [src/shared/](src/shared/) | 浏览器和 Node.js 共用的工作空间规则与 HTTP 地址校验，不依赖平台 API。 |
| [src/desktop/](src/desktop/) | [Electron 入口](src/desktop/main.mjs)、主进程模块、预加载桥与图标。 |
| [src/tests/](src/tests/) | Node 测试按领域分组，浏览器与桌面用例各自独立，运行结果写入 `src/tests/.results/`。 |
| [src/deploy/](src/deploy/) | Docker 构建与 Compose 配置、[Nginx 代理](src/deploy/nginx/nginx.conf)和[运维脚本](src/deploy/scripts/)。 |
| [docs/](docs/) | [架构](docs/architecture/)、[运维](docs/operations/)和[设计资料](docs/design/)。 |

**开发参考**：[存储契约](docs/architecture/store-layers.md) · [增量同步](docs/architecture/workspace-sync.md) · [多实例事件](docs/architecture/workspace-events.md)

**部署与迁移**：[团队部署与恢复](docs/operations/team-operations.md) · [SQLite 升级](docs/operations/sqlite-issues.md) · [PostgreSQL 迁移](docs/operations/postgresql.md) · [附件存储](docs/operations/attachment-storage.md)

`node_modules/` 由 `npm ci` 安装，`dist/` 存放静态站点，`release/` 存放独立 API、服务端压缩包和桌面发布包。**`.data/` 是本地持久化数据，不是构建缓存**，清理构建产物时请保留。

## 前后端独立发布

在构建机执行 `npm ci` 后，两个构建命令可以单独运行，顺序不限：

| 命令 | 交付物 | 运行环境 |
| --- | --- | --- |
| `npm run build:backend` | `release/backend/server.cjs` 和 `postgres.cjs` | Node.js 22.13+。启动服务只需 `server.cjs`，`postgres.cjs` 用于 [PostgreSQL 运维](docs/operations/postgresql.md)。 |
| `npm run build:frontend` | `dist/` | 静态 Web 服务器，部署到站点根目录，`/team` 和 `/team/` 返回 `index.html`。 |

**本机验证**：在仓库根目录打开两个 PowerShell 终端。下面使用临时库，重启不保留数据。

```powershell
# 终端 1：只提供 API。部署机可在 server.cjs 所在目录执行 node server.cjs。
$env:SIB_DB = ':memory:'
$env:SIB_CORS_ORIGINS = 'http://127.0.0.1:18429'
node release/backend/server.cjs
```

```powershell
# 终端 2：仅托管 dist/，不启动数据库
$env:SIB_API_HOST = 'http://127.0.0.1:18423'
npm run start:frontend
```

访问 [Web 前端](http://127.0.0.1:18429/) 或 [团队空间](http://127.0.0.1:18429/team)。后端 [健康检查](http://127.0.0.1:18423/api/health) 返回 `frontend: false`，访问后端根路径返回 404 是正常的。默认后端监听 `127.0.0.1:18423`，用 `HOST`、`PORT` 调整；本机前端用 `SIB_WEB_PORT` 调整。持久化时将 `SIB_DB` 指向可写的数据目录中的文件，不要放在静态站点内。

**部署到静态站点**：直接修改发布后的 `dist/config.js`（[源文件](src/web/public/config.js)），刷新生效，无需重新构建。配置完整的后端根地址，不附加 `/api` 或 `/team`：

```js
window.SIB_CONFIG = { apiHost: 'https://api.example.com' }
```

- 地址优先级：`config.js` 中非空的 `apiHost` > 构建或开发时的 `VITE_API_HOST` > 页面同源。仅 `npm run start:frontend` 支持用 `SIB_API_HOST` 动态提供 `config.js`，普通静态服务器直接使用文件。不要长期缓存该文件，也不要在前端配置中写入密钥。
- 前后端不同源时，后端设置 `SIB_CORS_ORIGINS=https://web.example.com`，多个前端来源用英文逗号分隔，需包含协议和非默认端口。不接受通配符。邀请和缺陷链接使用前端地址。
- 团队登录默认使用 `SameSite=Strict`。建议同协议、同站点部署（如上面的两个子域名）；本机测试请统一用 `127.0.0.1`，不要混用 `localhost`。确需跨站时，后端启用 HTTPS 并设 `SIB_CROSS_SITE_COOKIE=1`（`SameSite=None; Secure`）。若浏览器限制第三方 Cookie，请改用同源反向代理。
- 同源代理时保持前端地址配置为空，把 `/api/` 和 `/team/api/` 原样代理到后端，保留原始 Host，关闭 SSE 缓冲。多人使用时请同时按上文配置初始化密钥和 HTTPS Cookie。
- 分开开发可在两个终端分别运行 `npm run dev:backend`、`npm run dev:frontend`。Vite 默认代理到 `http://127.0.0.1:18423`。指定其他后端可在 `.env.local` 设置 `VITE_API_HOST`，重启 Vite 并在目标后端允许该前端来源。只从源码启动 API 用 `npm run start:backend`。

## 实现与边界

| 范围 | 当前实现 |
| --- | --- |
| 业务规则 | [src/shared/workspace.mjs](src/shared/workspace.mjs) 定义优先级、模块、环境、版本与流转。处理中的缺陷必须有主责人；开始处理时自动领取未分配事项。 |
| 接口与存储 | [HTTP 路由](src/api/http/workspace-routes.mjs)处理请求与 SSE；[工作空间服务](src/api/workspace/workspace-service.mjs)负责校验、角色限制和批量事务。属性写入检查修订号，评论独立追加。重复关注或取消关注不会重写缺陷或改变关注者顺序。 |
| 身份与同步 | [账号接口](src/api/http/accounts.mjs)管理团队账号、邀请和会话。服务端按账号裁剪可见项目并检查写入权限；SSE 仅通知刷新，客户端按游标拉取授权范围内的变更。已读时间按成员记录。 |
| 截图与日志 | [附件接口](src/api/http/attachments.mjs)支持 PNG、JPEG 和 UTF-8 的 .txt、.log，单文件最多 5 MB，每条缺陷最多 10 个、合计 20 MB。可粘贴、拖入或重试失败文件。点击文件名预览图片或纯文本，文本只显示前 64 KB，下载可取得完整原件。上传者或管理员可删除。 |
| 视图与偏好 | [视图控件](src/web/client/features/issues/view-controls.tsx) 保存范围、搜索、筛选、排序、列设置和列表或看板模式。本机视图不自动上传；账号和团队视图由服务端保存。跨端按进入页面或刷新加载。 |
| 统计与发布 | [统计逻辑](src/web/client/features/analytics/analytics.mjs) 根据缺陷历史还原每日趋势，支持 7、14、30、90 天统计。版本存在未关闭 P0 或 P1 时标记为阻塞，仅余 P2 或 P3 时待评估，无记录时不判为低风险。 |
| 并发编辑 | [缺陷详情](src/web/client/features/issues/detail.tsx) 对比基线、本地草稿和最新记录。批量操作若任一条被并发修改，整批撤销，需按最新数据重新勾选。 |

团队密码采用带随机盐的 scrypt；7 天会话默认使用 HttpOnly、SameSite=Strict Cookie，服务端只保存会话令牌和邀请码的摘要。设计参考 OWASP 的[密码存储](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)与[会话管理](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)指南。

**适合本机和受控小团队试用，不能直接公开部署。** 所有业务接口均要求登录。模块、标签和版本仍为预设项。团队空间没有邮件找回密码、企业单点登录、附件恶意内容扫描或自动备份。请保管好管理员凭据，在停服后备份数据库，不要上传敏感数据。

## 验证

```sh
npm test
npm run build
npx playwright install chromium
npm run test:ui
npm run test:split
npm run test:desktop
```

`npm test` 运行各领域的 Node 测试和[模块边界检查](src/tests/architecture/modules.test.mjs)。SQLite 用例使用内存库或临时目录。需要真实 PostgreSQL 的用例请先按[测试说明](docs/operations/postgresql.md#验证与事件契约)设置 `SIB_TEST_PG_BIN`，否则会跳过。

浏览器测试使用 `dist/` 和独立的 18424 端口，覆盖邀请与授权、双窗口交接、权限与合并、附件、个人视图、看板拖拽、批量修改、导出以及移动端布局。桌面测试使用临时端口和独立内存库，模拟系统通知投递与点击，检查从浏览器分派到桌面定位、再回传附件的流程。已安装对应 Chromium 时可省略浏览器安装命令。

`npm run test:split` 将同一套浏览器测试跑在打包的独立 API（18424）与独立静态站点（18427）上。桌面直连纯 API 的用例另用临时端口托管页面。

字体为 Inter、Noto Sans SC，图标来自 Lucide。旧设计存档中的头像来自 [UI Faces 照片集](https://randomuser.me/photos)，不再随应用发布。

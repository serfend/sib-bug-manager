# SibTrack 第八轮：五项协作能力

承接[第七轮的五个后续方向](sibtrack-experience.md)。验收以用户能完成一条可回退的业务流程为准。使用隔离数据库和合成样本，不改线上配置、不导入线上账号或业务数据。

## 使用路径

| 方向 | 入口及操作 | 关键行为 | 测试 |
| --- | --- | --- | --- |
| A [独立库授权与检索](library-access.md) | 管理员从「用例库 → 库权限」按成员授权。成员在全局搜索输入用例编号，选择库用例 | 不必规划到计划即可查到；跨库重号按库区分。只获得库权不显示源项目名称或计划。撤权清掉旧结果 | [浏览器](../../src/tests/browser/library-access.spec.ts) |
| B [执行附件脱敏](step-evidence.md) | 「执行历史 → 执行附件」，选整轮或具体步骤。遮挡截图或编辑日志，复核后上传 | 截图遮挡在本地完成；日志辅助识别常见敏感值。提缺陷时仅复制主动勾选的脱敏件。上传失败可重试，已建缺陷不重复创建 | [浏览器](../../src/tests/browser/step-evidence.spec.ts) |
| C [重复归并与撤销](duplicate-merge.md) | 「缺陷详情 → 查找重复缺陷」，选主项、核对双方及开放数变化、确认 | 不自动关闭、不搬走原评论、附件、关注和关联。双方修订号同时校验，冲突须重比。开放数和发布风险按主项统计，撤销恢复来源 | [浏览器](../../src/tests/browser/duplicate-merge.spec.ts) |
| D [团队视图与账号偏好](shared-views.md) | 「自定义视图」选择本机、账号或团队；工作台用图钉设置首页 | 共享条件，不共享结果。接收人按自己的权限重算。个人默认优先，团队变更不覆盖正在调整的筛选。首页按账号跨客户端同步 | [浏览器](../../src/tests/browser/shared-views.spec.ts) |
| E [发布前质量检查](release-check.md) | 计划设置选择目标版本，从「版本风险」展开阻塞项、关键未测、执行结果和评审明细 | 未绑定单列；只预警，不代替发布审批。进入计划或基线后支持返回原分类与页码，已消除风险按最新状态重新计算 | [浏览器](../../src/tests/browser/release-check.spec.ts)、[跨页返回](../../src/tests/browser/release-journey.spec.ts) |

## 权限及数据边界

- 库默认继承项目授权，显式库授权需独立撤回。仍为一项目一库，跨库检索要求有可登录项目，不含跨项目规划。已有计划快照归项目管理，撤销源库权限不会抹去已执行证据。
- 截图遮挡不是 OCR。上传者需要逐项复核图片和日志；删除执行附件不撤回已另行加入缺陷的副本。共享视图名称、查询文本和条件会对项目成员可见，不能放入秘密。
- 归并是同项目的可逆关系，不会伪造关闭事件。若主项版本或优先级与来源不同，确认前应核对影响；趋势按当前归并状态回算。原始记录仍能检索。
- 视图按进入或刷新同步，并非实时协同编辑。版本风险按当前项目数据计算，不等同于自动阻断发布。

## 升级与迁移

1. 备份数据库和原有附件，先在隔离副本试跑。保持前后端版本配套，不要只替换网页。新版网页会按需加载计划与报表脚本，滚动升级时应保留旧页面所引用的带哈希静态资源。
2. PostgreSQL 依序追加 12–14 号迁移，分别对应库授权、执行附件和视图。SQLite 旧项目没有授权策略时保持继承；首次启动建独立表。目标版本随计划保存，归并双方编号沿用缺陷扩展字段。
3. 跨库按[离线迁移手册](../operations/postgresql.md)执行。核对 `step_evidence`、`shared_views` 行数，验证执行附件摘要、步骤和原始历史位置、默认视图归属、归并双方引用及版本。没有对应表的旧 SQLite 仍要求目标表为空。源会话不导入。
4. [联合迁移测试](../../src/tests/postgres/postgres-import.test.mjs)在同一项目设置库拒绝、目标版本 0、失败步骤日志、重置与复测、重复归并、私有和团队视图、账号首页。先分别损坏反向归并、轮次、附件字节和偏好，验证拒绝导入；修复后真正导入、逐表核对、在 PostgreSQL 重登两账号，检查权限、取回日志、撤销归并且保留原始关联。

## 本轮结果

使用隔离副本、临时数据库和合成账号。前后端类型检查和生产构建通过。下列结果来自本轮分阶段验证，不代表已部署或与线上做过同数据集的性能对照。

| 检查 | 结果 | 覆盖范围 |
| --- | --- | --- |
| Node 测试 | 333/333，未跳过 | 含真实 PostgreSQL 临时实例、旧库升级、损坏数据拒绝及修复后迁移 |
| 双环境定向浏览器 | SQLite 14/14，PostgreSQL 14/14 | 同一批场景分别在一体服务和拆分部署运行 |
| 网页全量与修复复测 | 全量 151/152；修复后定向 48/48 | 多项目下最近访问与全部项目重复显示同一项目。按分支去重后保留原断言，复测项目切换、视图隔离、筛选、五项协作与既有体验。修复后未重跑其余用例 |
| Electron 桌面 | 5/5 | 跨项目通知定位、关闭详情后返回原项目消息中心、附件互通与热更新 |

## 复跑

先按[PostgreSQL 验证说明](../operations/postgresql.md)设置 `SIB_TEST_PG_BIN`，只指向本机 PostgreSQL 工具目录。以下命令从仓库根目录依次运行，不使用生产数据库、登录会话或外部通知。

```powershell
npm run build
npm run build:backend
node --test --test-concurrency=4 'src/tests/*/*.test.mjs'
$env:SIB_TEST_API_PORT = '19536'
$cases = 'library-access.spec.ts','step-evidence.spec.ts','duplicate-merge.spec.ts','shared-views.spec.ts','release-check.spec.ts','release-journey.spec.ts','workspace-experience.spec.ts'
npx playwright test --config=src/tests/playwright.config.ts --timeout=60000 @cases
node src/tests/fixtures/postgres-browser.mjs --timeout=60000 @cases
npx playwright test --config=src/tests/playwright.config.ts --timeout=45000
$related = 'navigation.spec.ts','views.spec.ts','collaboration.spec.ts','keyboard.spec.ts','product-model.spec.ts','reporter-filter.spec.ts','sample-filter.spec.ts','test-plans.spec.ts'
npx playwright test --config=src/tests/playwright.config.ts --timeout=30000 @cases @related
npm run test:desktop
```

两组定向浏览器验收均覆盖 8 条新增场景、上轮 5 条交互回归和 1 条账号准备流程。套件间有重叠，不宜加总作为独立功能数。

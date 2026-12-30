import { isDeepStrictEqual } from 'node:util'
import { isAdmin } from '../../shared/permissions.mjs'
import { validTagCatalog } from '../../shared/issue-tags.mjs'
import { validSourceFields } from '../../shared/defect-sources.mjs'
import { valid } from '../workspace/workspace-rules.mjs'
import { validFavorites } from '../../shared/menu-favorites.mjs'
import { transferError } from '../../shared/transfer-presets.mjs'
import { faultCatalogError } from '../../shared/fault-catalog.mjs'
import { productModelError, productModelsFor } from '../../shared/product-model.mjs'
import { storedProfileError } from '../workspace/product-models.mjs'
import { projectTree } from '../../shared/project-tree.mjs'
import { statesFor } from '../../shared/workspace.mjs'
import { validVersionCatalog, versionsFor } from '../../shared/project-versions.mjs'
import { nameError, validSharedView } from '../../shared/view-schema.mjs'
import { issueCodec } from '../workspace/issue-codec.mjs'
import { validStoredProfile } from '../workspace/defect-profile.mjs'
import { readRoleCatalog, validRoleCatalog } from '../workspace/roles.mjs'
import { validDepartmentCatalog } from '../workspace/departments.mjs'

// Identifiers are fixed by the importer, never supplied as CLI arguments.
function table(name, fields, rows, order, start) {
  const columns = fields.split(' ')
  return {
    name, rows, columns, order: order || columns[0], start,
    select: columns.map((column) => '"' + column + '"').join(','),
  }
}

async function insert(tx, source, records) {
  const params = []
  const groups = records.map((row) => '(' + source.columns.map((key) => {
    params.push(row[key])
    return '$' + params.length
  }).join(',') + ')')
  await tx.query(`INSERT INTO ${source.name}(${source.select}) VALUES ${groups.join(',')}`, params)
}

async function compare(tx, source, records) {
  const saved = await tx.all('FETCH FORWARD ' + records.length + ' FROM verification')
  if (!isDeepStrictEqual(saved, records)) {
    throw Error('PostgreSQL: ' + source.name + ' 内容核对失败')
  }
}

async function scan(tx, source, importing) {
  const batch = []
  const batchSize = ['attachments', 'step_evidence', 'team_tools', 'chat_messages', 'chat_attachments', 'moment_images'].includes(source.name) ? 1 : 200
  let count = 0
  if (!importing) {
    await tx.query(`DECLARE verification NO SCROLL CURSOR FOR
      SELECT ${source.select} FROM ${source.name} ORDER BY ${source.order}`)
  }
  const consume = importing ? insert : compare
  for (const row of source.rows(importing)) {
    const record = {}
    for (const key of source.columns) {
      const value = row[key]
      record[key] = value instanceof Uint8Array ? Buffer.from(value) : value
    }
    count++
    batch.push(record)
    if (batch.length >= batchSize) {
      await consume(tx, source, batch)
      batch.length = 0
    }
  }
  if (batch.length) await consume(tx, source, batch)
  if (!importing) {
    if (await tx.one('FETCH NEXT FROM verification')) {
      throw Error('PostgreSQL: ' + source.name + ' 行数不符')
    }
    await tx.query('CLOSE verification')
  } else if (source.start) {
    const { next } = await tx.one(`SELECT COALESCE(max(id),0)::bigint+1 AS next FROM ${source.name}`)
    const restart = Math.max(next, source.start)
    if (!Number.isSafeInteger(restart)) throw Error('PostgreSQL: ID 超出安全范围')
    await tx.query(`ALTER TABLE ${source.name} ALTER COLUMN id RESTART WITH ${restart}`)
  }
  return count
}

function verifyBaselines(sqlite, projects, tables) {
  const validId = (id) => Number.isSafeInteger(id) && id > 0
  const timestamp = (time) => Number.isSafeInteger(time) && time >= 0
  const text = (value, limit) => typeof value === 'string' && value.length <= limit
  const version = tables && sqlite.prepare('SELECT data FROM library_versions WHERE project=? AND id=? AND version=?')
  for (const project of projects) {
    if (project.baselines === undefined) continue
    if (!Array.isArray(project.baselines)) throw Error('PostgreSQL: 测试基线无效')
    const ids = new Set()
    const names = new Set()
    for (const b of project.baselines) {
      if (!validId(b?.id) || ids.has(b.id) || !text(b.name, 128) || !b.name.trim() || names.has(b.name.trim()) ||
          !text(b.description, 1000) || !validId(b.owner) || !validId(b.reviewer) || !timestamp(b.created) ||
          !project.testPlans?.some((plan) => plan.id === b.planId) || !text(b.planName, 256) ||
          !Array.isArray(b.items) || !b.items.length || b.items.length > 500 || !Array.isArray(b.decisions)) {
        throw Error('PostgreSQL: 测试基线信息无效')
      }
      ids.add(b.id)
      names.add(b.name.trim())
      const pending = new Set()
      for (const item of b.items) {
        // Never compare with the current plan or latest head: both may have moved on.
        const row = version && validId(item?.id) && validId(item.version) && version.get(project.id, item.id, item.version)
        if (!row || pending.has(item.id) || !isDeepStrictEqual(item, JSON.parse(row.data))) {
          throw Error('PostgreSQL: 测试基线与冻结的库版本不一致')
        }
        pending.add(item.id)
      }
      for (const decision of b.decisions) {
        if (!pending.delete(decision?.sourceId) || decision.user !== b.reviewer || !timestamp(decision.time) ||
            !['通过', '驳回'].includes(decision.result) || !text(decision.comment, 1000) ||
            (decision.result === '驳回' && !decision.comment.trim())) {
          throw Error('PostgreSQL: 测试基线评审记录无效')
        }
      }
      const completed = b.completed !== undefined
      if ((completed && (pending.size || !timestamp(b.completed))) || b.rev !== 1 + b.decisions.length + Number(completed)) {
        throw Error('PostgreSQL: 测试基线评审进度或修订号不一致')
      }
    }
  }
}

function librarySources(sqlite, projects) {
  const tables = sqlite.prepare(`SELECT count(*) AS n FROM sqlite_schema
    WHERE type='table' AND name IN ('library_versions','library_cases')`).get().n
  // A pre-library source is read-only and has neither table. Still verify an empty target.
  if (tables === 1) throw Error('PostgreSQL: 用例库表不完整')
  const revisions = new Map()
  if (tables) {
    for (const { project, n } of sqlite.prepare('SELECT project,count(*) AS n FROM library_versions GROUP BY project').iterate()) {
      revisions.set(project, n)
    }
    const invalid = sqlite.prepare(`SELECT 1 FROM (
        SELECT project,id,max(version) AS latest,count(*) AS n FROM library_versions GROUP BY project,id
      ) v LEFT JOIN library_cases c USING(project,id)
      WHERE c.version IS NULL OR c.version<>v.latest OR v.latest<>v.n LIMIT 1`).get()
    if (invalid) throw Error('PostgreSQL: 用例库版本链与索引不一致')
  }
  for (const project of projects) {
    if ((project.libraryRev ?? 0) !== (revisions.get(project.id) ?? 0)) {
      throw Error('PostgreSQL: 用例库修订号与版本数不一致')
    }
    revisions.delete(project.id)
  }
  if (revisions.size) throw Error('PostgreSQL: 用例库缺少所属项目')
  verifyBaselines(sqlite, projects, tables)
  function* versions() {
    if (!tables) return
    const rows = sqlite.prepare(`SELECT v.*,c.version AS latest,c.code,c.title,c.module
      FROM library_versions v JOIN library_cases c USING(project,id) ORDER BY v.project,v.id,v.version`)
    for (const row of rows.iterate()) {
      let item
      try {
        item = JSON.parse(row.data)
      } catch {
        throw Error('PostgreSQL: 用例版本 JSON 无效')
      }
      if (item?.id !== row.id || item.version !== row.version || typeof item.code !== 'string' ||
          item.code.trim().toLowerCase() !== row.code || (row.version === row.latest &&
            (typeof item.title !== 'string' || item.title.toLowerCase() !== row.title || item.module !== row.module))) {
        throw Error('PostgreSQL: 用例版本内容与索引不一致')
      }
      yield row
    }
  }
  return [
    table('library_versions', 'project id version data', versions, 'project,id,version'),
    table('library_cases', 'project id version code title module', () => tables
      ? sqlite.prepare('SELECT * FROM library_cases ORDER BY project,id').iterate() : [], 'project,id'),
  ]
}

function viewSource(sqlite, projects, members) {
  const exists = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='shared_views'").get()
  const accounts = new Set(members.map((member) => member.id))
  function valid(row) {
    const data = JSON.parse(row.payload)
    if (row.member !== 0 && !accounts.has(row.member)) return false
    if (row.project === 0) return row.member !== 0 && ['today', 'issues'].includes(data.home) &&
      (data.favorites === undefined || validFavorites(data.favorites))
    const project = projects.get(row.project)
    if (!project || !Array.isArray(data.views) || data.views.length > 50) return false
    if (data.transfers !== undefined && (!row.member || transferError(data.transfers, project) ||
        data.transfers.some(item => item.id > row.rev))) return false
    const seen = new Set()
    for (const entry of data.views) {
      if (!entry.id || typeof entry.id !== 'string' || seen.has(entry.id) ||
          nameError(entry.name, data.views, entry.id) || !validSharedView(entry.view, project)) return false
      seen.add(entry.id)
    }
    return data.defaultId === null || seen.has(data.defaultId)
  }
  function* views() {
    if (!exists) return
    for (const row of sqlite.prepare('SELECT * FROM shared_views ORDER BY project,member').iterate()) {
      let accepted
      try {
        accepted = valid(row)
      } catch {
        // Never report private query text from a malformed payload.
        accepted = false
      }
      if (!accepted) throw Error('PostgreSQL: 共享视图或账号偏好无效')
      yield row
    }
  }
  return table('shared_views', 'project member rev payload', views, 'project,member')
}

export function directorySources(sqlite) {
  const get = (key) => JSON.parse(sqlite.prepare('SELECT data FROM workspace WHERE key=?').get(key).data)
  const members = get('members')
  const projects = get('projects')
  const accounts = sqlite.prepare('SELECT count(*) AS n FROM accounts').get().n
  if (!accounts || accounts !== members.length || !Array.isArray(projects) ||
      (!projects.length && !members.some(isAdmin)) ||
      members.some((m) => !Array.isArray(m.projects))) {
    throw Error('PostgreSQL: 只允许导入已初始化且账号完整的 SQLite 团队库')
  }
  const tree = projectTree(projects)
  if (tree.length !== projects.length) {
    throw Error('PostgreSQL: 项目层级无效')
  }
  // Project configuration is stored in columns; issues carry immutable copies in extra.
  const byId = new Map(projects.map((project) => [project.id, project]))
  const faults = sqlite.prepare("SELECT data FROM workspace WHERE key='faultCatalog'").get()
  const roleCatalog = sqlite.prepare("SELECT data FROM workspace WHERE key='roleCatalog'").get()
  if (roleCatalog && !validRoleCatalog(readRoleCatalog(roleCatalog.data), members)) {
    throw Error('PostgreSQL: 角色配置或成员角色无效')
  }
  const menuCatalog = sqlite.prepare("SELECT data FROM workspace WHERE key='menuCatalog'").get()
  const departments = sqlite.prepare("SELECT data FROM workspace WHERE key='departmentCatalog'").get()
  if (departments && !validDepartmentCatalog(JSON.parse(departments.data), members)) {
    throw Error('PostgreSQL: 部门配置无效')
  }
  if (faults && faultCatalogError(JSON.parse(faults.data), new Set(byId.keys()))) {
    throw Error('PostgreSQL: 故障分类配置无效')
  }
  const memberIds = new Set(members.map((m) => String(m.id)))
  for (const { workflow, defectProfile, defectSources, knowledge, libraryPolicy, testPlans, tagCatalog, productModels, productModelProfiles, versionCatalog } of projects) {
    if (knowledge !== undefined && (!Number.isSafeInteger(knowledge?.rev) || knowledge.rev < 1 ||
        !Array.isArray(knowledge.items) || knowledge.items.length > 300 ||
        knowledge.items.some(row => !Number.isSafeInteger(row?.id) || row.id < 1 || row.id > knowledge.rev ||
          !valid(row.title, 120) || !valid(row.detail, 3000) || !Number.isSafeInteger(row.editor) || !Number.isFinite(row.updated)) ||
        new Set(knowledge.items.map(row => row.id)).size !== knowledge.items.length)) {
      throw Error('PostgreSQL: 知识库无效')
    }
    if (defectSources !== undefined && (!Array.isArray(defectSources) || defectSources.some((row, index) =>
      !validSourceFields(row) || !['design', 'complaint'].includes(row.type) || row.id !== index + 1 ||
      !Number.isSafeInteger(row.rev) || row.rev < 1 || !Number.isSafeInteger(row.reporter)))) {
      throw Error('PostgreSQL: 缺陷来源无效')
    }
    if (productModels !== undefined && (!Array.isArray(productModels) || new Set(productModels).size !== productModels.length ||
        productModels.some((m) => !m || productModelError(m) || m !== m.trim()))) {
      throw Error('PostgreSQL: 产品型号目录无效')
    }
    if (productModelProfiles !== undefined) {
      const models = new Set(productModelsFor({ productModels }))
      if (!productModelProfiles || typeof productModelProfiles !== 'object' || Array.isArray(productModelProfiles) ||
          Object.entries(productModelProfiles).some(([name, profile]) => !models.has(name) || storedProfileError(profile))) {
        throw Error('PostgreSQL: 产品型号资料无效')
      }
    }
    if (tagCatalog !== undefined && !validTagCatalog(tagCatalog)) throw Error('PostgreSQL: 标签目录无效')
    if (versionCatalog !== undefined && !validVersionCatalog(versionCatalog)) throw Error('PostgreSQL: 版本目录无效')
    const versions = versionsFor(versionCatalog).items
    for (const plan of testPlans ?? []) {
      const version = plan.details?.targetVersion
      if (version != null && (!Number.isInteger(version) || !versions[version])) {
        throw Error('PostgreSQL: 测试计划目标版本无效')
      }
    }
    if (libraryPolicy !== undefined && (!Number.isSafeInteger(libraryPolicy?.rev) || libraryPolicy.rev < 1 ||
        !libraryPolicy.grants || typeof libraryPolicy.grants !== 'object' || Array.isArray(libraryPolicy.grants) ||
        Object.entries(libraryPolicy.grants).some(([id, level]) =>
          !memberIds.has(id) || !['none', 'read', 'maintain'].includes(level)))) {
      throw Error('PostgreSQL: 用例库授权无效')
    }
    if (!statesFor(workflow).length) throw Error('PostgreSQL: 项目工作流无效')
    if (defectProfile !== undefined && defectProfile !== 'gsx') throw Error('PostgreSQL: 项目缺陷模板无效')
  }
  // Both directions must describe the same project-local pairs. Retain only linked IDs.
  const forward = new Map()
  const reverse = new Map()
  const invalidMerge = () => { throw Error('PostgreSQL: 缺陷归并关系不一致') }
  for (const row of sqlite.prepare('SELECT * FROM issues').iterate()) {
    const issue = issueCodec.issueFrom(row)
    const project = byId.get(row.project)
    if (!project || project.workflow !== issue.workflow || !statesFor(issue.workflow)[issue.state]) {
      throw Error('PostgreSQL: 缺陷状态或工作流与项目不一致')
    }
    if (!validStoredProfile(issue, project.defectProfile)) throw Error('PostgreSQL: 缺陷字段与项目模板不一致')
    if (issue.sourceIds !== undefined && (!Array.isArray(issue.sourceIds) ||
        new Set(issue.sourceIds).size !== issue.sourceIds.length ||
        issue.sourceIds.some(id => !Number.isSafeInteger(id) || !project.defectSources?.[id - 1]))) {
      throw Error('PostgreSQL: 缺陷来源关联无效')
    }
    if (issue.duplicateOf !== undefined) {
      if (issue.duplicateSources !== undefined || !Number.isSafeInteger(issue.duplicateOf)) invalidMerge()
      forward.set(issue.id, { project: issue.project, primary: issue.duplicateOf })
    }
    if (issue.duplicateSources !== undefined) {
      if (!Array.isArray(issue.duplicateSources)) invalidMerge()
      for (const id of issue.duplicateSources) {
        if (reverse.has(id)) invalidMerge()
        reverse.set(id, { project: issue.project, primary: issue.id })
      }
    }
  }
  if (!isDeepStrictEqual(forward, reverse)) invalidMerge()
  return [
    // Parents may have newer IDs than their children. Insert parent-first across
    // batch boundaries, but compare in the same ID order as the SQL cursor.
    table('projects', 'id name parentId testPlans libraryRev libraryPolicy workflow defectProfile baselines tagCatalog productModels productModelProfiles versionCatalog defectSources knowledge', (importing) => {
      const rows = importing ? tree.map(({ project }) => project) : projects
      return rows.map((p) => ({ ...p, parentId: p.parentId ?? null,
        tagCatalog: p.tagCatalog ? JSON.stringify(p.tagCatalog) : null,
        defectSources: p.defectSources ? JSON.stringify(p.defectSources) : null,
        knowledge: p.knowledge ? JSON.stringify(p.knowledge) : null,
        versionCatalog: p.versionCatalog ? JSON.stringify(p.versionCatalog) : null,
        productModels: p.productModels ? JSON.stringify(p.productModels) : null,
        productModelProfiles: p.productModelProfiles ? JSON.stringify(p.productModelProfiles) : null,
        testPlans: p.testPlans ? JSON.stringify(p.testPlans) : null, libraryRev: p.libraryRev ?? null,
        libraryPolicy: p.libraryPolicy ? JSON.stringify(p.libraryPolicy) : null,
        workflow: p.workflow ?? null, defectProfile: p.defectProfile ?? null,
        baselines: p.baselines ? JSON.stringify(p.baselines) : null }))
    }, 'id', 1),
    ...librarySources(sqlite, projects),
    table('fault_catalog', 'singleton data', () => faults ? [{ singleton: true, data: faults.data }] : []),
    table('role_catalog', 'singleton data', () => roleCatalog ? [{ singleton: true, data: roleCatalog.data }] : []),
    table('menu_catalog', 'singleton data', () => menuCatalog ? [{ singleton: true, data: menuCatalog.data }] : []),
    table('department_catalog', 'singleton data', () => departments ? [{ singleton: true, data: departments.data }] : []),
    table('members', 'id name role workspace readOnly issueRules avatar', () =>
      members.map((m) => ({ ...m, workspace: m.workspace === true, avatar: m.avatar ?? null,
        readOnly: m.readOnly ?? null, issueRules: m.issueRules ?? null })), 'id', 100001),
    table('member_projects', 'member project position', () =>
      members.flatMap(({ id, projects }) => projects.map((project, position) => ({ member: id, project, position }))),
      'member,position'),
    table('accounts', 'member login salt hash disabled profile avatar_png', function* () {
      // SQLite teams created before login suspension have no disabled column.
      for (const row of sqlite.prepare('SELECT * FROM accounts ORDER BY member').iterate()) {
        yield { ...row, disabled: !!row.disabled, profile: row.profile ? JSON.parse(row.profile) : null,
          avatar_png: row.avatar_png ?? null }
      }
    }),
    table('login_history', 'id member time method result ip device', function* () {
      if (sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='login_history'").get())
        yield* sqlite.prepare('SELECT * FROM login_history ORDER BY id').iterate()
    }, 'id', 1),
    table('invites', 'id digest project role expires invitee login', function* () {
      for (const row of sqlite.prepare('SELECT * FROM invites ORDER BY id').iterate()) {
        yield { invitee: null, login: null, ...row }
      }
    }, 'id', 1),
    table('seen', 'member time', () => sqlite.prepare('SELECT * FROM seen ORDER BY member').iterate()),
    viewSource(sqlite, byId, members),
  ]
}

export async function transfer(db, sources, importing) {
  return (importing ? db.write : db.read)(async (tx) => {
    if (importing) {
      await tx.query('SELECT pg_advisory_xact_lock(1936286324, 2)')
      const tables = [...sources.map((s) => s.name), 'sessions']
      await tx.query('LOCK TABLE ' + tables.join(',') + ' IN ACCESS EXCLUSIVE MODE')
      for (const name of tables) {
        if (await tx.one('SELECT 1 FROM ' + name + ' LIMIT 1')) {
          throw Error('PostgreSQL: 目标非空，拒绝覆盖或合并')
        }
      }
      for (const source of sources) await scan(tx, source, true)
    }
    const counts = {}
    for (const source of sources) counts[source.name] = await scan(tx, source, false)
    return counts
  })
}

export { table }

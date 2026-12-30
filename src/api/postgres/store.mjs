// @ts-check
/** @import { FaultCatalog, Issue, LibraryQuery, LibrarySearch, Member, MenuCatalog, Project } from '../../shared/workspace-types.js' */
/** @import { IssueEvent, Mutation, MutationResult } from '../workspace/repository.js' */
/** @import { Transaction } from './transaction.js' */
import { applyWorkspaceChange, readWorkspace } from '../workspace/workspace-service.mjs'
import { maxIssueTargets } from '../workspace/issue-service.mjs'
import { committedChange } from '../sync/workspace-sync.mjs'
import { check, checkChange } from '../workspace/workspace-rules.mjs'
import { isAdmin } from '../../shared/permissions.mjs'
import { requireLibrary } from '../workspace/library-access.mjs'
import { openPostgres } from './connection.mjs'
import { eventTransport, founder, members, projects, requireSession, roleCatalog, teamWriter } from './team.mjs'
import { postgresAccounts } from './accounts.mjs'
import { postgresMail } from './mail.mjs'
import { postgresModel } from './model.mjs'
import { postgresLogs } from '../logs/storage.mjs'
import { postgresHistory } from '../monitor/history.mjs'
import { postgresSharedViews } from './shared-views.mjs'
import { postgresTools } from './team-tools.mjs'
import { postgresChat } from './chat.mjs'
import { postgresCalendar, postgresHolidays } from './calendar.mjs'
import { postgresMoments } from './moments.mjs'
import { postgresAttachments } from './attachments.mjs'
import { postgresStepEvidence } from './step-evidence.mjs'
import { appendHistory, loadIssues, saveChanges } from './issues.mjs'
import { issueCodec } from '../workspace/issue-codec.mjs'
import { deliverReminders } from '../workspace/suspension.mjs'
import { libraryPage, librarySearch, loadLibrary, testData } from './library.mjs'

/** @param {Transaction} tx @param {number} id */
async function getSeen(tx, id) {
  /** @type {{ time: number } | undefined} */
  const row = await tx.one('SELECT time FROM seen WHERE member=$1', [id])
  return row?.time
}

/** @param {Transaction} tx @returns {Promise<FaultCatalog | undefined>} */
async function loadFaultCatalog(tx) {
  /** @type {{ data: string } | undefined} */
  const row = await tx.one('SELECT data FROM fault_catalog')
  return row && JSON.parse(row.data)
}

/** @param {Transaction} tx @returns {Promise<MenuCatalog | undefined>} */
async function loadMenuCatalog(tx) {
  /** @type {{ data: string } | undefined} */
  const row = await tx.one('SELECT data FROM menu_catalog')
  return row && JSON.parse(row.data)
}

/** @param {Transaction} tx @param {Member} actor @param {Issue[]} issues */
async function snapshot(tx, actor, issues) {
  const definitions = await roleCatalog(tx)
  const users = await members(tx, definitions ?? null)
  /** @type {{ member: number; login: string }[]} */
  const accounts = await tx.all('SELECT member,login FROM accounts')
  const items = await projects(tx)
  const seen = await getSeen(tx, actor.id)
  const founderId = isAdmin(actor) ? await founder(tx) : undefined
  const catalog = await loadFaultCatalog(tx)
  const menus = await loadMenuCatalog(tx)
  return readWorkspace({
    getMenuCatalog: () => menus,
    getFaultCatalog: () => catalog,
    getRoleCatalog: () => definitions,
    getFounder: () => founderId,
    getMembers: () => users,
    getMemberLogins: () => new Map(accounts.map(row => [row.member, row.login])),
    getProjects: () => items,
    listIssues: () => issues,
  }, actor, { [actor.id]: seen })
}

/** @param {Transaction} tx @param {Member} actor */
async function syncSource(tx, actor) {
  /** @type {{ revision: number; cursor_key: Buffer } | undefined} */
  const settings = await tx.one('SELECT revision,cursor_key FROM settings')
  if (!settings) throw Error('PostgreSQL: 工作区设置缺失')
  return {
    head: settings.revision,
    key: settings.cursor_key,
    /** @param {number} since */
    changesSince: (since) => tx.all(
      'SELECT change FROM workspace_changes WHERE revision>$1 ORDER BY revision', [since]),
    metadata: () => snapshot(tx, actor, []),
    /** @param {Member} _ @param {number} before @param {number} limit */
    page: (_, before, limit) => loadIssues(tx, actor, { before, limit }),
    /** @param {number} id */
    getSeen: (id) => getSeen(tx, id),
    /** @param {number[]} ids */
    getIssues: (ids) => loadIssues(tx, actor, { ids }),
  }
}

// Use the synchronous domain service as a unit of work inside an async transaction.
// Only load the requested targets (without old events), and flush only changed rows.
/**
 * @param {Transaction} tx
 * @param {Mutation} input
 * @param {string} session
 * @param {boolean} directory
 * @param {IssueEvent[]} [events]
 * @returns {Promise<MutationResult>}
 */
async function mutate(tx, input, session, directory, events) {
  const actor = await requireSession(tx, session)
  check(actor.id === input.actor, '登录身份已变化，请刷新页面', 409)
  const { kind } = input
  // Reject before locking issues or consuming a non-transactional sequence value.
  checkChange(actor, kind)
  const create = kind === 'create'
  const linking = kind === 'edit' && (input.fields?.testLink !== undefined || input.fields?.testLinks !== undefined ||
    input.fields?.sourceLink !== undefined)
  const catalogEdit = kind === 'edit' && (input.fields?.tags !== undefined || input.fields?.version !== undefined)
  const choosingModel = (kind === 'edit' && input.fields?.productModel !== undefined) ||
    (kind === 'archivePlan' && input.plan?.productModel !== undefined)
  const items = directory || create || linking || catalogEdit || choosingModel ? await projects(tx) : []
  const founderId = kind === 'addProductModel' || kind === 'manageProductModel' ? await founder(tx) : undefined
  let library
  if (kind === 'testLibrary') {
    const project = items.find((p) => p.id === input.project)
    requireLibrary(actor, project, input)
    if (project && input.action !== 'access') library = await loadLibrary(tx, project.id, input)
  }
  const targets = kind === 'edit' || kind === 'duplicate' || kind === 'archivePlan' || kind === 'watch' || kind === 'comment'
    ? input.targets : []
  const ids = Array.isArray(targets) && targets.length <= maxIssueTargets
    ? targets.map((t) => t?.id).filter(Number.isSafeInteger) : []
  const locked = await loadIssues(tx, actor, { ids, lock: true })
  // A completed issue may still name someone who has since lost project access.
  const assigning = (create || kind === 'edit') &&
    (input.fields?.owner || input.fields?.owners !== undefined || input.fields?.tester !== undefined)
  const assigningCase = kind === 'testPlan' && (
    (input.action === 'saveCase' && input.fields?.assignee != null) ||
    (input.action === 'bulk' && input.patch?.assignee != null)
  )
  const verifyOwner = kind === 'edit' && input.fields?.state !== undefined && input.fields.state !== 3 &&
    locked.some((issue) => issue.state !== input.fields.state && issue.owner && (issue.owners || issue.owner !== actor.id))
  const maintaining = kind === 'testLibrary' && (input.action === 'save' || input.action === 'access')
  const planning = kind === 'testPlan' && ['create', 'settings', 'copy'].includes(input.action)
  const reviewing = kind === 'baseline' && input.action === 'freeze'
  const mentioning = events && kind === 'comment' && typeof input.text === 'string' && input.text.includes('@')
  const users = assigning || assigningCase || verifyOwner || maintaining || planning || reviewing || mentioning || kind === 'defectSource'
    ? await members(tx) : [actor]
  const byId = new Map(locked.map((issue) => [issue.id, issue]))
  /** @type {{ id: number } | undefined} */
  const next = create ? await tx.one("SELECT nextval(pg_get_serial_sequence('issues','id')) AS id") : undefined
  /** @type {Map<number, Issue>} */
  const dirty = new Map()
  const catalog = kind === 'fault' ? await loadFaultCatalog(tx) : undefined
  const menus = kind === 'menu' ? await loadMenuCatalog(tx) : undefined
  /** @type {{ seen?: number; project?: Project; fault?: FaultCatalog; menus?: MenuCatalog }} */
  const pending = {}
  const result = applyWorkspaceChange({
    getMenuCatalog: () => menus,
    saveMenuCatalog: (value) => { pending.menus = value },
    getFaultCatalog: () => catalog,
    saveFaultCatalog: (fault) => { pending.fault = fault },
    getFounder: () => founderId,
    library: library?.writer,
    getMembers: () => users,
    getProjects: () => items,
    nextIssueId() {
      if (!next) throw Error('PostgreSQL: 未分配缺陷编号')
      return next.id
    },
    getIssue: (id) => byId.get(id),
    saveIssue: (issue) => dirty.set(issue.id, issue),
    saveProjects: (list) => {
      pending.project = kind === 'project' ? list.at(-1) : list.find((p) => p.id === input.project)
    },
    setSeen: (_, time) => { pending.seen = time },
  }, input, Date.now(), events)
  const { seen, project } = pending
  if (pending.menus) {
    await tx.query('INSERT INTO menu_catalog(data) VALUES ($1) ON CONFLICT(singleton) DO UPDATE SET data=excluded.data',
      [JSON.stringify(pending.menus)])
  }
  if (pending.fault) {
    await tx.query('INSERT INTO fault_catalog(data) VALUES ($1) ON CONFLICT(singleton) DO UPDATE SET data=excluded.data',
      [JSON.stringify(pending.fault)])
  }
  if (seen !== undefined) {
    await tx.query(`INSERT INTO seen(member,time) VALUES ($1,$2)
      ON CONFLICT(member) DO UPDATE SET time=greatest(seen.time,excluded.time)`, [actor.id, seen])
  }
  if (project && kind === 'project') {
    /** @type {{ id: number } | undefined} */
    const created = await tx.one(`INSERT INTO projects(name,"parentId",workflow,"defectProfile")
      VALUES ($1,$2,$3,$4) RETURNING id`,
      [project.name, project.parentId ?? null, project.workflow ?? null, project.defectProfile ?? null])
    if (!created) throw Error('PostgreSQL: 未分配项目编号')
    return created.id
  }
  if (project && kind === 'testLibrary' && input.action === 'access') {
    await tx.query('UPDATE projects SET "libraryPolicy"=$2 WHERE id=$1', [project.id, JSON.stringify(project.libraryPolicy)])
  } else if (project && kind === 'testLibrary' && input.action === 'save') {
    check(library, '用例库存储不可用', 503)
    await library.flush()
    await tx.query('UPDATE projects SET "libraryRev"=$2 WHERE id=$1', [project.id, project.libraryRev])
  } else if (project && kind === 'knowledge') {
    await tx.query('UPDATE projects SET knowledge=$2 WHERE id=$1', [project.id, JSON.stringify(project.knowledge)])
  } else if (project && kind === 'defectSource') {
    await tx.query('UPDATE projects SET "defectSources"=$2 WHERE id=$1', [project.id, JSON.stringify(project.defectSources)])
  } else if (project && kind === 'tag') {
    await tx.query('UPDATE projects SET "tagCatalog"=$2 WHERE id=$1', [project.id, JSON.stringify(project.tagCatalog)])
  } else if (project && kind === 'version') {
    await tx.query('UPDATE projects SET "versionCatalog"=$2 WHERE id=$1', [project.id, JSON.stringify(project.versionCatalog)])
  } else if (project && (kind === 'addProductModel' || kind === 'manageProductModel')) {
    await tx.query('UPDATE projects SET "productModels"=$2,"productModelProfiles"=$3 WHERE id=$1',
      [project.id, JSON.stringify(project.productModels), JSON.stringify(project.productModelProfiles)])
  } else if (project && kind === 'baseline' && input.action !== 'plan') {
    await tx.query('UPDATE projects SET baselines=$2 WHERE id=$1', [project.id, JSON.stringify(project.baselines)])
  } else if (project && (kind === 'testPlan' || kind === 'testLibrary' || kind === 'baseline')) {
    await tx.query('UPDATE projects SET "testPlans"=$2 WHERE id=$1', [project.id, JSON.stringify(project.testPlans)])
  } else if (project) await tx.query('UPDATE projects SET name=$2,"parentId"=$3 WHERE id=$1',
    [project.id, project.name, project.parentId ?? null])
  for (const issue of dirty.values()) await saveChanges(tx, issue, input)
  return result
}

/** @param {string} url */
export async function openTeamPostgres(url) {
  const db = await openPostgres(url)
  const write = teamWriter(db)
  try {
    return {
      accounts: postgresAccounts(db),
      mail: postgresMail(db),
      model: postgresModel(db),
      logs: postgresLogs(db),
      resourceHistory: postgresHistory(db),
      sharedViews: postgresSharedViews(db),
      teamTools: postgresTools(db),
      chat: postgresChat(db),
      calendar: postgresCalendar(db),
      holidays: postgresHolidays(db),
      moments: postgresMoments(db),
      attachments: await postgresAttachments(db),
      stepEvidence: postgresStepEvidence(db),
      eventTransport: eventTransport(db),
      wakeSuspensions: (now = Date.now()) => write(async tx => {
        /** @type {import('../workspace/repository.js').IssueRow[]} */
        const rows = await tx.all(`SELECT * FROM issues WHERE extra LIKE '%"suspension":%'
          AND (extra::json->'suspension'->>'next')::bigint <= $1 AND extra::json->>'duplicateOf' IS NULL
          ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED`, [now])
        if (!rows.length) return []
        const users = await members(tx)
        const ids = []
        for (const row of rows) {
          const issue = issueCodec.issueFrom(row)
          if (!deliverReminders(issue, users, now)) continue
          await tx.query('UPDATE issues SET extra=$2 WHERE id=$1', [issue.id, issueCodec.issueExtra(issue)])
          await appendHistory(tx, issue.id, issue.history)
          ids.push(issue.id)
        }
        return ids
      }, { changed: ids => ids.length > 0, change: issues => ({ issues }) }),
      close: db.close,
      /** @param {Member | undefined} _actor @param {string} session */
      snapshot: (_actor, session) => db.read(async (/** @type {Transaction} */ tx) => {
        const actor = await requireSession(tx, session)
        return snapshot(tx, actor, await loadIssues(tx, actor))
      }),
      /** @param {Member} actor @param {LibraryQuery} query @param {string} [session] */
      libraryPage: (actor, query, session) => db.read((/** @type {Transaction} */ tx) =>
        libraryPage(tx, actor, query, session)),
      /** @param {Member} actor @param {LibrarySearch} query @param {string} [session] */
      librarySearch: (actor, query, session) => db.read((/** @type {Transaction} */ tx) =>
        librarySearch(tx, actor, query, session)),
      /** @param {Member} actor @param {import('../../shared/workspace-types.js').TestImport} input
       * @param {string} session @param {boolean} commit */
      testData: (actor, input, session, commit) => {
        const work = (/** @type {Transaction} */ tx) => testData(tx, actor, input, session, commit)
        return commit ? write(work, { directory: true }) : db.read(work)
      },
      /**
       * @param {ReturnType<typeof import('../sync/workspace-sync.mjs').createWorkspaceSync>} sync
       * @param {{ cursor?: string; limit?: string }} query
       * @param {string} session
       */
      sync: (sync, query, session) => db.read(async (/** @type {Transaction} */ tx) => {
        const actor = await requireSession(tx, session)
        return sync.read(actor, query, await syncSource(tx, actor))
      }),
      /** @param {Mutation} input @param {string} session @param {IssueEvent[]} [events] */
      mutate(input, session, events) {
        const directory = ['project', 'rename', 'addProductModel', 'manageProductModel', 'tag', 'fault', 'menu', 'version',
          'defectSource', 'knowledge', 'testPlan', 'testLibrary', 'baseline'].includes(input.kind)
        return write((tx) => mutate(tx, input, session, directory, events), {
          directory, change: (result) => committedChange(input, result),
        })
      },
    }
  } catch (error) {
    await db.close()
    throw error
  }
}

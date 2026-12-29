// @ts-check
/** @import { LibraryPage, LibraryQuery, LibrarySearch, LibraryVersion, Member } from '../../shared/workspace-types.js' */
/** @import { Mutation, WorkspaceWriter } from '../workspace/repository.js' */
/** @import { Transaction } from './transaction.js' */
import { libraryResults, readableLibraries, requireLibrary, searchTerms } from '../workspace/library-access.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { requireSession } from './team.mjs'

const current = 'FROM library_cases c JOIN library_versions v USING (project,id,version)'

/** @param {Transaction} tx @param {Member} actor @param {string | undefined} session */
async function libraryMember(tx, actor, session) {
  check(session, '登录已失效，请重新登录', 401)
  const member = await requireSession(tx, session)
  check(member.id === actor?.id, '登录身份已变化，请刷新页面', 401)
  return member
}

/** @param {Transaction} tx @param {number} [project] */
async function scopes(tx, project) {
  /** @type {{ id: number; libraryPolicy: string | null }[]} */
  const rows = await tx.all('SELECT id,NULL AS "libraryPolicy" FROM projects' +
    (project === undefined ? '' : ' WHERE id=$1::bigint'), project === undefined ? [] : [project])
  return rows.map(({ id, libraryPolicy }) => ({ id, libraryPolicy: libraryPolicy ? JSON.parse(libraryPolicy) : undefined }))
}

/** @param {Transaction} tx @param {Member} actor @param {LibrarySearch} query @param {string} [session] */
export async function librarySearch(tx, actor, query, session) {
  const member = await libraryMember(tx, actor, session)
  const projects = readableLibraries(member, await scopes(tx))
  const { term, words, current, limit, offset } = searchTerms(query)
  const match = words.map((_, i) =>
    `(strpos(code,$${i + 6})>0 OR strpos(title,$${i + 6})>0)`).join(' AND ')
  /** @type {{ project: number; data: string }[]} */
  const rows = await tx.all(`WITH hits AS (
    SELECT project,id,version, CASE WHEN code=$1 THEN 0 WHEN title=$1 THEN 1 ELSE 2 END AS rank,
      (project=$2::bigint) AS preferred FROM library_cases
    WHERE project=ANY($3::int[]) AND ${match}
    ORDER BY rank,preferred DESC,id DESC,project LIMIT $4 OFFSET $5
  ) SELECT hits.project,v.data FROM hits JOIN library_versions v USING(project,id,version)
    ORDER BY hits.rank,hits.preferred DESC,hits.id DESC,hits.project`, [term, current, projects, limit, offset, ...words])
  return libraryResults(rows)
}

/**
 * Called under the directory write lock. Only the requested heads enter the synchronous service.
 * @param {Transaction} tx
 * @param {number} project
 * @param {Extract<Mutation, { kind: 'testLibrary' }>} input
 */
export async function loadLibrary(tx, project, input) {
  const ids = input.action === 'plan' && Array.isArray(input.items) && input.items.length <= 100
    ? input.items.map((ref) => ref?.id).filter(Number.isSafeInteger)
    : input.action === 'save' && input.id !== undefined && Number.isSafeInteger(input.id) ? [input.id] : []
  const code = input.action === 'save' && input.id === undefined && typeof input.fields?.code === 'string'
    ? input.fields.code.trim().toLowerCase() : null
  /** @type {{ data: string }[]} */
  const rows = await tx.all(`SELECT v.data ${current}
    WHERE c.project=$1 AND (c.id=ANY($2::bigint[]) OR c.code=$3)`, [project, ids, code])
  /** @type {LibraryVersion[]} */
  const cases = rows.map((row) => JSON.parse(row.data))
  /** @type {LibraryVersion[]} */
  const pending = []
  /** @type {NonNullable<WorkspaceWriter['library']>} */
  const writer = {
    latest: (id) => cases.find((item) => item.id === id),
    byCode: (value) => cases.find((item) => item.code.trim().toLowerCase() === value.trim().toLowerCase()),
    append: (item) => pending.push(item),
  }
  async function flush() {
    for (const item of pending) {
      await tx.query('INSERT INTO library_versions(project,id,version,data) VALUES ($1,$2,$3,$4)',
        [project, item.id, item.version, JSON.stringify(item)])
      await tx.query(`INSERT INTO library_cases(project,id,version,code,title,module) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (project,id) DO UPDATE SET
          version=excluded.version, title=excluded.title, module=excluded.module`,
      [project, item.id, item.version, item.code.trim().toLowerCase(), item.title.toLowerCase(), item.module])
    }
  }
  return { writer, flush }
}

/** @param {Transaction} tx @param {Member} actor @param {LibraryQuery} query @param {string} [session] @returns {Promise<LibraryPage>} */
export async function libraryPage(tx, actor, { project, id, q, module, children, page, size }, session) {
  const member = await libraryMember(tx, actor, session)
  requireLibrary(member, (await scopes(tx, project))[0])
  /** @type {(string | number)[]} */
  const params = [project]
  let from = 'FROM library_cases c'
  let where = 'WHERE c.project=$1'
  let order = 'c.id DESC'
  if (id !== undefined) {
    from = 'FROM library_versions v'
    where = 'WHERE v.project=$1 AND v.id=$2'
    order = 'v.version DESC'
    params.push(id)
  } else {
    if (q) {
      const term = '$' + params.push(q.trim().toLowerCase())
      where += ` AND (strpos(c.code,${term})>0 OR strpos(c.title,${term})>0)`
    }
    if (module) {
      const path = '$' + params.push(module)
      where += children ? ` AND (c.module=${path} OR strpos(c.module,${path} || '/')=1)` : ` AND c.module=${path}`
    }
  }
  /** @type {{ n: number } | undefined} */
  const count = await tx.one(`SELECT count(*) AS n ${from} ${where}`, params)
  const total = count?.n ?? 0
  page = Math.min(page, Math.max(1, Math.ceil(total / size)))
  const limit = '$' + params.push(size)
  const offset = '$' + params.push((page - 1) * size)
  /** @type {{ data: string }[]} */
  const rows = await tx.all(`SELECT v.data ${id === undefined ? current : from}
    ${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, params)
  /** @type {{ module: string }[]} */
  const modules = await tx.all("SELECT DISTINCT module FROM library_cases WHERE project=$1 AND module<>'' ORDER BY module",
    [project])
  return { items: rows.map((row) => JSON.parse(row.data)), total, page, modules: modules.map((row) => row.module) }
}

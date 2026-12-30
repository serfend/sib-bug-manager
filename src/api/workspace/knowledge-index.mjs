import { randomUUID } from 'node:crypto'
import { issueKey } from '../../shared/workspace.mjs'
import { sourceKey } from '../../shared/defect-sources.mjs'
import { check } from './workspace-rules.mjs'
import { evidenceFor, validateArticle } from './knowledge-evidence.mjs'

// Derived documents are not human-authored notes and never enter the workspace sync journal.
export const knowledgeSchema = `CREATE TABLE IF NOT EXISTS knowledge_documents (
  project integer NOT NULL, code text NOT NULL, version text NOT NULL DEFAULT '',
  article text, attempt text NOT NULL, token text NOT NULL, retry bigint NOT NULL,
  failures integer NOT NULL DEFAULT 0, PRIMARY KEY (project,code)
)`

// Claim in a single statement across instances. No DB lock is held during inference.
export function documentWrites(one) {
  return {
    async claim({ project, code, version, previous }) {
      const token = randomUUID()
      const now = Date.now()
      return one(`INSERT INTO knowledge_documents(project,code,attempt,token,retry) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(project,code) DO UPDATE SET attempt=$3,token=$4,retry=$5,
          failures=CASE WHEN knowledge_documents.attempt=$3 THEN knowledge_documents.failures ELSE 0 END
        WHERE knowledge_documents.version<>$3 AND knowledge_documents.version=$7 AND
          (knowledge_documents.retry<=$6 OR (knowledge_documents.token='' AND knowledge_documents.attempt<>$3))
        RETURNING token,article`, [project, code, version, token, now + 120000, now, previous])
    },
    finish({ project, code }, token, article, cancelled) {
      if (article) return one(`UPDATE knowledge_documents SET version=attempt,article=$4,token='',retry=0,failures=0
        WHERE project=$1 AND code=$2 AND token=$3 RETURNING code`, [project, code, token, JSON.stringify(article)])
      return one(`UPDATE knowledge_documents SET token='',failures=failures+$4,
        retry=CASE WHEN $4=0 THEN 0 WHEN failures>=2 THEN 9007199254740991 ELSE $5 END
        WHERE project=$1 AND code=$2 AND token=$3 RETURNING code`, [project, code, token, cancelled ? 0 : 1, Date.now() + 300000])
    },
    retry(project) {
      return one(`UPDATE knowledge_documents SET retry=0,failures=0 WHERE project=$1 AND token='' AND failures>0
        RETURNING code`, [project])
    },
  }
}

export function planDocuments(projects, issues, stored) {
  const saved = new Map(stored.map(row => [row.project + ':' + row.code, row]))
  const tasks = []
  function add(item, signature) {
    const version = JSON.stringify(signature)
    const row = saved.get(item.project + ':' + item.code)
    const current = row?.version === version
    const failed = !current && row?.attempt === version && row.failures > 0
    const waiting = row && row.retry > Date.now() && (row.token || row.attempt === version)
    tasks.push({ ...item, version, previous: row?.version ?? '', current, failed, waiting, article: row?.article })
  }
  const grouped = Map.groupBy(issues, issue => issue.project)
  for (const project of projects) {
    const sources = new Map((project.defectSources ?? []).map(row => [row.id, row]))
    const links = new Map()
    for (const issue of grouped.get(project.id) ?? []) {
      const ids = JSON.parse(issue.sources ?? '[]') ?? []
      const related = ids.flatMap(id => sources.get(id) ?? [])
      // Comments append history without changing the issue revision.
      const key = [issue.id, issue.rev, issue.events, issue.updated]
      for (const source of related) {
        if (!links.has(source.id)) links.set(source.id, [])
        links.get(source.id).push(key)
      }
      add({ project: project.id, code: issueKey(issue.id), ids: [issue.id], sources: related, updated: issue.updated },
        [key, related.map(row => [row.id, row.rev])])
    }
    for (const source of sources.values()) {
      const related = links.get(source.id) ?? []
      add({ project: project.id, code: sourceKey(source), source, ids: related.slice(0, 6).map(key => key[0]),
        partial: related.length > 6, updated: Math.max(source.updated, related[0]?.[3] ?? 0) }, [source.rev, related])
    }
  }
  return tasks.sort((a, b) => b.updated - a.updated)
}

export const building = config => !!(config?.enabled && config.autoKnowledge)

export function createKnowledgeIndex(storage, generate) {
  let timer, running, controller, stopped = true, dirty = false, queued = false
  async function scan() {
    const config = await storage.config()
    if (!building(config) || stopped) return
    const tasks = await storage.documents()
    let errors = 0
    for (const task of tasks) {
      if (dirty || stopped || errors >= 3) break
      if (task.current || task.waiting) continue
      const claim = await storage.claim(task)
      if (!claim) continue
      let result
      controller = new AbortController()
      try {
        const issues = await storage.readIssues(task.project, task.ids)
        const input = evidenceFor(task, issues, claim.article ? JSON.parse(claim.article).evidence : [])
        if (stopped || (await storage.config())?.revision !== config.revision) {
          controller.abort()
          break
        }
        const output = await generate(config, input, controller.signal)
        result = validateArticle(output, input)
        errors = 0
      } catch {
        errors++
      } finally {
        const cancelled = stopped || controller.signal.aborted
        await storage.finish(task, claim.token, cancelled ? undefined : result, cancelled)
      }
    }
  }
  function schedule(delay) {
    clearTimeout(timer)
    if (stopped) return
    queued = delay <= 800
    timer = setTimeout(() => {
      dirty = false
      running = scan().catch(() => console.warn('知识库：暂时无法检查收录进度')).finally(() => {
        running = undefined
        schedule(dirty ? 800 : 60000)
      })
    }, delay).unref()
  }
  function wake(reset = false) {
    if (reset) controller?.abort()
    if (running) dirty = true
    else if (reset || !queued) schedule(reset ? 0 : 800)
  }
  return {
    wake,
    start() {
      stopped = false
      schedule(500)
    },
    close() {
      stopped = true
      clearTimeout(timer)
      controller?.abort()
      return running
    },
    async retry(project) {
      check(building(await storage.config()), '请先在模型设置中启用持续构建', 409)
      await storage.retry(project)
      wake()
    },
    async list(project, compact) {
      const enabled = building(await storage.config())
      if (compact && !enabled) return { enabled, ready: 0, failed: 0, total: 0, last: 0, items: {} }
      const tasks = await storage.documents(project, true)
      let ready = 0, failed = 0, last = 0
      const items = {}
      for (const task of tasks) {
        if (task.failed) failed++
        if (task.current) ready++
        if (!task.article || (compact && !task.current)) continue
        const article = JSON.parse(task.article)
        last = Math.max(last, article.updated)
        items[task.code] = compact ? { keywords: article.keywords } : { ...article, stale: !task.current }
      }
      return { enabled, ready, failed, total: tasks.length, last, items }
    },
  }
}

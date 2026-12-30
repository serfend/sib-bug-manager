import { versionsFor } from '../../../../shared/project-versions.mjs'
import { testDataBytes, testDataLabels, testDataLimit } from '../../../../shared/test-data.mjs'
import type {
  LibraryPage, LibraryQuery, LibraryVersion, Project, TestBaseline, TestDataFile, TestDataModule, TestPlan, TestPreview,
} from '../../../../shared/workspace-types'
import { apiFetch } from '../../core/api'
import { localDay } from '../today/tasks.mjs'

export type LibraryFilter = Pick<LibraryQuery, 'q' | 'module' | 'children'>
export type ExportScope =
  | { module: 'library'; query?: LibraryFilter; selected?: LibraryVersion[] }
  | { module: 'plans'; current?: TestPlan }
  | { module: 'baselines'; current?: TestBaseline }

async function request(path: string, actor: number, body?: string) {
  const response = await apiFetch(path, {
    cache: 'no-store', headers: { 'X-Sib-Actor': String(actor), ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { method: 'POST', body }), signal: AbortSignal.timeout(45000),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result) throw Error(result?.message || '无法处理测试数据，请检查服务端版本和网络连接')
  return result
}

export async function readTestFile(file: File, module: TestDataModule): Promise<TestDataFile> {
  if (!file.size || file.size > testDataBytes) throw Error('文件为空或超过 4 MB')
  let data
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
  } catch {
    throw Error('无法解析文件，请选择 UTF-8 编码的 JSON 文件')
  }
  if (data?.format !== 'sibtrack.test-data' || data.version !== 1 || !Object.hasOwn(testDataLabels, data.module))
    throw Error('不支持的格式或版本，请使用 SibTrack 导出的测试数据')
  if (data.module !== module) throw Error('这是「' + testDataLabels[data.module as TestDataModule] + '」文件，请到对应模块导入')
  return data
}

export function submitTestFile(project: number, actor: number, data: TestDataFile, revision?: string): Promise<TestPreview> {
  return request('test-data/' + (revision ? 'import' : 'preview'), actor, JSON.stringify({ project, data, revision }))
}

export function copyConflicts(project: Project, data: TestDataFile, skipped: string[]) {
  const copy = structuredClone(data)
  if (copy.module === 'library') return copy
  const plans = copy.module === 'plans'
  const existing = plans ? project.testPlans : project.baselines
  const names = new Set([...(existing ?? []), ...copy.items].map(item => item.name.trim()))
  const conflicts = new Set(skipped)
  for (const row of copy.items) {
    const name = row.name.trim()
    if (!conflicts.has(name)) continue
    for (let n = 1; ; n++) {
      const suffix = n === 1 ? '（副本）' : '（副本 ' + n + '）'
      const base = name.slice(0, (plans ? 256 : 128) - suffix.length).replace(/[\uD800-\uDBFF]$/, '')
      if (!names.has(base + suffix)) {
        row.name = base + suffix
        names.add(row.name)
        break
      }
    }
  }
  return copy
}

async function libraryRows(project: Project, actor: number, query?: LibraryFilter) {
  const items: LibraryVersion[] = []
  const params = new URLSearchParams({
    project: String(project.id), revision: String(project.libraryRev ?? 0), size: '100',
    q: query?.q ?? '', module: query?.module ?? '', children: query?.children ? '1' : '0',
  })
  for (let page = 1; ; page++) {
    params.set('page', String(page))
    const result: LibraryPage = await request('test-library?' + params, actor)
    items.push(...result.items)
    if (items.length >= result.total) return items
    if (!result.items.length || result.page !== page) throw Error('用例库分页异常，请刷新后重试')
  }
}

export async function exportTests(project: Project, actor: number, scope: ExportScope) {
  const header = { format: 'sibtrack.test-data', version: 1, module: scope.module }
  const versions = versionsFor(project.versionCatalog).items
  const items = scope.module === 'library' ? scope.selected ?? await libraryRows(project, actor, scope.query) :
    scope.module === 'baselines' ? (scope.current ? [scope.current] : project.baselines ?? []) :
      (scope.current ? [scope.current] : project.testPlans ?? []).map(plan => {
        const target = plan.details?.targetVersion
        return target == null ? plan : { ...plan, targetVersionName: versions[target]?.name }
      })
  if (!items.length) throw Error('当前范围没有可导出的数据')
  const label = 'current' in scope && scope.current ? '-' + scope.current.name : ''
  const base = [project.name, testDataLabels[scope.module] + label, localDay()]
    .map(part => part.slice(0, 64).replace(/[<>:"/\\|?*]/g, '_')).join('-')
  const files: File[] = []
  // Each part is independently importable. Never split a plan or a frozen baseline.
  let rows: typeof items[number][] = []
  let bytes = 0
  let count = 0
  function finish() {
    const part = files.length ? '-' + (files.length + 1) : ''
    files.push(new File([JSON.stringify({ ...header, items: rows })], base + part + '.json', { type: 'application/json' }))
    rows = []
    count = bytes = 0
  }
  for (const row of items) {
    const n = 'cases' in row ? Math.max(1, row.cases.length) : 'items' in row ? row.items.length : 1
    const size = new Blob([JSON.stringify(row)]).size + 1
    if (size > testDataBytes - 128 || n > testDataLimit) throw Error('单条记录超过导入上限（4 MB 或 2000 条用例）')
    if (bytes + size > testDataBytes - 128 || count + n > testDataLimit) finish()
    rows.push(row)
    bytes += size
    count += n
  }
  finish()
  return files
}

import { useMemo } from 'react'
import { BookOpenText, Bug, FilePenLine, Headset } from 'lucide-react'
import { sourceKey } from '../../../../shared/defect-sources.mjs'
import { issueKey, statesFor } from '../../../../shared/workspace.mjs'
import { useApp } from '../../core/workspace'
import { profileSimilarity, titleProfile } from '../issues/duplicates.mjs'

export const types = {
  issue: { name: '缺陷', icon: Bug, field: '缺陷描述' },
  design: { name: '设计变更', icon: FilePenLine, field: '变更说明' },
  complaint: { name: '客诉', icon: Headset, field: '客诉内容' },
  note: { name: '处理经验', icon: BookOpenText, field: '处理建议' },
}
export type Kind = keyof typeof types
export type RecordItem = {
  kind: Kind; id: number; code: string; title: string; detail: string; updated: number
  status: string; owner: number; reference?: string; subject?: string
  keywords?: string[]
}

export function useRecords(index?: Record<string, { keywords: string[]; stale?: boolean }>) {
  const { issues, project } = useApp()
  const { defectSources, knowledge, workflow } = project
  return useMemo(() => {
    const rows: RecordItem[] = []
    for (const issue of issues) {
      if (issue.duplicateOf) continue
      const { id, title, description, owner, updated } = issue
      rows.push({ kind: 'issue', code: issueKey(id), id, title, detail: description, owner, updated,
        status: statesFor(issue.workflow ?? workflow)[issue.state] })
    }
    for (const row of defectSources ?? []) rows.push({ ...row, code: sourceKey(row), kind: row.type })
    for (const row of knowledge?.items ?? []) rows.push({ ...row, code: 'KB-' + row.id,
      kind: 'note', status: '已发布', owner: row.editor })
    if (index) for (const row of rows) {
      const article = index[row.code]
      if (article && !article.stale) row.keywords = article.keywords
    }
    return rows.sort((a, b) => b.updated - a.updated || b.id - a.id)
  }, [issues, defectSources, knowledge, workflow, index])
}

export function RecordCode({ row }: { row: RecordItem }) {
  const { icon: Icon, name } = types[row.kind]
  return <span className="kb-code" data-kind={row.kind}><Icon size={14} />{name}<span>{row.code}</span></span>
}

export function rankRecords(query: string, rows: RecordItem[]) {
  const profile = titleProfile(query)
  const normal = (text: string) => text.toLowerCase().replace(/[\s\p{P}]/gu, '')
  const text = normal(query)
  const letters = new Set(text)
  return rows.map(row => {
    const candidate = titleProfile(row.title)
    const target = candidate?.text ?? normal(row.title)
    const exact = text === target
    const includes = target.length >= 2 && (target.includes(text) || text.includes(target))
    const overlap = [...new Set(target)].filter(char => letters.has(char)).length
    const dice = profileSimilarity(profile, candidate)
    const keyword = row.keywords?.find(word => normal(word).length >= 2 && text.includes(normal(word)))
    const score = exact ? 100 : Math.min(99, Math.round(100 * Math.max(dice, includes ? 0.6 : keyword ? 0.55 : 0)))
    const reason = exact ? '标题相同' : includes ? '标题包含相同关键词' : keyword ? '知识关键词：' + keyword : '标题用词相近'
    return { code: row.code, score, reason, exact, rank: score + overlap / (letters.size + target.length) }
  }).sort((a, b) => b.rank - a.rank)
}

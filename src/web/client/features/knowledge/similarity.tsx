import { useEffect, useMemo, useState } from 'react'
import { ArrowUpRight, Check, ChevronDown, ChevronUp, History, Lightbulb, LoaderCircle, Plus, RotateCw, Sparkles } from 'lucide-react'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { request } from '../accounts/session'
import { useKnowledgeIndex } from './use-index'
import { rankRecords, RecordCode, types, useRecords, type Kind, type RecordItem } from './records'
import './similarity.css'

type Match = { code: string; score: number; reason: string }
type Analysis = { mode: 'model'; matches: Match[]; advice: string; limit: number } | { mode: 'local' | 'unavailable' }
type Props = {
  kind: Exclude<Kind, 'note'>; title: string; exclude?: string
  detail: string; append: (value: string) => void; disabled: boolean
}
const hints = {
  issue: '补充复现步骤、发生版本和预期结果，便于区分相似现象。',
  design: '列出变更前后的差异、受影响的模块和需要回归验证的场景。',
  complaint: '记录发生时间、使用环境和客户诉求，核对是否属于同一批次。',
}

function localAdvice(kind: Props['kind'], row?: RecordItem) {
  if (!row) return hints[kind]
  if (row.kind === 'note') return row.detail.slice(0, 240) + (row.detail.length > 240 ? '…' : '')
  if (row.kind === 'design') return '核对 ' + row.code + ' 的变更范围与生效时间。' + hints[kind]
  if (row.kind === 'complaint') return '对照 ' + row.code + ' 的反馈场景，核实是否为同一事件。' + hints[kind]
  return '先核对 ' + row.code + ' 的复现条件和处理状态。' + (kind === 'issue'
    ? '若是同一问题，可在原缺陷补充证据；若不同，请注明差异。' : '若有关联，登记后可关联此缺陷。')
}

export function Similarity(props: Props) {
  const { project, user } = useApp()
  const { index } = useKnowledgeIndex(true)
  const records = useRecords(index?.items)
  const rows = useMemo(() => records.filter(row => row.code !== props.exclude), [records, props.exclude])
  const title = props.title.trim()
  if ([...title.replace(/[\s\p{P}]/gu, '')].length < 2) {
    if (props.kind === 'issue') return null
    const recent = rows.filter(row => row.kind === props.kind).slice(0, 4)
    return <div className="similarity sim-idle">
      <strong><History size={16} />最近登记的{types[props.kind].name}</strong>
      {recent.map(row => <MatchRow key={row.code} row={row} />)}
      {!recent.length && <div>本项目暂无{types[props.kind].name}记录</div>}
    </div>
  }
  return <Results key={[user.id, project.id, props.kind, title].join(':')} {...props} title={title} rows={rows} />
}

function Results({ title, kind, rows, detail, append, disabled }: Props & { rows: RecordItem[] }) {
  const { user: { id: actor }, project: { id: project } } = useApp()
  const [attempt, retry] = useState(0)
  const [analysis, set] = useState<Analysis>()
  const [collapsed, fold] = useState(false)
  const [ready, start] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => start(true), 650)
    return () => clearTimeout(timer)
  }, [])
  const ranked = useMemo(() => ready ? rankRecords(title, rows) : [], [ready, title, rows])
  const codes = ranked.slice(0, 24).map(row => row.code).join(',')
  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    set(undefined)
    async function analyze() {
      try {
        const result: Analysis = await request('similarity', { actor, project, kind, title, codes: codes ? codes.split(',') : [] },
          AbortSignal.any([controller.signal, AbortSignal.timeout(65000)]))
        if (!controller.signal.aborted) set(result)
      } catch {
        if (!controller.signal.aborted) set({ mode: 'unavailable' })
      }
    }
    void analyze()
    return () => controller.abort()
  }, [actor, project, kind, title, codes, attempt, ready])

  const model = analysis?.mode === 'model' ? analysis : undefined
  // Preserve exact titles even when the model omits them.
  const matches = model ? [...ranked.filter(row => row.exact && !model.matches.some(m => m.code === row.code)),
    ...model.matches].slice(0, model.limit) : ranked.filter(row => row.score > 48).slice(0, 3)
  const results = matches.flatMap(match => {
    const row = rows.find(item => item.code === match.code)
    return row ? [{ row, match }] : []
  })
  const advice = model?.advice ?? localAdvice(kind, results[0]?.row)
  function addButton(text: string, label: string) {
    const next = detail + (detail.trim() ? '\n' : '') + text
    const added = detail.includes(text)
    const long = next.length > (kind === 'issue' ? 5000 : 3000)
    return <button type="button" className="link" disabled={disabled || added || long} onClick={() => append(next)}>
      {added ? <Check size={14} /> : <Plus size={14} />}
      {added ? '已添加' : long ? '超出字数限制' : label}
    </button>
  }
  const failed = analysis?.mode === 'unavailable'
  const status = !analysis ? '正在检查…' : model ? '模型分析' : failed ? '模型不可用 · 本地匹配' : '本地匹配'
  const Icon = model ? Sparkles : analysis ? History : LoaderCircle
  return <div className="similarity" role="region" aria-label="历史相似项">
    <div className="sim-bar">
      <button type="button" aria-expanded={!collapsed} onClick={() => fold(!collapsed)}>
        <Icon size={16} className={!analysis ? 'sim-loading' : ''} />
        历史相似项{analysis && <span>{results.length}</span>}
        {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
      </button>
      <span role="status" data-failed={failed}>{status}</span>
      {analysis && <IconButton icon={RotateCw} name="重新检查" onClick={() => retry(attempt + 1)} />}
    </div>
    {!collapsed && analysis && <>
      {results.length ? results.map(({ row, match }) => <MatchRow key={row.code} row={row} match={match}
        apply={row.kind === 'note' && addButton(row.detail, '添加处理经验')} />) :
        <div className="sim-none">本项目未发现相似项</div>}
      <div className="sim-advice">
        <div><Lightbulb size={15} /><strong>填写建议</strong><span className="grow" />
          {addButton(advice, '添加到' + types[kind].field)}
        </div>
        {advice}
      </div>
    </>}
  </div>
}

function MatchRow({ row, match, apply }: { row: RecordItem; match?: Match; apply?: React.ReactNode }) {
  const [open, expand] = useState(false)
  return <div className="sim-item">
    <button type="button" aria-expanded={open} onClick={() => expand(!open)}>
      <span><RecordCode row={row} /><span className="sim-state">{row.status}</span><span className="grow" />
        {match && <b title="相似度" data-high={match.score >= 85}>{match.score}%</b>}
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </span>
      <strong className={open ? '' : 'truncate'} title={row.title}>{row.title}</strong>
      {match && <span className="sim-reason">{match.reason}</span>}
    </button>
    {open && <div className="sim-preview">
      {row.reference && <div>{row.reference}</div>}
      {row.detail || '暂无' + types[row.kind].field}
      {apply}
      {row.kind === 'issue' && <a className="link" href={'#' + row.id} target="_blank" rel="noreferrer">
        查看原缺陷<ArrowUpRight size={14} /></a>}
    </div>}
  </div>
}

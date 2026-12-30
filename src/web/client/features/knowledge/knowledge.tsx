import { useMemo, useState, type ReactNode } from 'react'
import {
  ArrowLeft, ArrowUpRight, BookOpenText, CalendarDays, Check, ChevronDown, ChevronRight, FilePlus2,
  FileSearch, FolderKanban, Pencil, Plus, RefreshCw, Settings2, Sparkles, Trash2,
} from 'lucide-react'
import { canChange, isFounder } from '../../../../shared/permissions.mjs'
import { sourceTypes } from '../../../../shared/defect-sources.mjs'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useBrowse } from '../../core/journey'
import { modelSettings } from '../../core/navigation'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, Modal, Popup, SelectionGroup } from '../../ui/controls'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { request } from '../accounts/session'
import { useKnowledgeIndex } from './use-index'
import { articleText, KnowledgeArticle } from './article'
import { rankRecords, RecordCode, types, useRecords, type Kind, type RecordItem } from './records'
import '../issues/defect-sources.css'
import './knowledge.css'

type Action = { row?: RecordItem; remove?: boolean; rev: number; draft?: string }
const categories = ['all', 'note', 'issue', 'design', 'complaint'] as const

function KnowledgeEditor({ action, close, saved }: { action: Action; close: () => void; saved: (code: string) => void }) {
  const { project, change } = useApp()
  const { row, remove, rev } = action
  const id = row?.kind === 'note' ? row.id : undefined
  const [title, setTitle] = useState(row?.title.slice(0, 120) ?? '')
  const [detail, setDetail] = useState(id ? row!.detail : action.draft ?? '')
  const [busy, run] = useSubmission()
  const stale = (project.knowledge?.rev ?? 0) !== rev
  const modified = title !== (row?.title.slice(0, 120) ?? '') || detail !== (id ? row?.detail : '')
  usePageGuard({ busy, modified })
  function dismiss() {
    if (canDiscard({ busy, modified })) close()
  }
  function submit() {
    void run(async () => {
      const result = remove && id ? await change({ kind: 'knowledge', action: 'remove', rev, id }, '已删除知识条目') :
        await change({ kind: 'knowledge', action: 'save', rev, id, title, detail }, '知识条目已保存')
      if (result !== undefined) saved(remove ? '' : 'KB-' + result)
    })
  }
  return <Modal title={remove ? '删除知识' : id ? '编辑知识' : '新增知识'} close={dismiss} small={remove}
    footer={<>
      <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
      <button className={remove ? 'btn danger' : 'btn primary'} onClick={submit}
        disabled={busy || stale || (!remove && (!modified || !title.trim() || !detail.trim()))}>
        {remove ? <><Trash2 size={15} />确认删除</> : <><Check size={15} />保存知识</>}
      </button>
    </>}>
    {stale && <div className="warning" role="alert">知识库已更新，请重新打开后操作。</div>}
    {remove ? <p>删除“{title}”后，此条处理经验将不再参与匹配。确定删除吗？</p> : <>
      {row && !id && <div className="kb-reference"><RecordCode row={row} />{row.detail}</div>}
      <label className="field">知识标题 <em aria-hidden>*</em>
        <input autoFocus maxLength={120} value={title} placeholder="问题现象或适用场景"
          onChange={e => setTitle(e.target.value)} />
      </label>
      <label className="field">处理建议 <em aria-hidden>*</em>
        <textarea rows={7} maxLength={3000} value={detail} placeholder="记录排查步骤、解决方法及验证结果"
          onChange={e => setDetail(e.target.value)} />
      </label>
    </>}
  </Modal>
}

export default function Knowledge({ children }: { children: (close: () => void) => ReactNode }) {
  const { user, project, directory, open, visitSource, go, toast, refresh } = useApp()
  const { index, error, reload } = useKnowledgeIndex(false)
  const rows = useRecords(index?.items)
  const [checking, run] = useSubmission()
  const [generated, onlyGenerated] = useBrowse('knowledgeGenerated', false)
  const [action, show] = useState<Action>()
  const [term, search] = useBrowse('knowledgeTerm', '')
  const [tab, filter] = useBrowse<Kind | 'all'>('knowledgeTab', 'all')
  const [code, select] = useBrowse('knowledgeCode', '')
  const [limit, more] = useBrowse('knowledgeLimit', 60)
  const manage = canChange(user, 'knowledge', project.id)
  const edit = (row?: RecordItem, remove?: boolean) => show({ row, remove, rev: project.knowledge?.rev ?? 0,
    draft: row && articleText(index?.items[row.code]) })
  function build() {
    void run(async () => {
      try {
        await request('admin/model/build', { actor: user.id, project: project.id }, AbortSignal.timeout(12000))
        reload()
        toast('已请求增量构建')
      } catch { toast('暂时无法启动构建，请检查模型设置') }
    })
  }
  const query = term.trim().toLowerCase()
  const found = rows.filter(row => (!generated || row.keywords) && (!query ||
    [row.title, row.code, row.detail, row.subject, row.reference, row.keywords?.join(' '), articleText(index?.items[row.code])]
      .some(value => value?.toLowerCase().includes(query))))
  const items = tab === 'all' ? found : found.filter(row => row.kind === tab)
  const selected = items.find(row => row.code === code)
  const current = selected ?? items[0]
  const article = current && index?.items[current.code]
  const note = current?.kind === 'note'
  const member = directory.find(m => m.id === current?.owner)
  const related = useMemo(() => current ? rankRecords(current.title, rows.filter(row => row !== current))
    .filter(row => row.score > 35).slice(0, 4) : [], [rows, current])
  function reset(next = '') {
    search('')
    filter('all')
    select(next)
    more(60)
    onlyGenerated(false)
  }
  return <section className="source-page kb-page" data-detail={!!selected}>
    <div className="heading">
      <h1>知识库</h1>
      <Popup name="切换知识库项目" className="management-project" wide={276} tip={project.name}
        trigger={<><FolderKanban size={16} /><span className="truncate">{project.name}</span><ChevronDown size={14} /></>}>
        {children}
      </Popup>
      <span className="grow" />
      {manage && <button className="btn primary" onClick={() => edit()}><Plus size={16} />新增知识</button>}
    </div>
    {error ? <div className="kb-progress" role="alert">收录进度读取失败<button className="link" onClick={reload}>重试</button></div> :
      index && <div className="kb-progress">
        <Sparkles size={16} /><strong>{index.enabled ? '持续收录中' : '自动构建未启用'}</strong>
        <progress value={index.ready} max={index.total || 1} aria-label="收录进度" />
        <button aria-pressed={generated} className="kb-count" onClick={() => { onlyGenerated(!generated); select(''); filter('all') }}>
          已提炼 {index.ready} / {index.total}
        </button>
        {index.failed > 0 && <span className="kb-failed">{index.failed} 条失败</span>}
        <span className="grow" />
        {index.last > 0 && <small>最近收录 {stamp(index.last)}</small>}
        {isFounder(user) && <>
          {index.enabled && <button className="link" onClick={build} disabled={checking}>
            <RefreshCw size={14} />{index.failed ? '重试失败项' : '增量构建'}
          </button>}
          <IconButton icon={Settings2} name="打开模型设置" onClick={() => go(modelSettings)} />
        </>}
      </div>}
    <SelectionGroup className="tabs source-tabs" aria-label="知识类型">
      {categories.map(key => <button key={key} className={tab === key ? 'active' : ''} aria-pressed={tab === key}
        onClick={() => { filter(key); select(''); more(60) }}>
        {key === 'all' ? '全部' : types[key].name}
        <span>{key === 'all' ? found.length : found.filter(row => row.kind === key).length}</span>
      </button>)}
    </SelectionGroup>
    <SearchForm label="检索知识库" className="source-filters" onReset={() => reset()} onRefresh={async () => { await refresh(); reload() }}>
      <SearchInput className="source-search" value={term} aria-label="搜索知识库" placeholder="搜索标题、编号、正文或提炼内容"
        onChange={value => { search(value); select(''); more(60) }} />
    </SearchForm>
    {current ? <div className="source-workbench">
      <div className="source-index">
        <div className="source-index-header"><strong>知识条目</strong>共 {items.length} 条<span className="grow" />最近更新</div>
        <div className="source-rows" key={tab + ':' + query}>
          {items.slice(0, limit).map(row => <button className="source-row" key={row.code}
            aria-pressed={row === current} onClick={() => select(row.code)}>
            <span><RecordCode row={row} /><span className="grow" />{row.status}</span>
            <strong className="truncate" title={row.title}>{row.title}</strong>
            <span><CalendarDays size={13} />{stamp(row.updated).split(' ')[0]}<span className="grow" />
              {row.keywords && <span className="kb-auto"><Sparkles size={12} />已提炼</span>}
              <ChevronRight size={14} /></span>
          </button>)}
          {items.length > limit && <button className="link kb-more" onClick={() => more(limit + 60)}>加载更多</button>}
        </div>
      </div>
      <article className="source-detail" key={current.code}>
        <div className="source-detail-top">
          <button className="source-list-back link" onClick={() => select('')}><ArrowLeft size={15} />返回列表</button>
          <RecordCode row={current} /><span className="grow" />
          {manage && <button className="btn" onClick={() => edit(current)}>
            {note ? <><Pencil size={14} />编辑</> : <><FilePlus2 size={15} />提炼为知识</>}
          </button>}
          {note ? manage && <IconButton name="删除知识" icon={Trash2} onClick={() => edit(current, true)} /> :
            <button className="btn" onClick={() => current.kind === 'issue' ? open(current.id) : visitSource(project.id, current.id)}>
              查看原记录<ArrowUpRight size={15} />
            </button>}
        </div>
        <h2>{current.title}</h2>
        <dl className="source-info">
          <div><dt>{note ? '更新人' : '负责人'}</dt><dd>{member?.name ?? '未指定'}</dd></div>
          <div><dt>状态</dt><dd>{current.status}</dd></div>
          {current.subject && (current.kind === 'design' || current.kind === 'complaint') &&
            <div><dt>{sourceTypes[current.kind].subject}</dt><dd>{current.subject}</dd></div>}
          {current.reference && <div><dt>单号</dt><dd>{current.reference}</dd></div>}
          <div><dt>更新时间</dt><dd>{stamp(current.updated)}</dd></div>
        </dl>
        {article && <KnowledgeArticle key={article.updated} article={article} search={word => { reset(); search(word) }} />}
        <h3>{types[current.kind].field}</h3>
        <div className="source-description">{current.detail || '暂无内容'}</div>
        {!!related.length && <>
          <div className="source-relations"><h3><BookOpenText size={16} />相关条目</h3></div>
          {related.map(({ code }) => {
            const row = rows.find(item => item.code === code)!
            return <button key={code} className="kb-related" onClick={() => reset(code)}>
              <RecordCode row={row} /><span className="truncate">{row.title}</span><ChevronRight size={14} />
            </button>
          })}
        </>}
      </article>
    </div> : <div className="empty source-blank" role="status"><FileSearch />
      {rows.length ? <>暂无匹配的条目<button className="link" onClick={() => reset()}>清空筛选</button></> : '本项目暂无知识条目'}
    </div>}
    {action && <KnowledgeEditor action={action} close={() => show(undefined)} saved={code => { show(undefined); reset(code) }} />}
  </section>
}

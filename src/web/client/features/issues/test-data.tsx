import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDownUp, BookOpen, ChevronDown, ClipboardCheck, Download, FileJson, FileUp, GitPullRequest, Layers, Sparkles,
} from 'lucide-react'
import { canImportBaseline, testDataLabels, testExample } from '../../../../shared/test-data.mjs'
import type { TestDataFile, TestPreview } from '../../../../shared/workspace-types'
import { downloadFile } from '../../core/csv'
import { useApp } from '../../core/workspace'
import { MenuItem, Modal, Popup } from '../../ui/controls'
import { copyConflicts, exportTests, readTestFile, submitTestFile, type ExportScope } from './test-files'
import './test-data.css'

type Mode = 'import' | 'example' | 'export'
type Props = {
  scope: ExportScope; writable: boolean; empty?: boolean; exampleOnly?: boolean
  saved: (summary: TestPreview) => void
}
type DialogProps = Pick<Props, 'scope' | 'saved'> & { close: () => void }
const failure = (error: unknown) => error instanceof Error && !(error instanceof TypeError) ?
  error.message : '暂时无法连接服务器，请稍后重试'

export function TestDataTools({ scope, writable, empty, exampleOnly, saved }: Props) {
  const [mode, show] = useState<Mode>()
  const close = () => show(undefined)
  const label = testDataLabels[scope.module]
  if (exampleOnly && !writable) return null
  return <>
    {exampleOnly ? <button className="link test-example-link" onClick={() => show('example')}>
      <Sparkles size={15} />填充示例数据
    </button> : !writable ?
      <button className="btn" disabled={empty} onClick={() => show('export')}><Download size={15} />导出</button> :
      <Popup name="导入导出" className="btn test-data-menu" align="right" wide={184}
        trigger={<><ArrowDownUp size={15} /><span>导入导出</span><ChevronDown size={14} /></>}>
        {dismiss => <>
          <MenuItem onClick={() => { dismiss(); show('import') }}><FileUp size={16} />导入{label}</MenuItem>
          <MenuItem disabled={empty} onClick={() => { dismiss(); show('export') }}><Download size={16} />导出{label}</MenuItem>
          <hr />
          <MenuItem onClick={() => { dismiss(); show('example') }}><Sparkles size={16} />填充示例数据</MenuItem>
        </>}
      </Popup>}
    {mode && createPortal(mode === 'export' ? <ExportDialog scope={scope} close={close} /> :
      <ImportDialog scope={scope} example={mode === 'example'} saved={saved} close={close} />, document.body)}
  </>
}

function ExportDialog({ scope, close }: Omit<DialogProps, 'saved'>) {
  const { project, user, toast } = useApp()
  const [busy, wait] = useState(false)
  const [files, ready] = useState<File[]>([])
  const [problem, report] = useState('')
  const label = testDataLabels[scope.module]
  const options: { title: string; detail: string; value: ExportScope }[] = []
  if (scope.module === 'library') {
    if (scope.selected?.length) options.push({
      title: '已选用例', detail: scope.selected.length + ' 条', value: scope,
    })
    if (scope.query?.q || scope.query?.module) options.push({
      title: '全部筛选结果', detail: [scope.query.module, scope.query.q].filter(Boolean).join(' · '),
      value: { module: scope.module, query: scope.query },
    })
    options.push({ title: '全部库用例', detail: '所有模块的最新版本', value: { module: scope.module } })
  } else {
    const plans = scope.module === 'plans'
    if (scope.current) options.push({ title: plans ? '当前计划' : '当前基线', detail: scope.current.name, value: scope })
    options.push({ title: plans ? '全部计划' : '全部基线', detail:
      ((plans ? project.testPlans : project.baselines)?.length ?? 0) + ' 条', value: { module: scope.module } })
  }
  const [choice, select] = useState(options[0].title)
  const selected = options.find(o => o.title === choice)
  async function run() {
    if (!selected) return
    wait(true)
    report('')
    try {
      const parts = await exportTests(project, user.id, selected.value)
      if (parts.length > 1) return ready(parts)
      downloadFile(parts[0].name, parts[0])
      toast(label + '已导出')
      close()
    } catch (error) { report(failure(error)) } finally { wait(false) }
  }
  return <Modal title={'导出' + label} close={() => !busy && close()} footer={<>
    <button className="btn" disabled={busy} onClick={close}>{files.length ? '完成' : '取消'}</button>
    {!files.length && <button className="btn primary" disabled={busy || !selected} aria-busy={busy} onClick={run}>
      <Download size={16} />{busy ? '正在导出…' : '导出 JSON'}
    </button>}
  </>}>
    <div className="test-transfer">
      <div className="transfer-target"><Layers size={16} />{project.name}</div>
      {!files.length ? <>
        <div className="transfer-options">
          {options.map(({ title, detail }) => <label key={title}>
            <input type="radio" name="export-scope" disabled={busy} checked={choice === title} onChange={() => select(title)} />
            <span>{title}<small>{detail}</small></span>
          </label>)}
        </div>
        <p>{scope.module === 'plans' ? '含计划属性、用例快照和执行记录，不含关联缺陷和证据附件。' :
          scope.module === 'baselines' ? '含冻结用例、评审结论和意见。导入后需重新评审。' :
            '含用例属性、前置条件、步骤、预期结果及备注。'}</p>
      </> : <>
        <strong>共 {files.length} 份，可分别导入</strong>
        {files.map(file => <button key={file.name} className="link" onClick={() => downloadFile(file.name, file)}>
          <Download size={15} /><span className="truncate">{file.name}</span>
        </button>)}
      </>}
      {problem && <div role="alert">{problem}</div>}
    </div>
  </Modal>
}

function Preview({ data, result, example }: { data: TestDataFile; result: TestPreview; example: boolean }) {
  const total = result.library + result.plans + result.baselines
  const cases = example && data.module === 'baselines' ? data.items[0].items :
    example && data.module === 'plans' ? data.items[0].cases : data.items
  return <>
    <div className="transfer-counts" role="status">
      <span><BookOpen size={16} />库用例 <b>+{result.library}</b></span>
      <span><ClipboardCheck size={16} />计划 <b>+{result.plans}</b></span>
      <span><GitPullRequest size={16} />基线 <b>+{result.baselines}</b></span>
    </div>
    <div className="transfer-rows">
      {cases.slice(0, 8).map((row, index) => <div key={index}>
        {'code' in row ? <><small>{row.code}</small><span>{row.title}</span></> :
          <><span>{row.name}</span><small>{'items' in row ? row.items.length : row.cases.length} 条用例</small></>}
      </div>)}
      {cases.length > 8 && <small>仅显示前 8 条，共 {cases.length} 条</small>}
    </div>
    {!total && <strong>没有可新增的数据</strong>}
    {!!result.reused && <p>复用 {result.reused} 条已有库用例。</p>}
    {!!result.skipped.length && <details><summary>跳过 {result.skipped.length} 条同名记录</summary>
      {result.skipped.join('、')}</details>}
    {!!result.warnings.length && <details open><summary>{result.warnings.length} 项调整</summary>
      {result.warnings.map((warning, i) => <div key={i}>{warning}</div>)}</details>}
    {!!total && <p className="transfer-notes">
      {example ? '仅新增示例，不覆盖已有数据。' : '新增记录归当前账号，已有数据不变。'}
      {!!result.runs && '保留 ' + result.runs + ' 条执行记录，执行人标记为当前导入人。'}
      {!!result.baselines && (example ? '你是这份基线的评审人。' : '你将负责重新评审，原评审意见仅作参考。')}
    </p>}
  </>
}

function ImportDialog({ scope, example, close, saved }: DialogProps & { example: boolean }) {
  const { user, project, refresh, toast } = useApp()
  const input = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<{ data: TestDataFile; name: string }>()
  const [result, preview] = useState<TestPreview>()
  const [busy, wait] = useState<'reading' | 'saving'>()
  const [problem, report] = useState('')
  const [drag, highlight] = useState(false)
  const label = testDataLabels[scope.module]
  const exampleScope = canImportBaseline(user, project) ? 'baselines' : scope.module

  async function inspect(files?: FileList, replacement?: TestDataFile) {
    wait('reading')
    report('')
    preview(undefined)
    setSource(undefined)
    try {
      if (files && files.length !== 1) throw Error('每次请选择一个 JSON 文件')
      const file = files?.[0]
      const data = replacement ?? (file ? await readTestFile(file, scope.module) : testExample(exampleScope))
      setSource({ data, name: file?.name ?? source?.name ?? '商城下单回归' })
      preview(await submitTestFile(project.id, user.id, data))
    } catch (error) { report(failure(error)) } finally { wait(undefined) }
  }
  useEffect(() => { if (example) void inspect() }, [])

  async function confirm() {
    if (!source || !result || busy) return
    wait('saving')
    report('')
    try {
      const imported = await submitTestFile(project.id, user.id, source.data, result.revision)
      await refresh()
      close()
      saved(imported)
      toast((example ? '已填充示例数据' : '导入完成') + ' · 新增 ' +
        (imported.plans + imported.baselines + imported.library) + ' 条')
    } catch (error) {
      report(failure(error))
      preview(undefined)
    } finally { wait(undefined) }
  }
  return <Modal title={example ? '填充示例数据' : '导入' + label} close={() => busy !== 'saving' && close()} footer={<>
    <button className="btn" disabled={busy === 'saving'} onClick={close}>取消</button>
    <button className="btn primary" disabled={!!busy || !result || !(result.library + result.plans + result.baselines)}
      aria-busy={busy === 'saving'} onClick={confirm}>
      {example ? <Sparkles size={16} /> : <FileUp size={16} />}
      {busy === 'saving' ? '正在写入…' : example ? '确认填充' : '确认导入'}
    </button>
  </>}>
    <div className="test-transfer">
      <div className="transfer-target"><Layers size={16} />{project.name}<span className="grow" />{user.name}</div>
      {example ? <strong>商城下单回归</strong> : <>
        <input hidden ref={input} type="file" accept=".json,application/json" aria-label="选择测试数据文件"
          onChange={e => {
            if (e.target.files?.length) void inspect(e.target.files)
            e.target.value = ''
          }} />
        {source && result ? <div className="transfer-source">
          <FileJson size={18} /><strong className="grow truncate" title={source.name}>{source.name}</strong>
          <button className="link" disabled={!!busy} onClick={() => input.current?.click()}>更换文件</button>
        </div> : <button className="transfer-drop" data-drag={drag} disabled={!!busy}
          onClick={() => input.current?.click()}
          onDragOver={e => { e.preventDefault(); highlight(true) }}
          onDragLeave={() => highlight(false)}
          onDrop={e => {
            e.preventDefault()
            highlight(false)
            if (!busy) void inspect(e.dataTransfer.files)
          }}>
          <FileUp size={25} />{drag ? '松开文件' : '选择或拖入文件'}
          <small>{label} · JSON · UTF-8 · ≤ 4 MB</small>
        </button>}
        {!result && !busy && <button className="link" onClick={() =>
          downloadFile(label + '示例.json', new Blob([JSON.stringify(testExample(scope.module), null, 2)],
            { type: 'application/json' }))}>
          <Download size={15} />下载示例模板
        </button>}
      </>}
      {busy === 'reading' && <div role="status">正在校验数据…</div>}
      {problem && <div role="alert">{problem}</div>}
      {problem && example && <button className="link" onClick={() => inspect()}>重新预览</button>}
      {result && source && <Preview result={result} data={source.data} example={example} />}
      {!example && result && source && !!result.skipped.length &&
        <button className="link" disabled={!!busy} onClick={() =>
          inspect(undefined, copyConflicts(project, source.data, result.skipped))}>
          将同名记录另存为副本
        </button>}
    </div>
  </Modal>
}

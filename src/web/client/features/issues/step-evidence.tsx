import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Eye, FileImage, FileText, Paperclip, RotateCw, ShieldCheck, Trash2, Upload } from 'lucide-react'
import { canWriteTests, canDeleteAttachment, hasAccess } from '../../../../shared/permissions.mjs'
import { caseResults } from '../../../../shared/defect-fields.mjs'
import { evidenceLimits, maskEvidenceLog } from '../../../../shared/step-evidence.mjs'
import type { CaseRun } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import {
  evidenceCopy, evidenceError, evidenceItem, evidencePath, evidenceRequest, type EvidenceFile, type RunTarget,
} from './step-evidence-api'
import {
  maskedScreenshot, readEvidence, ScreenshotEditor, type EvidenceSource, type Region,
} from './step-evidence-redaction'
import './step-evidence.css'

type Selection = { files: EvidenceFile[]; change: (next: EvidenceFile[]) => void }
const size = (bytes: number) => bytes < 1024 ? bytes + ' B' : Math.ceil(bytes / 1024) + ' KB'

function Preview({ file, close }: { file: File; close: () => void }) {
  const [content, setContent] = useState('')
  const image = file.type === 'image/png'
  useEffect(() => {
    if (!image) {
      void file.text().then(setContent)
      return
    }
    const url = URL.createObjectURL(file)
    setContent(url)
    return () => URL.revokeObjectURL(url)
  }, [image, file])
  return createPortal(<Modal title="预览执行附件" close={close}>
    <div className="step-preview">
      <strong>{file.name}</strong>
      {image ? content && <img src={content} alt={file.name} /> : <pre tabIndex={0}>{content}</pre>}
    </div>
  </Modal>, document.body)
}

function EvidenceRows({ path, files, refresh, selection, disabled }: {
  path: string; files: EvidenceFile[]; refresh: () => void; selection?: Selection; disabled: boolean
}) {
  const { user, directory, toast, project } = useApp()
  const [preview, setPreview] = useState<File>()
  const [working, run] = useSubmission()
  const active = useRef(false)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  const busy = disabled || working
  function perform(file: EvidenceFile, action: 'preview' | 'download' | 'remove') {
    if (action === 'remove' && !window.confirm('确定删除执行附件「' + file.name + '」吗？已加入缺陷的副本不受影响。')) return
    return run(async () => {
      try {
        if (action === 'remove') {
          await evidenceRequest(evidenceItem(path, file), user.id, { method: 'DELETE' })
          if (active.current) refresh()
          return
        }
        const copy = await evidenceCopy(path, user.id, file)
        if (!active.current) return
        if (action === 'preview') return setPreview(copy)
        const anchor = document.createElement('a')
        anchor.href = URL.createObjectURL(copy)
        anchor.download = copy.name
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(anchor.href), 1000)
      } catch (error) {
        if (active.current) toast(evidenceError(error))
      }
    })
  }
  return <>
    {files.map((file) => {
      const checked = !!selection?.files.some((f) => f.id === file.id)
      const author = directory.find((m) => m.id === file.user)?.name ?? '成员 #' + file.user
      return <div className="step-file" key={file.id}>
        <label>
          {selection && <input type="checkbox" checked={checked} disabled={busy}
            aria-label={'加入缺陷 ' + file.name}
            onChange={() => selection.change(checked ? selection.files.filter((f) => f.id !== file.id) :
              [...selection.files, file])} />}
          {file.type === 'image/png' ? <FileImage size={17} /> : <FileText size={17} />}
          <span>{file.name}<small>{author} · {stamp(file.created)} · {size(file.size)}</small></span>
        </label>
        <IconButton icon={Eye} name={'预览 ' + file.name} disabled={busy} onClick={() => perform(file, 'preview')} />
        {!selection && <>
          <IconButton icon={Download} name={'下载 ' + file.name} disabled={busy} onClick={() => perform(file, 'download')} />
          {file.canDelete && canWriteTests(user, project.id) && canDeleteAttachment(user, file) &&
            <IconButton icon={Trash2} name={'删除 ' + file.name} disabled={busy} onClick={() => perform(file, 'remove')} />}
        </>}
      </div>
    })}
    {preview && <Preview file={preview} close={() => setPreview(undefined)} />}
  </>
}

function useFiles(path: string) {
  const { user } = useApp()
  const [files, setFiles] = useState<EvidenceFile[]>()
  const [problem, report] = useState('')
  const [revision, update] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    setFiles(undefined)
    report('')
    evidenceRequest(path, user.id, { signal: abort.signal })
      .then((res) => res.json())
      .then((data) => { if (!abort.signal.aborted) setFiles(data.files) })
      .catch((error) => { if (!abort.signal.aborted) report(evidenceError(error)) })
    return () => abort.abort()
  }, [path, user.id, revision])
  function refresh() { update((n) => n + 1) }
  const status = problem ? <div role="alert" className="step-file-error">
    {problem} <button className="link" type="button" onClick={refresh}><RotateCw size={14} />重新加载</button>
  </div> : !files && <small role="status">正在读取执行附件…</small>
  return { files, refresh, status }
}

export function EvidenceSelection({ path, files: selected, change, disabled }: Selection & {
  path: string; disabled: boolean
}) {
  const { files, refresh, status } = useFiles(path)
  if (!files?.length && !selected.length) return status || null
  return <div className="step-files">
    <div className="step-shot-tools">
      <strong>随缺陷上传副本 · 已选 {selected.length} 份</strong>
      {!!selected.length && <button type="button" className="link" disabled={disabled}
        onClick={() => change([])}>清空选择</button>}
    </div>
    {status}
    {files && <EvidenceRows path={path} files={files} refresh={refresh} disabled={disabled}
      selection={{ files: selected, change }} />}
  </div>
}

function uploadId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
}

function EvidenceDialog({ path, target, run, close }: {
  path: string; target: RunTarget; run: CaseRun; close: () => void
}) {
  const { user, toast, project } = useApp()
  const { files, refresh, status } = useFiles(path)
  const [step, setStep] = useState(0)
  const [source, setSource] = useState<EvidenceSource>()
  const [log, setLog] = useState('')
  const [regions, setRegions] = useState<Region[]>([])
  const [confirmed, confirm] = useState(false)
  const [problem, report] = useState('')
  const [busy, submit] = useSubmission()
  const masked = useMemo(() => maskEvidenceLog(log), [log])
  const id = useRef('')
  const active = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const selectFile = useRef<HTMLButtonElement>(null)
  const review = useRef<HTMLDivElement>(null)
  const guard = { attachments: !!source, busy }
  usePageGuard(guard)
  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])
  useEffect(() => {
    if (source) review.current?.focus()
    else selectFile.current?.focus()
    return () => { if (source && 'image' in source) source.image.close() }
  }, [source])
  const writable = canWriteTests(user, project.id)
  const bytes = files?.reduce((sum, f) => sum + f.size, 0) ?? 0
  const unchanged = source && 'log' in source && log.replace(/\r\n?/g, '\n').trim() === source.log.replace(/\r\n?/g, '\n').trim()
  const exportable = source && ('image' in source ? regions.length > 0 : log.trim() && !unchanged && masked === log)

  function changed() {
    report('')
    confirm(false)
    id.current = ''
  }
  function clear() {
    changed()
    setSource(undefined)
    setLog('')
    setRegions([])
  }
  function read(file: File) {
    return submit(async () => {
      changed()
      try {
        const next = await readEvidence(file)
        if (!active.current) {
          if ('image' in next) next.image.close()
          return
        }
        if ('log' in next) setLog(next.log)
        setSource(next)
      } catch (error) {
        report(evidenceError(error))
      }
    })
  }
  function upload() {
    if (!source || !exportable || !confirmed || !writable) return
    return submit(async () => {
      report('')
      try {
        const body = 'image' in source ? await maskedScreenshot(source.image, regions) : new Blob([log])
        if (body.size > ('image' in source ? evidenceLimits.file : evidenceLimits.log))
          throw Error('处理后文件过大，截图限 5 MB，日志限 512 KB')
        if (bytes + body.size > evidenceLimits.run) throw Error('本轮附件总量不能超过 20 MB')
        if (!active.current) return
        id.current ||= uploadId()
        await evidenceRequest(evidenceItem(path, { step, id: id.current }), user.id, {
          method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' },
        })
        if (!active.current) return
        clear()
        refresh()
        toast('已上传脱敏附件')
      } catch (error) {
        report(evidenceError(error))
      }
    })
  }

  return <Modal title={'第 ' + target.run + ' 条记录 · 执行附件'} close={() => canDiscard(guard) && close()}
    footer={source && <>
      <button type="button" className="btn" disabled={busy} onClick={() => canDiscard(guard) && clear()}>取消</button>
      <button type="button" className="btn primary" disabled={busy || !confirmed || !exportable} onClick={upload}>
        <Upload size={15} />{busy ? '正在上传…' : problem ? '重试上传' : '上传脱敏附件'}
      </button>
    </>}>
    <div className="step-files">
      {!source && <>
        {status}
        {files && <>
          <div className="step-shot-tools">
            <strong>本轮 {files.length} / 10 份 · {size(bytes)} / 20 MB</strong>
            <IconButton icon={RotateCw} name="刷新执行附件" onClick={refresh} disabled={busy} />
          </div>
          <EvidenceRows path={path} files={files} refresh={refresh} disabled={busy} />
        </>}
      </>}
      {writable && !source && <>
        <div className="step-shot-tools">
          <label className="field">附件归属
            <select value={step} aria-label="附件归属" disabled={busy} onChange={(e) => setStep(+e.target.value)}>
              <option value={0}>整轮执行</option>
              {run.stepResults?.map((item, i) => item.result ?
                <option key={i} value={i + 1}>步骤 {i + 1} · {caseResults[item.result]}</option> : null)}
            </select>
          </label>
          <input hidden type="file" ref={input} accept=".png,.jpg,.jpeg,.txt,.log" aria-label="选择截图或日志"
            disabled={busy || !files || files.length >= evidenceLimits.count}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void read(file)
            }} />
          <button type="button" className="btn" ref={selectFile} disabled={busy || !files || files.length >= evidenceLimits.count}
            onClick={() => input.current?.click()}><Paperclip size={15} />添加截图或日志</button>
        </div>
        <small>PNG、JPEG ≤ 5 MB · UTF-8 TXT、LOG ≤ 512 KB</small>
      </>}
      {source && <>
        <div tabIndex={-1} ref={review}><strong>{step ? '步骤 ' + step : '整轮执行'} · 本地脱敏预览</strong></div>
        {'image' in source ? <ScreenshotEditor image={source.image} disabled={busy} regions={regions}
          change={(next) => { changed(); setRegions(next) }} /> : <>
          <label className="field">编辑日志
            <textarea aria-label="编辑日志" rows={10} disabled={busy} value={log} spellCheck={false}
              autoComplete="off" autoCorrect="off" translate="no"
              onChange={(e) => { changed(); setLog(e.target.value) }} />
          </label>
          {masked !== log ? <div className="step-shot-tools">
            <span className="step-file-error" role="alert">检测到疑似敏感信息</span>
            <button type="button" className="btn" disabled={busy} onClick={() => { changed(); setLog(masked) }}>
              <ShieldCheck size={16} />遮盖敏感值
            </button>
          </div> : <small role="status">{unchanged ? '请先编辑日志，不能直接上传原文。' :
            '未检出常见凭据、邮箱或手机号，请人工复核。'}</small>}
        </>}
        <label className="step-file-confirm">
          <input type="checkbox" checked={confirmed} disabled={busy || !exportable}
            onChange={(e) => confirm(e.target.checked)} />已核对脱敏内容，可向项目成员公开
        </label>
      </>}
      {problem && <div role="alert" className="step-file-error">{problem}</div>}
    </div>
  </Modal>
}

export function StepEvidence({ target, run }: { target: RunTarget; run: CaseRun }) {
  const { user, project } = useApp()
  const [opened, open] = useState('')
  const path = evidencePath(project.id, target)
  const scope = [path, user.id, user.role, canWriteTests(user, project.id)].join(':')
  if (!hasAccess(user, project.id) || !run.result || run.legacy) return null
  return <>
    <button type="button" className="link step-file-trigger" aria-label={'第 ' + target.run + ' 条记录的执行附件'}
      onClick={() => open(scope)}><Paperclip size={15} />执行附件</button>
    {opened === scope && createPortal(<EvidenceDialog path={path} target={target} run={run}
      close={() => open('')} />, document.body)}
  </>
}

import { Component, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowRight, CircleAlert, CircleCheck, FileUp, FolderSearch, History, LoaderCircle, PackageCheck,
  Monitor, RefreshCw, RotateCcw, Server, ShieldCheck, TriangleAlert, X,
} from 'lucide-react'
import { apiFetch, apiPath } from '../../core/api'
import { useSubmission } from '../../core/draft-guard'
import { Context } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { incompatibleDesktop } from '../notifications/desktop'
import { fullUpgrade, isPackage, maxSize, PackageError, scanFolder, type Review, type Selection, type Status } from './scan'

const supportsFolders = 'webkitdirectory' in HTMLInputElement.prototype
const loaded = document.querySelector<HTMLMetaElement>('meta[name="sib-version"]')?.content
const local = new URL(apiPath('')).origin === location.origin
const recovery = location.search === '?recovery=1'
const reload = () => recovery ? location.replace('/team' + location.hash) : location.reload()
const desktopMessage = '桌面组件版本不匹配，已暂停系统通知。网页可继续使用，请安装配套的 Windows 客户端。'

export class UpdateBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="splash" role="alert">
        <TriangleAlert size={26} />页面未能正常运行
        {loaded && !recovery && <a className="btn primary" href="/team?recovery=1">打开内置版本</a>}
        <button className="btn" onClick={() => location.reload()}>重新加载</button>
      </div>
    )
  }
}

export function UpdateNotice() {
  const [version, setVersion] = useState('')
  const [hidden, hide] = useState('')
  useEffect(() => {
    if (!loaded || !local || recovery) return
    const controller = new AbortController()
    async function check() {
      if (document.hidden) return
      try {
        const response = await fetch('/version.json', {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
        })
        if (!response.ok) return
        const { version } = await response.json()
        if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) setVersion(version)
      } catch { /* A failed version check must not interrupt work. */ }
    }
    const timer = setInterval(check, 30000)
    window.addEventListener('focus', check)
    void check()
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('focus', check)
    }
  }, [])
  const changed = version && version !== loaded
  const message = recovery ? '正在使用内置页面。超级管理员可在系统更新中恢复内置版本。'
    : changed ? '网页已切换至 v' + version + '，请保存编辑内容后刷新。'
    : incompatibleDesktop ? desktopMessage : ''
  if (!message || hidden === message) return null
  return (
    <div className={'update-notice' + (changed ? '' : ' attention')} role="status">
      {changed ? <PackageCheck size={17} /> : <CircleAlert size={17} />}
      <span>{message}</span>
      {changed && <button onClick={reload}><RefreshCw size={14} />刷新</button>}
      <button onClick={() => hide(message)} aria-label="稍后处理" title="稍后处理"><X size={16} /></button>
    </div>
  )
}

async function call(actor: number, action = '', body?: File | object, signal?: AbortSignal) {
  const file = body instanceof File
  const response = await apiFetch('admin/updates' + action, {
    method: body ? 'POST' : 'GET',
    signal: signal ?? AbortSignal.timeout(60000),
    headers: {
      'X-Sib-Actor': String(actor),
      ...(body && { 'Content-Type': file ? 'application/octet-stream' : 'application/json' }),
    },
    body: file ? body : JSON.stringify(body),
  })
  if (response.status === 404) throw Error('此服务尚不支持热更新，请先部署新版完整服务端。')
  if (response.status === 413) throw new PackageError('更新包超过上传限制，请检查代理的请求大小限制。')
  const result = await response.json()
  if (response.status === 422) throw new PackageError(result.message || '更新包未通过校验。')
  if (!response.ok) throw Error(result.message || '当前账号无法执行此操作。')
  return result
}

function failure(error: unknown) {
  return error instanceof Error && error.name === 'Error' ? error.message : '未收到服务端确认，请重新检查当前版本。'
}

export function SystemUpdate({ actor, close }: { actor: number; close: () => void }) {
  const [status, setStatus] = useState<Status>()
  const [{ review, folder }, setSelection] = useState<Selection>({})
  const [progress, setProgress] = useState('')
  const [restore, setRestore] = useState(false)
  const [done, setDone] = useState(false)
  const [error, report] = useState('')
  const [attempt, retry] = useState(0)
  const [busy, run] = useSubmission()
  const input = useRef<HTMLInputElement>(null)
  const directory = useRef<HTMLInputElement>(null)
  const checking = useRef<AbortController | null>(null)
  const guard = useContext(Context)?.canLeaveDialog
  useEffect(() => () => checking.current?.abort(), [])
  useEffect(() => {
    if (!busy || !guard) return
    guard.current = () => false
    return () => { guard.current = null }
  }, [busy, guard])
  useEffect(() => {
    if (!local) return
    const controller = new AbortController()
    report('')
    void call(actor, '', undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
      .then(setStatus).catch(err => { if (!controller.signal.aborted) report(failure(err)) })
    return () => controller.abort()
  }, [actor, attempt])

  function select(picker: HTMLInputElement) {
    const files = Array.from(picker.files ?? [])
    picker.value = ''
    if (!files.length && !picker.webkitdirectory) return
    return run(async () => {
      setSelection({})
      report('')
      const controller = new AbortController()
      checking.current = controller
      async function inspect(file: File): Promise<Review> {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60000)])
        const result = await call(actor, '/inspect', file, signal)
        controller.signal.throwIfAborted()
        setStatus(result)
        return result
      }
      try {
        if (picker.webkitdirectory) {
          setSelection(await scanFolder(files, inspect, setProgress))
        } else {
          const file = files[0]
          if (!isPackage(file) || !file.size || file.size > maxSize)
            throw Error('请选择不超过 16 MB 的 .sibhot 热更新包，不能使用 ZIP 或安装程序。')
          setSelection({ review: await inspect(file) })
        }
      } catch (err) {
        if (!controller.signal.aborted) report(failure(err))
      } finally {
        checking.current = null
        setProgress('')
      }
    })
  }
  function apply() {
    if (!restore && (!review?.token || review.reasons.length)) return
    return run(async () => {
      report('')
      try {
        setStatus(await call(actor, '/apply', { current: status?.version, token: review?.token, restore }))
        setDone(true)
      } catch (err) {
        report(failure(err))
        setRestore(false)
        setSelection({})
      }
    })
  }
  const available = local && status?.enabled
  const fullTarget = fullUpgrade(review) ?? folder?.fullTarget
  const target = restore ? status?.base : review?.target ?? fullTarget
  const blocked = !!review?.reasons.length
  const ready = restore || (!blocked && !!review?.token)
  const pending = busy && !ready
  const cancel = () => {
    if (busy) return checking.current?.abort()
    if (restore && !done) setRestore(false)
    else close()
  }
  return createPortal(
    <Modal title="系统更新" close={cancel} footer={
      <>
        <button className="btn" onClick={cancel} disabled={busy && !pending}>
          {pending ? '取消检查' : done ? '稍后刷新' : restore ? '取消' : '关闭'}
        </button>
        {done ? (
          <button className="btn primary" onClick={reload}><RefreshCw size={15} />立即刷新</button>
        ) : ready ? (
          <button className="btn primary" disabled={busy} onClick={apply}>
            {busy ? '正在切换…' : restore ? '确认恢复' : '确认应用'}
          </button>
        ) : !status && error ? (
          <button className="btn primary" onClick={() => retry(attempt + 1)}>重新检查</button>
        ) : null}
      </>
    }>
      <div className="update-panel">
        {available && status && (
          <div className="update-versions">
            <div><small>当前网页</small><strong>v{status.version}</strong></div>
            <ArrowRight size={18} />
            <div><small>{target && !done ? '目标版本' : '内置版本'}</small>
              <strong>v{target && !done ? target : status.base}</strong></div>
          </div>
        )}
        {error && <div className="update-state attention" role="alert">
          <CircleAlert size={20} /><div><strong>操作未完成</strong><p>{error}</p></div>
        </div>}
        {!local || status?.enabled === false ? (
          <div className="update-state attention" role="status">
            <TriangleAlert size={20} /><div><strong>当前环境需完整更新</strong>
              <p>{!local ? '当前网页与 API 分开部署。请更新网页所在的站点；使用内置页面的桌面端需安装新版客户端。'
                : '服务未提供签名更新入口。开发环境请使用开发服务，正式环境请先安装支持热更新的完整版本。'}</p></div>
          </div>
        ) : !status && !error ? <span role="status">正在读取版本…</span> : null}
        {available && status && (done ? (
          <div className="update-state success" role="status">
            <CircleCheck size={21} /><div><strong>{review?.apiChanged ? '网页和业务 API ' : '网页'}已切换至 v{status.version}</strong>
              <p>刷新后使用该版本。其他已打开的窗口将收到提醒，不会自动刷新。</p></div>
          </div>
        ) : restore ? (
          <div className="update-state attention">
            <History size={20} /><div><strong>{status.apiActive ? '恢复内置网页和业务 API？' : '恢复内置网页？'}</strong>
              <p>此服务上的所有成员将回到 v{status.base}。项目、账号和附件不会回退。</p></div>
          </div>
        ) : (
          <>
            {(status.warning || incompatibleDesktop) && <div className="update-state attention">
              <TriangleAlert size={19} /><span>{status.warning || desktopMessage}</span>
            </div>}
            <input hidden ref={input} type="file" accept=".sibhot" aria-label="热更新包" disabled={busy}
              onChange={event => void select(event.currentTarget)} />
            {supportsFolders && <input hidden ref={directory} type="file" webkitdirectory="" multiple
              aria-label="热更新文件夹" disabled={busy} onChange={event => void select(event.currentTarget)} />}
            {pending ? (
              <div className="update-state" role="status">
                <LoaderCircle className="sign-spinner" size={20} />
                <strong>{progress || '正在验证更新包…'}</strong>
              </div>
            ) : review ? (
              <div className={'update-state ' + (blocked ? 'attention' : 'success')} role={blocked ? 'alert' : 'status'}>
                {blocked ? <TriangleAlert size={21} /> : <ShieldCheck size={21} />}
                <div>
                  <strong>{blocked ? '无法热更新，当前版本未变' : '签名和兼容性检查通过'}</strong>
                  {folder && <p>已选最新可用版本：<bdi>{folder.path}</bdi></p>}
                  {blocked ? review.reasons.map(reason => <p key={reason}>{reason}</p>)
                    : review.apiChanged ? <p>将同时切换网页和业务 API。新请求立即使用新版接口，已打开的网页会提示刷新。</p>
                    : <p>将替换此服务的网页资源，所有成员刷新后生效。数据和本机配置保持不变。</p>}
                  <div className="update-actions">
                    {blocked && supportsFolders && (
                      <button className="link" disabled={busy} onClick={() => directory.current?.click()}>
                        <FolderSearch size={15} />从文件夹查找兼容包
                      </button>
                    )}
                    <button className="link" disabled={busy} onClick={() => setSelection({})}>重新选择</button>
                  </div>
                </div>
              </div>
            ) : folder ? (
              <div className="update-state attention" role="alert">
                <CircleAlert size={20} /><strong>未找到可用的热更新包，当前版本未变</strong>
              </div>
            ) : null}
            {fullTarget && (
              <div className="update-full">
                <strong>从内置版本 v{status.base} 升至 v{fullTarget} 需完整安装包</strong>
                <div><Server size={16} />共享服务端<bdi>SibTrack-Server-{fullTarget}.zip</bdi></div>
                <div><Monitor size={16} />本机独立版<bdi>SibTrack-Setup-{fullTarget}-x64.exe</bdi></div>
              </div>
            )}
            {folder && (folder.skipped.length ? (
              <details className="update-skipped" open={!review}>
                <summary>共 {folder.total} 个更新包，{folder.total - folder.skipped.length} 个可用，跳过 {folder.skipped.length} 个</summary>
                {folder.skipped.map(({ path, reason }) => (
                  <div key={path}><bdi>{path}</bdi><small>{reason}</small></div>
                ))}
              </details>
            ) : (
              <small>共 {folder.total} 个更新包，全部可用</small>
            ))}
            {!pending && !review && <div className="update-pickers">
              <button className="update-pick" onClick={() => input.current?.click()} disabled={busy}>
                <FileUp size={26} />
                <strong>选择热更新包</strong>
                <small>.sibhot · 最大 16 MB</small>
              </button>
              {supportsFolders && <button className="update-pick" onClick={() => directory.current?.click()} disabled={busy}>
                <FolderSearch size={26} />
                <strong>选择文件夹</strong>
                <small>含子文件夹 · 自动匹配最新版本</small>
              </button>}
            </div>}
            <div className="update-footnote">
              <span>仅更新网页资源，不替换服务端或桌面程序。</span>
              {status.version !== status.base && <button className="link" disabled={busy}
                onClick={() => { setRestore(true); setSelection({}); report('') }}>
                <RotateCcw size={14} />恢复内置版本
              </button>}
            </div>
          </>
        ))}
      </div>
    </Modal>, document.body,
  )
}

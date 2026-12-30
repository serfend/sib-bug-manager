import { useContext, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight, CircleCheck, Download, FileUp, ListOrdered, LoaderCircle, Monitor, RefreshCw,
  Server, ShieldCheck, TriangleAlert,
} from 'lucide-react'
import { apiFetch } from '../../core/api'
import { useSubmission } from '../../core/draft-guard'
import { Context } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { installerName, type Review, type Status } from './scan'

type Phase = 'review' | 'guide' | 'sending' | 'waiting' | 'unknown' | 'installed' | 'rolledBack' | 'backupFailed' | 'cancelled'
const progress = {
  sending: ['正在上传并复核完整包', '检查通过后，服务将暂停并备份数据库和附件。'],
  waiting: ['正在等待服务恢复', '备份和重启期间可能暂时无法连接。请保持服务端窗口开启，不要重复启动。'],
  unknown: ['暂时无法确认升级结果', '请查看服务端窗口，等服务恢复后再检查版本。不要重复提交升级。'],
  rolledBack: ['新版启动失败，已回退', '已恢复升级前的数据库、附件和服务。请检查服务端窗口中的错误信息。'],
  backupFailed: ['备份未完成，已重新启动原版本', '请检查数据目录权限、磁盘空间和附件是否完整，再重新选择升级包。'],
  installed: ['升级完成', '请刷新页面使用新版，并通知其他成员刷新。'],
  cancelled: ['已取消完整更新', '客户端未退出，安装程序未运行。保存工作后可重新选择发布包。'],
}
const desktopProgress = {
  ...progress,
  sending: ['正在本机复核安装程序', '校验通过后，客户端将退出并备份数据库和附件。'],
  waiting: ['正在重启客户端', '完成备份和安装后，SibTrack 将自动打开。'],
  unknown: ['暂时无法确认升级结果', '请重新打开客户端，在系统更新中核对安装版本。'],
  installed: ['升级完成', '本机独立版已更新，请刷新页面。'],
}

function guideFor(full: Review) {
  if (full.deployment === 'desktop') return {
    reason: '当前客户端不支持自动安装，请在本机手动升级。',
    steps: [
      ['退出客户端', '保存工作，从 Windows 系统托盘完全退出 SibTrack。'],
      ['备份数据', '备份本机数据库和附件，保留原来的数据目录。'],
      ['运行安装程序', '运行已验证的 EXE，重新打开客户端后核对版本号。'],
    ],
  }
  const pg = full.manualReason === 'postgres'
  return {
    reason: pg ? 'PostgreSQL 需要单独备份，请在服务器上手动升级。'
      : full.manualReason === 'memory' ? '当前是临时内存库，停服会丢失数据。请先导出需要保留的数据。'
      : '当前部署不支持自动安装，请在服务器上手动升级。',
    steps: [
      ['通知成员并备份', pg ? '请所有成员保存工作，停止全部服务实例，备份 PostgreSQL 和附件。'
        : '请所有成员保存工作，停止原服务，备份团队数据库和附件。'],
      ['解压到新目录', '保留原目录。核对 server.env、数据库和附件路径，确保仍使用原数据。'],
      ['启动并核对版本', '在新目录运行 start.bat，看到服务已就绪后，回到这里检查版本。'],
    ],
  }
}

export function FullInstall({ full, file, actor, pick, close, reload, reset, children }: {
  full: Review; file: File; actor: number; pick: () => void; close: () => void; reload: () => void
  reset: () => void; children: ReactNode
}) {
  const [phase, setPhase] = useState<Phase>('review')
  const [acknowledged, acknowledge] = useState(false)
  const [message, report] = useState('')
  const [job, setJob] = useState('')
  const [busy, run] = useSubmission()
  const guard = useContext(Context)?.canLeaveDialog
  useEffect(() => {
    if (!busy || !guard) return
    guard.current = () => false
    return () => { guard.current = null }
  }, [busy, guard])
  const desktop = full.deployment === 'desktop'
  const token = full.fullToken
  const messages = desktop ? desktopProgress : progress
  const { reason, steps } = guideFor(full)
  const review = phase === 'review'
  const guide = phase === 'guide'
  const installed = phase === 'installed'
  const waiting = phase === 'waiting' || phase === 'sending'
  const back = () => {
    if (busy) return
    if (guide) { setPhase('review'); report('') }
    else close()
  }
  function save() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(file)
    link.download = installerName(full.target, desktop ? 'desktop' : 'server')
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  }

  async function verify(id: string, poll = false) {
    const deadline = Date.now() + (poll ? 180000 : 0)
    report('')
    do {
      if (poll) await new Promise(resolve => setTimeout(resolve, 1500))
      try {
        const response = await apiFetch('admin/updates', {
          headers: { 'X-Sib-Actor': String(actor) }, cache: 'no-store', signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) throw Error()
        const status: Status = await response.json()
        if (status.base === full.target) return setPhase('installed')
        const result = status.installation
        if (id && result?.id === id && result.target === full.target && result.state !== 'installed')
          return setPhase(result.state)
        if (!poll && status.base) {
          if (!guide) setPhase('unknown')
          report('当前安装版本仍为 v' + status.base + '，尚未切换到 v' + full.target + '。')
          return
        }
      } catch { /* The HTTP listener is intentionally offline during backup and restart. */ }
    } while (Date.now() < deadline)
    if (guide) report('暂时无法读取版本。请确认服务已启动并重新登录后再检查。')
    else setPhase('unknown')
  }

  function install() {
    if (!token || !acknowledged || !review) return
    void run(async () => {
      report('')
      setPhase('sending')
      let id = ''
      try {
        const response = await apiFetch('admin/updates/install', {
          method: 'POST', body: file, signal: AbortSignal.timeout(300000),
          headers: { 'Content-Type': 'application/octet-stream', 'X-Sib-Actor': String(actor), 'X-Sib-Update': token },
        })
        if (response.status >= 400 && response.status < 500 || response.status === 503 && desktop) {
          report(response.status === 413 ? '上传超过代理限制。请调整上传限制或改用手动升级。'
            : (await response.json().catch(() => null))?.message || '上传未通过检查，请重新选择升级包。')
          acknowledge(false)
          setPhase('review')
          return
        }
        if (response.status === 202) {
          id = (await response.json()).id
          setJob(id)
        }
      } catch { /* The server may have accepted the upload before the disconnect. */ }
      setPhase('waiting')
      await verify(id, !!id)
    })
  }

  const why = full.serverChanged && full.desktopChanged ? '服务端和桌面组件均已变化'
    : full.serverChanged ? '服务端或数据接口已变化'
    : full.desktopChanged ? '桌面组件已变化' : '本次升级需要替换程序文件'
  const completed = installed && !desktop && job
  return (
    <Modal title={guide ? '手动升级步骤' : '系统更新'} close={back} footer={
      <>
        <button className="btn" disabled={busy} onClick={back}>
          {guide ? '返回' : installed ? '稍后刷新' : token && review ? '取消' : '关闭'}
        </button>
        {review && (token ? (
          <button className="btn primary" disabled={!acknowledged} onClick={install}>
            {desktop ? <Monitor size={16} /> : <Server size={16} />}确认升级
          </button>
        ) : (
          <button className="btn primary" onClick={() => setPhase('guide')}><ListOrdered size={16} />查看升级步骤</button>
        ))}
        {(guide || phase === 'unknown') && <button className="btn primary" disabled={busy}
          onClick={() => void run(() => verify(job))}><RefreshCw size={15} />{busy ? '检查中…' : '检查当前版本'}</button>}
        {installed && <button className="btn primary" onClick={reload}><RefreshCw size={15} />立即刷新</button>}
        {(phase === 'rolledBack' || phase === 'backupFailed' || phase === 'cancelled') &&
          <button className="btn primary" onClick={reset}><FileUp size={15} />重新选择</button>}
      </>
    }>
      <div className="update-panel">
        <div className="update-versions">
          <div><small>{installed ? '升级前' : '当前网页'}</small><strong>v{full.version}</strong></div>
          <ArrowRight size={18} />
          <div><small>{installed ? '当前安装版本' : '目标版本'}</small><strong>v{full.target}</strong></div>
        </div>
        {review || guide ? (
          <>
            {review && <div className={'update-state' + (token ? ' attention' : '')}>
              {token ? <TriangleAlert size={20} /> : <ListOrdered size={20} />}
              <div><strong>{!token ? '需要手动升级' : desktop ? '完整升级将退出并重启客户端' : '完整升级将暂时中断所有成员的访问'}</strong>
                <p>{!full.token && why + '，无法热更新。'}{!token ? reason : desktop ? '确认后将在本机复核安装程序，退出并自动备份数据库和附件。'
                  : '确认后将上传完整包，暂停服务并自动备份数据库和附件。'}</p>
              </div>
            </div>}
            <section className="update-full">
              <strong>已匹配完整升级包 · {desktop ? '本机独立版' : '共享服务端'}</strong>
              <div className="update-file">
                {desktop ? <Monitor size={18} /> : <Server size={18} />}
                <bdi>{file.webkitRelativePath || file.name}</bdi>
                <span><ShieldCheck size={15} />校验通过</span>
              </div>
              <div className="update-actions">
                <button className="link" onClick={save}><Download size={15} />另存已验证的完整包</button>
                {review && <button className="link" onClick={pick}><FileUp size={15} />更换文件</button>}
                {review && token && <button className="link" onClick={() => { report(''); setPhase('guide') }}>改为手动升级</button>}
              </div>
            </section>
            {guide ? (
              <ol className="update-guide">
                {steps.map(([title, tip]) => <li key={title}><strong>{title}</strong><p>{tip}</p></li>)}
              </ol>
            ) : (
              <>
                {token && <div className="update-consent">
                  <p>{desktop ? '备份成功后将自动安装并重新打开 SibTrack。备份失败时不会安装。'
                    : '备份成功后将启动新版。若启动检查失败，系统会自动回退到原版本。'}</p>
                  <label><input type="checkbox" checked={acknowledged}
                    onChange={event => acknowledge(event.target.checked)} />{desktop ? '已保存工作，可以退出并安装' : '已通知所有成员保存工作，可以暂停服务'}</label>
                </div>}
                {children}
              </>
            )}
          </>
        ) : (
          <div role="status" className={'update-state' + (installed ? ' success' : waiting ? '' : ' attention')}>
            {installed ? <CircleCheck size={21} /> : waiting ? <LoaderCircle className="sign-spinner" size={20} />
              : <TriangleAlert size={20} />}
            <div><strong>{messages[phase][0]}</strong><p>{messages[phase][1]}</p>
              {completed && <p>数据库和附件已备份。下次仍从原目录运行 start.bat。</p>}
            </div>
          </div>
        )}
        {message && <div className="update-state attention" role="alert"><TriangleAlert size={18} />{message}</div>}
      </div>
    </Modal>
  )
}

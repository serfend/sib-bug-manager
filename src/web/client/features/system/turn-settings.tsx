import { useEffect, useState } from 'react'
import {
  Activity, Cable, Check, CircleAlert, CircleCheck, Download, KeyRound, LoaderCircle, PackageOpen,
  RefreshCw, Save, Server, ServerCog, ShieldCheck, Terminal, UploadCloud,
} from 'lucide-react'
import { apiFetch } from '../../core/api'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { request } from '../accounts/session'
import './turn-settings.css'

const methods = {
  local: { label: '业务服务器', icon: Server },
  ssh: { label: 'SSH 部署', icon: Terminal },
  agent: { label: '下载 Agent', icon: PackageOpen },
}
type Mode = keyof typeof methods
type ServerInfo = { kind: Mode; address: string; port: number; platform?: keyof typeof platforms; automatic?: boolean }
type Settings = {
  revision: number; active: ServerInfo; pending: ServerInfo | null; autoIP: string
  running: boolean; error?: string; external: boolean
}
const platforms = { 'linux-amd64': 'Linux x64', 'linux-arm64': 'Linux ARM64', 'windows-amd64': 'Windows x64' }

async function download(payload: { platform: string }) {
  const res = await apiFetch('admin/turn/agent', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30000), body: JSON.stringify(payload),
  })
  if (!res.ok) throw Error((await res.json()).message || '下载失败')
  const link = document.createElement('a')
  link.href = URL.createObjectURL(await res.blob())
  link.download = 'SibTrack-TURN-' + payload.platform + '.zip'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

export default function TurnSettings({ actor, embedded }: { actor: number; embedded?: boolean }) {
  const [config, set] = useState<Settings>()
  const [mode, choose] = useState<Mode>('local')
  const [platform, system] = useState('linux-amd64')
  const [address, ip] = useState('')
  const [port, listen] = useState('3478')
  const [sshHost, host] = useState('')
  const [sshPort, connect] = useState('22')
  const [login, username] = useState('')
  const [fingerprint, pin] = useState('')
  const [auth, authorize] = useState<'key' | 'password'>('key')
  const [secret, enter] = useState('')
  const [notice, report] = useState<{ text: string; error?: boolean }>()
  const [reload, load] = useState(0)
  const [busy, run] = useSubmission()
  const [operation, performing] = useState('')
  usePageGuard({ busy, modified: !!secret })

  function edit(method: Mode, data: Settings) {
    const base = data.pending?.kind === method ? data.pending : data.active.kind === method ? data.active : null
    choose(method)
    ip(base && !base.automatic ? base.address : '')
    listen(String(base?.port ?? 3478))
    system(base?.platform ?? 'linux-amd64')
    enter('')
    report(undefined)
  }
  useEffect(() => {
    const controller = new AbortController()
    request('admin/turn', undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]))
      .then((data: Settings) => {
        if (controller.signal.aborted) return
        set(data)
        edit(data.pending?.kind ?? data.active.kind, data)
      }).catch(error => { if (!controller.signal.aborted) report({ error: true, text: error.message }) })
    return () => controller.abort()
  }, [actor, reload])

  function submit(action: Mode | 'activate' | 'test' | 'cancel') {
    if (!config) return
    if (action === 'ssh' && !window.confirm('将在目标机安装或更新 sibtrack-turn 系统服务，并在检测通过后切换中继。确认部署？')) return
    if (action === 'local' && config.active.kind !== 'local' && !window.confirm('确认切回业务服务器？目标机上的服务不会自动卸载。')) return
    if (action === 'agent' && config.pending && !window.confirm('重新生成后，旧的待启用安装包将失效。确认继续？')) return
    report(undefined)
    performing(action)
    void run(async () => {
      const base = { actor, revision: config.revision }
      const target = { ...base, address: address.trim(), port: Number(port), platform }
      try {
        if (action === 'agent') {
          await download(target)
          set(await request('admin/turn'))
          report({ text: '已生成专用安装包，等待目标机启动 Agent。' })
          return
        }
        const payload = action === 'ssh' ? {
          ...target, login: login.trim(), sshHost: sshHost.trim() || target.address, sshPort: Number(sshPort),
          fingerprint: fingerprint.trim(), [auth === 'key' ? 'privateKey' : 'password']: secret,
        } : action === 'local' ? target : base
        if (action === 'ssh') enter('')
        const data = await request('admin/turn/' + action, payload, AbortSignal.timeout(action === 'ssh' ? 105000 : 18000))
        set(data)
        if (action !== 'test') edit(data.active.kind, data)
        report({ text: action === 'test' ? '检测通过，已完成 TURN 鉴权和中继地址分配。' :
          action === 'cancel' ? '已取消待启用节点。' : action === 'local' ? '业务服务器中继已启用。' : '检测通过，目标中继已启用。' })
      } catch (error) {
        if (action === 'ssh' || action === 'agent') await request('admin/turn').then(set).catch(() => {})
        report({ error: true, text: error instanceof Error ? error.message : '操作失败，请重试' })
      }
    })
  }
  if (!config) return <div className="empty">{notice?.text ?? '正在读取中继配置…'}
    {notice && <button className="link" onClick={() => load(reload + 1)}>重新载入</button>}</div>
  const { active, pending, running, external } = config
  const local = mode === 'local'
  const ready = !config.error && (active.kind !== 'local' || running)
  const unchanged = local && active.kind === 'local' && running && Number(port) === active.port &&
    address === (active.automatic ? '' : active.address)
  const SaveIcon = local ? Save : mode === 'ssh' ? UploadCloud : Download
  const spinner = <LoaderCircle size={16} className="turn-spin" />
  return <section className="turn-page">
    {!embedded && <div className="heading"><h1>远程中继</h1>
      <IconButton icon={RefreshCw} name="刷新中继状态" disabled={busy} onClick={() => load(reload + 1)} /></div>}
    <fieldset disabled={busy}>
      <div className="turn-current">
        <span className="turn-emblem"><ServerCog size={23} /></span>
        <div className="grow">
          <h3>{external ? '外部 ICE 配置' : active.kind === 'local' ? '业务服务器' : '专用中继服务器'}
            {!external && <span className="turn-state" data-ready={ready}>{!ready ? '未运行' : active.kind === 'local' ? '运行中' : '已启用'}</span>}
          </h3>
          <small>{external ? '由 SIB_CHAT_ICE_SERVERS 管理' :
            active.address + ':' + active.port + '  ·  TURN / UDP + TCP'}</small>
        </div>
        {!external && <button className="btn" onClick={() => submit('test')}>
          {busy && operation === 'test' ? spinner : <Activity size={16} />}检测连接</button>}
      </div>
      {config.error && <p role="alert">{config.error}</p>}
      {notice && <p role={notice.error ? 'alert' : 'status'}>{notice.error ? <CircleAlert size={16} /> : <CircleCheck size={16} />}{notice.text}</p>}
      {external ? null : <>
        {pending && <div className="turn-pending">
          <div className="grow"><h3>待启用节点</h3>
            <small>{pending.address}:{pending.port} · {pending.platform && platforms[pending.platform]}</small>
          </div>
          <button className="btn" onClick={() => submit('cancel')}>取消</button>
          <button className="btn primary" onClick={() => submit('activate')}>
            {busy && operation === 'activate' ? spinner : <Check size={16} />}检测并启用</button>
        </div>}
        <form onSubmit={event => { event.preventDefault(); submit(mode) }} autoComplete="off">
          <div className="turn-line">
            <h3><Server size={17} />部署方式</h3>
            <SelectionGroup aria-label="部署方式">
              {(Object.keys(methods) as Mode[]).map(key => {
                const { label, icon: Icon } = methods[key]
                return <button key={key} type="button" aria-pressed={key === mode}
                  className={key === mode ? 'selected' : ''} onClick={() => edit(key, config)}>
                  <Icon size={16} />{label}</button>
              })}
            </SelectionGroup>
          </div>
          <div className="turn-line">
            <h3><Cable size={17} />{local ? '本机监听' : '目标服务器'}</h3>
            <div className="turn-fields">
              <label className="field">中继 IPv4 {local && <small>选填</small>}
                <input value={address} required={!local} maxLength={15} autoCapitalize="none"
                  placeholder={local ? '自动 · ' + config.autoIP : '目标机公网 IPv4'} onChange={e => ip(e.target.value)} />
              </label>
              <label className="field">服务端口
                <input type="number" min="1024" max="65535" required value={port} onChange={e => listen(e.target.value)} />
              </label>
              {!local && <label className="field">系统架构
                <select value={platform} onChange={e => system(e.target.value)}>
                  {Object.entries(platforms).filter(([key]) => mode === 'agent' || key.startsWith('linux-'))
                    .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>}
              <small className="turn-wide">监听 {port || '—'} / UDP + TCP　中继端口 49160–49259 / UDP</small>
            </div>
          </div>
          {mode === 'ssh' && <div className="turn-line">
            <h3><KeyRound size={17} />SSH 连接</h3>
            <div className="turn-fields">
              <label className="field">SSH 主机
                <input placeholder={address || '默认使用中继 IPv4'} maxLength={253} value={sshHost} onChange={e => host(e.target.value)} />
              </label>
              <label className="field">SSH 端口
                <input type="number" min="1" max="65535" required value={sshPort} onChange={e => connect(e.target.value)} />
              </label>
              <label className="field">登录用户
                <input placeholder="root 或 sudo 用户" required maxLength={32} value={login} onChange={e => username(e.target.value)} />
              </label>
              <label className="field turn-wide">主机密钥指纹
                <input required placeholder="SHA256:" spellCheck={false} value={fingerprint} onChange={e => pin(e.target.value)} />
              </label>
              <div className="turn-wide turn-auth">
                <SelectionGroup aria-label="认证方式">
                  {(['key', 'password'] as const).map(key => <button type="button" key={key} aria-pressed={key === auth}
                    className={key === auth ? 'selected' : ''} onClick={() => { authorize(key); enter('') }}>
                    {key === 'key' ? '私钥' : '密码'}</button>)}
                </SelectionGroup>
                <small>凭据仅用于本次部署</small>
              </div>
              {auth === 'key' ? <textarea className="turn-wide" aria-label="SSH 私钥" rows={3} required value={secret}
                onChange={e => enter(e.target.value)} placeholder="OpenSSH 私钥（未加密）" spellCheck={false} /> :
                <input className="turn-wide" aria-label="SSH 密码" type="password" required value={secret}
                  onChange={e => enter(e.target.value)} autoComplete="new-password" placeholder="SSH 登录密码" />}
            </div>
          </div>}
          <div className="turn-foot">
            <small><ShieldCheck size={16} />{local ? '临时凭据 · P2P 优先' : mode === 'ssh' ?
              'Linux systemd · root 或免密 sudo' : '安装包含专用密钥，请仅在目标机解压运行'}</small>
            <button type="submit" className="btn primary" disabled={unchanged}>
              {busy && operation === mode ? spinner : <SaveIcon size={16} />}
              {local ? active.kind !== 'local' ? '切回业务服务器' : '保存配置' : mode === 'ssh' ? '部署并启用' : '下载 Agent 安装包'}
            </button>
          </div>
        </form>
      </>}
    </fieldset>
  </section>
}
